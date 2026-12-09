import type { Ledger } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import { MissingHintError, parseTurnOutput } from "@/lib/session";
import { fetchCompatTurn } from "@/lib/llm/compat";
import { attemptsOf } from "@/lib/llm/errors";
import { buildMockTurn } from "@/lib/llm/mock";
import { resolveProvider, type ProviderName } from "@/lib/llm/provider";
import { withRetries } from "@/lib/llm/retry";
import { mergeLedger, normalizeLedgerText, type LedgerUpdate } from "@/lib/session";

export interface TurnInput {
  bible: WorldBible;
  ledger: Ledger;
  recent: string[][];
  input: string;
  advance?: boolean;
}

export interface TurnResult {
  paragraphs: string[];
  ledger: Ledger;
  ending: string | null;
  hint: string | null;
  provider: ProviderName;
  attempts: number;
}

interface ParsedTurn {
  paragraphs: string[];
  ledger: Ledger;
  ending: string | null;
  hint: string | null;
  /** 这一回合是不是把上一回合已经在要的要求又提了一遍。 */
  repeatRequest: boolean;
}

/** 快进回合没有换地点也没有换时间；内容已经合法，调用方可以保留最后一版。 */
class AdvanceUnchangedError extends Error {
  readonly result: ParsedTurn;

  constructor(result: ParsedTurn) {
    super("会话数据校验失败：没有换场景。");
    this.name = "AdvanceUnchangedError";
    this.result = result;
  }
}

/** 普通回合里玩家没提移动，模型却换了地点；内容已经合法，三次不改时可保留最后一版。 */
class PlaceGuardError extends Error {
  readonly result: ParsedTurn;

  constructor(result: ParsedTurn) {
    super("会话数据校验失败：玩家没有换地方。");
    this.name = "PlaceGuardError";
    this.result = result;
  }
}

/** 窄词表：玩家输入里出现这些字就当作可能想移动，宁可放过也不误拦。 */
const MOVE_SIGNAL =
  /去|走|来|进|出|上|下|回|到|离开|带|跟|搬|过去|这边|那边/;

function sceneChanged(ledger: Ledger, previous: Ledger): boolean {
  return (
    ledger.place.trim() !== previous.place.trim() ||
    ledger.time.trim() !== previous.time.trim()
  );
}

function placeChanged(ledger: Ledger, previous: Ledger): boolean {
  return ledger.place.trim() !== previous.place.trim();
}

const HAN_RUN = /[\u3400-\u4dbf\u4e00-\u9fff]+/g;
const QUOTED_IN_OUTPUT = /「[^」]*」|“[^”]*”/g;
const QUOTED_SPEECH =
  /「([^」]*)」|『([^』]*)』|“([^”]*)”|‘([^’]*)’|"([^"]*)"/g;
const SPEECH_AFTER_VERB = /[说问答喊回](?:道|了|着)?[：:，,]?([^。！？\n]+)/g;
/** 转播玩家刚说的话的元话语；单独一句「这话我记住了」不算，那是正常回应。 */
const META_ECHO = /重复了一遍|复述|把[这那](?:两|三|几)个字|这几个字|学说了一遍|重复说/;
/**
 * 「说了一遍」「念了一遍」本身太常见（「她低头说了一遍，声音很轻」并不是复读），
 * 只在同句里带指代/引语时才当作元话语：前面有把/将/跟着/照着/学/原话/刚说，
 * 或者后面紧跟「他/她/这句/那句/原话/刚才」。
 */
const SAY_ONCE = /说了一遍|念了一遍/g;
const SAY_ONCE_BEFORE = /把|将|跟着|照着|学|原话|刚说|刚才|他刚|她刚|重复/;
const SAY_ONCE_AFTER = /^[^。！？\n]{0,6}(他|她|这句|那句|原话|刚才)/;
const MIN_QUOTE_ECHO = 5;

/** 正文里有没有复读玩家台词的转播句。 */
function hasMetaEcho(output: string): boolean {
  if (META_ECHO.test(output)) {
    return true;
  }
  for (const match of output.matchAll(SAY_ONCE)) {
    const index = match.index ?? 0;
    const before = output
      .slice(Math.max(0, index - 20), index)
      .split(/[。！？\n]/)
      .at(-1) ?? "";
    if (SAY_ONCE_BEFORE.test(before)) {
      return true;
    }
    const after = output.slice(index + match[0].length, index + match[0].length + 8);
    if (SAY_ONCE_AFTER.test(after)) {
      return true;
    }
  }
  return false;
}

