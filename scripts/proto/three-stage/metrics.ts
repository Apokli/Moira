import type { Ledger } from "../../../lib/session";

const META_ECHO = /你刚才说|这两个字|重复了一遍|复述|把[这那](?:两|三|几)个字|这几个字|学说了一遍|重复说/g;
const BOOKKEEPING =
  /你欠我|我给的|我认|准许|不算数|再给一次|这是最后一次/g;
const NUDGE = /走吧|跟我来|快点|不早了|明天|改天|下次/g;

const QUOTED_IN_OUTPUT = /「[^」]*」|“[^”]*”/g;
const HAN_RUN = /[\u3400-\u4dbf\u4e00-\u9fff]+/g;
const MIN_QUOTE_ECHO = 8;

/** 与 lib/llm/turn.ts 同一张窄词表：宁可放过，也不误判。 */
const MOVE_SIGNAL = /去|走|来|进|出|上|下|回|到|离开|带|跟|搬|过去|这边|那边/;

export function hasMoveSignal(input: string): boolean {
  return MOVE_SIGNAL.test(input);
}

/** 最长公共子串长度。 */
export function longestCommonSubstringLength(a: string, b: string): number {
  if (a === "" || b === "") {
    return 0;
  }
  let previous = new Array<number>(b.length + 1).fill(0);
  let best = 0;
  for (let i = 1; i <= a.length; i += 1) {
    const current = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        current[j] = previous[j - 1] + 1;
        if (current[j] > best) {
          best = current[j];
        }
      }
    }
    previous = current;
  }
  return best;
}

/** 两个诉求的字符重合度：最长公共子串 ÷ 较短者长度。 */
export function repetitionRatio(a: string, b: string): number {
  const shorter = Math.min(a.length, b.length);
  if (shorter === 0) {
    return 0;
  }
  return longestCommonSubstringLength(a, b) / shorter;
}

function countMatches(text: string, pattern: RegExp): number {
  const global = new RegExp(pattern.source, "g");
  return [...text.matchAll(global)].length;
}

/** 玩家输入里 ≥8 字的连续中文片段。 */
function playerSpans(input: string): string[] {
  const spans: string[] = [];
  for (const match of input.matchAll(HAN_RUN)) {
    const run = match[0];
    for (let start = 0; start <= run.length - MIN_QUOTE_ECHO; start += 1) {
      spans.push(run.slice(start, start + MIN_QUOTE_ECHO));
    }
  }
  return spans;
}

/** 正文引号里有没有照念玩家说过的 ≥8 字片段。 */
function countQuoteEcho(paragraphs: string[], input: string): number {
  const spans = playerSpans(input);
  if (spans.length === 0) {
    return 0;
  }
  let hits = 0;
  for (const quoted of paragraphs.join("\n").matchAll(QUOTED_IN_OUTPUT)) {
    const inner = quoted[0].slice(1, -1);
    if (spans.some((span) => inner.includes(span))) {
      hits += 1;
    }
  }
  return hits;
}

/** 正文引号里的台词；引擎 B 直接用角色返回的 line。 */
export function dialogueOf(paragraphs: string[], lines: string[] = []): string {
  if (lines.length > 0) {
    return lines.join("\n");
  }
  return [...paragraphs.join("\n").matchAll(QUOTED_IN_OUTPUT)]
    .map((match) => match[0].slice(1, -1))
    .join("\n");
}

export interface AdvancementSignal {
  facts: boolean;
  /** place 或 time 任一变化。 */
  moved: boolean;
  condition: boolean;
  /** 任一角色输出 gives 非空；引擎 A 没有这一项。 */
  gives: boolean;
  /** 四项里成立几项，0–4。 */
  count: number;
}

export interface TurnMetrics {
  echoMeta: number;
  echoQuote: number;
  bookkeeping: number;
  nudge: number;
  advancement: AdvancementSignal;
  chars: number;
  paragraphs: number;
  /** 本回合结束后 place 或 time 仍为空。 */
  placeMissing: boolean;
  /** 玩家输入是否命中移动窄词表。 */
  playerMoveSignal: boolean;
  /** 没命中移动信号时视为照办；命中了就看 place/time 是否真的变。 */
  playerMoveHonored: boolean;
  /** 导演 task.want 与上一回合的重合度 ≥ 0.6。 */
  directorRepeat: boolean;
  directorRepeatRatio: number;
  /** 这一拍的落点；引擎 A 没有这一项，记空串。 */
  outcomeKind: string;
  /** beat.change 与本场「已经落地的改变」最长重合 ≥ 0.6。 */
  beatChangeRepeat: boolean;
  beatChangeRepeatRatio: number;
}