const ECHO_RETRY_MESSAGE =
  "上一版让人物复述了玩家刚说的话，重写这一场：人物直接回应，不要引用或点评他这句话。";
const ECHO_RETRY_HARD_MESSAGE =
  "上一版仍在让人物复述玩家说的话，这次删掉这类句子，直接写人物的回应。";
const REPEAT_RETRY_MESSAGE =
  "上一版又把已经在要的同一件要求提了一遍。这一回合先把上一个要求的结果给出来（接受、拒绝或改成条件），再推进到新的东西，不要重复索要。";
const HINT_FALLBACK = "接住对方刚才那句话，或者直接说出你想要什么。";

function isMissingHint(error: unknown): error is Error {
  return (
    error instanceof Error &&
    error.message.startsWith("会话数据校验失败：缺少 hint")
  );
}

/** open_add 里有没有和上一回合的 open 同一条（归一后比对，抓不住换句子的改写）。 */
function repeatsOpenRequest(update: LedgerUpdate, ledger: Ledger): boolean {
  const before = new Set(ledger.open.map(normalizeLedgerText));
  return (update.open_add ?? []).some((item) =>
    before.has(normalizeLedgerText(item)),
  );
}

/** 玩家这一回合说出口的话：优先取引号内容，没有引号就取「说/问/喊/答/回」后面的部分。 */
function playerSpeech(input: string): string {
  const quoted = [...input.matchAll(QUOTED_SPEECH)]
    .map((match) => match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? "")
    .join("\n");
  if (quoted.trim() !== "") {
    return quoted;
  }
  return [...input.matchAll(SPEECH_AFTER_VERB)]
    .map((match) => match[1] ?? "")
    .join("\n")
    .trim();
}

/**
 * 找人物复读玩家台词的痕迹。
 * meta：正文出现「她把这两个字重复了一遍」这类转播句。
 * quote：模型引号里照念了玩家说过的 ≥5 字片段（设定里的人名地名不算）。
 */
function findEchoKind(
  input: string,
  paragraphs: string[],
  bible: WorldBible,
): "meta" | "quote" | null {
  const output = paragraphs.join("\n");
  if (hasMetaEcho(output)) {
    return "meta";
  }

  let speech = playerSpeech(input);
  if (speech === "") {
    return null;
  }

  const names = [bible.world.name, ...bible.characters.map((item) => item.name)]
    .map((name) => name.trim())
    .filter((name) => name !== "")
    .sort((a, b) => b.length - a.length);
  for (const name of names) {
    speech = speech.split(name).join("\n");
  }

  const spans: string[] = [];
  for (const match of speech.matchAll(HAN_RUN)) {
    const run = match[0];
    for (let start = 0; start <= run.length - MIN_QUOTE_ECHO; start += 1) {
      spans.push(run.slice(start, start + MIN_QUOTE_ECHO));
    }
  }
  if (spans.length === 0) {
    return null;
  }

  for (const quoted of output.matchAll(QUOTED_IN_OUTPUT)) {
    const inner = quoted[0].slice(1, -1);
    if (spans.some((span) => inner.includes(span))) {
      return "quote";
    }
  }

  return null;
}

async function requestTurn(
  input: TurnInput,
  extraUserMessages: readonly string[],
): Promise<ParsedTurn> {
  const raw = await fetchCompatTurn(input, extraUserMessages);
  const parsed = parseTurnOutput(raw, input.bible);
  const ledger = mergeLedger(input.ledger, parsed.update, input.bible);
  const result: ParsedTurn = {
    paragraphs: parsed.paragraphs,
    ledger,
    ending: parsed.ending,
    hint: parsed.hint,
    repeatRequest: repeatsOpenRequest(parsed.update, input.ledger),
  };
  if (input.advance && !sceneChanged(ledger, input.ledger)) {
    throw new AdvanceUnchangedError(result);
  }
  if (
    !input.advance &&
    placeChanged(ledger, input.ledger) &&
    !MOVE_SIGNAL.test(input.input)
  ) {
    throw new PlaceGuardError(result);
  }
  return result;
}

/** 调一次上游或 mock，返回已经合并好的新账本；前端不自己合并。 */
export async function generateTurn(input: TurnInput): Promise<TurnResult> {
  const provider: ProviderName = resolveProvider();

  if (provider === "mock") {
    const mock = buildMockTurn(
      input.bible,
      input.ledger,
      input.recent,
      input.input,
      input.advance ?? false,
    );
    const ledger = mergeLedger(input.ledger, mock.update, input.bible);
    if (input.advance && !sceneChanged(ledger, input.ledger)) {
      console.info("[api/turn] advance-fallback");
    }
    return {
      paragraphs: mock.paragraphs,
      ledger,
      ending: mock.ending,
      hint: mock.hint,
      provider,
      attempts: 1,
    };
  }

  let first: { value: ParsedTurn; attempts: number };
  try {
    first = await withRetries(
      (extraUserMessages) => requestTurn(input, extraUserMessages),
      {
        onRetry: (error, attempt) => {
          if (isMissingHint(error)) {
            console.info(`[api/turn] hint-retry attempt=${attempt}`);
          } else if (error instanceof PlaceGuardError) {
            console.info(`[api/turn] place-guard-retry attempt=${attempt}`);
          }
        },
      },
    );
  } catch (error) {
    if (error instanceof MissingHintError) {
      // 正文与账本已经合法，只是三次都没给 hint：保留这一版，用兜底提示收尾。
      console.info("[api/turn] hint-fallback");
      const ledger = mergeLedger(input.ledger, error.update, input.bible);
      if (input.advance && !sceneChanged(ledger, input.ledger)) {
        console.info("[api/turn] advance-fallback");
      }
      first = {
        value: {
          paragraphs: error.paragraphs,
          ledger,
          ending: error.ending,
          hint: HINT_FALLBACK,
          repeatRequest: repeatsOpenRequest(error.update, input.ledger),
        },
        attempts: attemptsOf(error),
      };
    } else if (error instanceof AdvanceUnchangedError) {
      // 三次都没换场：保留最后一版，不判 502。
      console.info("[api/turn] advance-fallback");
      first = {
        value: error.result,
        attempts: attemptsOf(error),
      };
    } else if (error instanceof PlaceGuardError) {
      // 玩家没提移动、模型三次都要换地方：接受最后一版，不判 502。
      console.info("[api/turn] place-guard-fallback");
      first = {
        value: error.result,
        attempts: attemptsOf(error),
      };
    } else {
      throw error;
    }
  }
  let best = first;
  let totalAttempts = first.attempts;
  let kind = findEchoKind(input.input, best.value.paragraphs, input.bible);

  // 元话语最多重写两次；引用类只重写一次。
  if (kind !== null) {
    const maxRewrites = kind === "meta" ? 2 : 1;
    for (let rewrite = 1; rewrite <= maxRewrites; rewrite += 1) {
      console.info(
        kind === "meta"
          ? `[api/turn] echo-retry kind=meta attempt=${rewrite}`
          : "[api/turn] echo-retry kind=quote",
      );
      const instruction =
        rewrite === 1 ? ECHO_RETRY_MESSAGE : ECHO_RETRY_HARD_MESSAGE;
      try {
        const next = await withRetries((extraUserMessages) =>
          requestTurn(input, [instruction, ...extraUserMessages]),
        );
        best = next;
        totalAttempts += next.attempts;
      } catch {
        // 重写失败时退回上一版，别让一次复读检查把整回合打死。
        break;
      }
      kind = findEchoKind(input.input, best.value.paragraphs, input.bible);
      if (kind === null) {
        break;
      }
      if (kind !== "meta") {
        // 第二版变成引用类：引用类不再追加第三次。
        break;
      }
    }
  }

  // 重复索要：换个说法抓不住，只拦归一后和上一回合 open 相同的那一条。
  if (best.value.repeatRequest) {
    console.info("[api/turn] repeat-retry attempt=1");
    try {
      const next = await withRetries((extraUserMessages) =>
        requestTurn(input, [REPEAT_RETRY_MESSAGE, ...extraUserMessages]),
      );
      best = next;
      totalAttempts += next.attempts;
    } catch {
      // 重写失败时保留上一版，重复索要检查不能把整回合打死。
    }
  }

  return { ...best.value, provider, attempts: totalAttempts };
}