export interface MetricsInput {
  paragraphs: string[];
  playerInput: string;
  dialogueLines?: string[];
  before: Ledger;
  after: Ledger;
  /** 角色这一拍实际让出的东西；引擎 A 没有这一项。 */
  gives?: string[];
  /** 导演这一拍所有 task 的 want。 */
  currentWants?: string[];
  /** 之前各拍用过的 want 列表（按时间顺序）。 */
  previousWants?: string[];
  /** 旧接口：单个 want；与 currentWants 同时给时取更大的重合度。 */
  currentWant?: string;
  previousWant?: string;
  /** 导演这一拍的 change 与账本里最近 8 条已落地的事实。 */
  change?: string;
  landedFacts?: string[];
  /** 导演这一拍的 outcome。 */
  outcomeKind?: string;
}

function conditionChanged(before: Ledger, after: Ledger): boolean {
  for (const member of after.cast) {
    const old = before.cast.find((item) => item.id === member.id);
    if (old === undefined || old.condition !== member.condition) {
      if (member.condition.trim() !== "") {
        return true;
      }
    }
  }
  return false;
}

export function measureTurn(input: MetricsInput): TurnMetrics {
  const text = input.paragraphs.join("\n");
  const dialogue = dialogueOf(input.paragraphs, input.dialogueLines);
  const advancement: AdvancementSignal = {
    facts: input.after.facts.length > input.before.facts.length,
    moved:
      input.after.place !== input.before.place ||
      input.after.time !== input.before.time,
    condition: conditionChanged(input.before, input.after),
    gives: (input.gives ?? []).some((item) => item.trim() !== ""),
    count: 0,
  };
  advancement.count = [
    advancement.facts,
    advancement.moved,
    advancement.condition,
    advancement.gives,
  ].filter(Boolean).length;

  const playerMoveSignal = hasMoveSignal(input.playerInput);
  const currentWants =
    input.currentWants !== undefined && input.currentWants.length > 0
      ? input.currentWants
      : input.currentWant === undefined
        ? []
        : [input.currentWant];
  const previousWants =
    input.previousWants !== undefined && input.previousWants.length > 0
      ? input.previousWants
      : input.previousWant === undefined
        ? []
        : [input.previousWant];
  const ratio =
    currentWants.length > 0 && previousWants.length > 0
      ? currentWants.reduce(
          (best, want) =>
            want === ""
              ? best
              : Math.max(
                  best,
                  ...previousWants.map((previous) =>
                    previous === "" ? 0 : repetitionRatio(want, previous),
                  ),
                ),
          0,
        )
      : 0;
  const changeRatio =
    input.change !== undefined &&
    input.change !== "" &&
    (input.landedFacts ?? []).length > 0
      ? (input.landedFacts ?? []).reduce(
          (best, fact) => Math.max(best, repetitionRatio(input.change ?? "", fact)),
          0,
        )
      : 0;

  return {
    echoMeta: countMatches(text, META_ECHO),
    echoQuote: countQuoteEcho(input.paragraphs, input.playerInput),
    bookkeeping: countMatches(text, BOOKKEEPING),
    nudge: countMatches(dialogue, NUDGE),
    advancement,
    chars: input.paragraphs.reduce((sum, item) => sum + item.length, 0),
    paragraphs: input.paragraphs.length,
    placeMissing:
      input.after.place.trim() === "" || input.after.time.trim() === "",
    playerMoveSignal,
    playerMoveHonored: !playerMoveSignal || advancement.moved,
    directorRepeat: ratio >= 0.6,
    directorRepeatRatio: Math.round(ratio * 100) / 100,
    outcomeKind: input.outcomeKind ?? "",
    beatChangeRepeat: changeRatio >= 0.6,
    beatChangeRepeatRatio: Math.round(changeRatio * 100) / 100,
  };
}

export function givesCount(gives: string[]): number {
  return gives.filter((item) => item.trim() !== "").length;
}
