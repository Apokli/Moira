import type { ClockItem, LedgerV2 } from "@/lib/session";
import { parseParagraphs, truncateHint } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import { fetchCompatMessages } from "@/lib/llm/compat";
import type { ChatMessage } from "@/lib/llm/prompt";
import {
  EMPTY,
  describeCast,
  describeClock,
  describeRelationships,
  describeWorld,
  nameOf,
  pickProtagonist,
  playerSection,
  previousSceneText,
  pronounOf,
  recentText,
  value,
} from "@/lib/llm/agents/shared";
import type { DirectorOutput, MindBeat, WriterOutput } from "@/lib/llm/agents/types";
import { findEchoKind } from "@/lib/llm/agents/echo";

export const WRITER_SYSTEM_PROMPT = [
  "你是「执笔」。你只把导演摆好的场面和每个人物自己的反应缝合起来，不自创。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出必须严格符合这个结构：",
  '{"paragraphs":["第一段","第二段"],"hint":"一句态势 + 两三个动作方向","ending":{"reason":"…"}}',
  "paragraphs 写 3–5 段，每段 1–400 字，中文；一律第三人称。",
  "hint 只有一个字段，最多 90 字：先写一句主角看不到的态势（从某个人的 mood 或 silent 里取，比如「她此刻正享受着你这份崇拜」），再给两三个这一拍能做的动作方向。不是正文，不要复述正文。",
  "不许新增任何人的动机：每个人做什么、说什么，只能用人物输出里已经给出的 action / line / silent / did；没给动作就写她没动，不要替她造一个动作。",
  "不替主角加动作、台词、承诺、决定、道具。玩家这一句是主角这一拍唯一做过的事；玩家写的「我」就是主角，第三人称用名字或代词，但除了这一句已经写出的内容，不给主角加第二句话、第二个动作、任何道具。你只写这一句带来的直接身体后果（被挡住、被按住、后退、抬头），以及别人和环境的反应；不要写主角主动的抬手、转身、抬眼、垂手、攥拳、蜷手指这类新动作。玩家没说要走，就不要让他离场；玩家没答应，就不要替他答应；玩家没拿的东西，不要塞到他手里。",
  "如果某个人物的 action / line 和玩家这一句冲突，以玩家这一句为准：删掉那个人物的动作或台词，只保留她的 mood / silent。",
  "不复读玩家原话，也不要用这些变体：「这两个字」「这个词」「把这一个词」「一个字一个字地」「她把这句话重复了一遍」「她复述道」。直接写人物的回应。",
  "不复述 memory：不要在正文里写「她记得……」「她心里有一条……」；记忆只影响语气和选择，不直接抄进正文。",
  "地点和时间只用导演给的 place / time；不要自己换场、换时间，也不要写「过了一会儿」「几天后」这种概述。",
  "不要替主角提议去某处、答应去某处、安排下一次见面。",
  "人物只做人物输出里写的事；不要写别人的心理，也不要把没说出口的 silent 直接写成旁白——silent 只用来决定她的停顿、视线和语气。",
  "offstage 里的动静可以当背景，但不要让它抢走这一拍。",
  "只有剧情自然走到结局时才给 ending；否则 ending 给 null。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
].join("\n");

export interface WriterInput {
  bible: WorldBible;
  ledger: LedgerV2;
  recent: string[][];
  input: string;
  advance: boolean;
  director: DirectorOutput;
  thoughts: Record<string, MindBeat>;
  present: string[];
}

function lastSentence(text: string): string {
  const sentences = text
    .split(/(?<=[。！？!?])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");
  return sentences.at(-1) ?? "";
}

function thoughtLines(
  bible: WorldBible,
  present: string[],
  thoughts: Record<string, MindBeat>,
  protagonistId: string | null,
): string {
  const lines: string[] = [];
  for (const id of present) {
    const thought = thoughts[id];
    if (thought === undefined) {
      continue;
    }
    const tag =
      id === protagonistId
        ? "（玩家控制；她的 action / line 已由玩家这一句给出，不要替她加）"
        : "";
    lines.push(`- ${nameOf(bible, id)}（id：${id}）${tag}`);
    lines.push(`  mood：${value(thought.mood)}`);
    lines.push(`  want：${value(thought.want)}`);
    lines.push(`  action：${value(thought.action)}`);
    lines.push(`  line：${value(thought.line)}`);
    lines.push(`  silent：${value(thought.silent)}`);
    lines.push(`  did：${value(thought.did)}`);
  }
  return lines.length === 0 ? EMPTY : lines.join("\n");
}

export function buildWriterMessages(input: WriterInput): ChatMessage[] {
  const protagonist = pickProtagonist(input.bible);
  const previous = previousSceneText(input.recent);
  return [
    { role: "system", content: WRITER_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        "请把这一拍缝成正文。",
        "",
        "【世界】",
        describeWorld(input.bible),
        "",
        "【关系】",
        describeRelationships(input.bible),
        "",
        "【玩家这一句】",
        playerSection(input.input, input.advance),
        "",
        "【导演摆好的 place / time】",
        `place：${value(input.director.place)}`,
        `time：${value(input.director.time)}`,
        "",
        "【导演的 clock】",
        describeClock(input.director.clock),
        "",
        "【在场人物】",
        describeCast(
          input.bible,
          input.present,
          protagonist?.id ?? null,
        ),
        "",
        "【不在场但正在发生的事】",
        input.director.offstage.length === 0
          ? EMPTY
          : input.director.offstage.map((item) => `- ${item}`).join("\n"),
        "",
        "【每个人物自己的这一拍】",
        thoughtLines(
          input.bible,
          input.present,
          input.thoughts,
          protagonist?.id ?? null,
        ),
        "",
        "【上一场结尾那句】",
        lastSentence(previous) === "" ? EMPTY : lastSentence(previous),
        "",
        "【最近三场原文（只用来保持一致，不要复述）】",
        recentText(input.recent),
      ].join("\n"),
    },
  ];
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("执笔输出必须是一个 JSON 对象。");
  }
  return value as Record<string, unknown>;
}

export function parseWriterOutput(raw: unknown): WriterOutput {
  const record = asRecord(raw);
  const paragraphs = parseParagraphs(record.paragraphs);
  const hintText = typeof record.hint === "string" ? record.hint.trim() : "";
  if (hintText === "") {
    throw new Error("执笔输出缺少 hint。");
  }
  let ending: string | null = null;
  const endingRaw = record.ending;
  if (
    endingRaw !== undefined &&
    endingRaw !== null &&
    endingRaw !== false
  ) {
    if (typeof endingRaw === "object" && !Array.isArray(endingRaw)) {
      const reason = (endingRaw as Record<string, unknown>).reason;
      if (typeof reason === "string" && reason.trim() !== "") {
        ending = reason.trim().slice(0, 400);
      }
    }
  }
  return {
    paragraphs,
    hint: truncateHint(hintText),
    ending,
  };
}

const QUOTED_IN_PARAGRAPH = /「([^」]*)」|“([^”]*)”|『([^』]*)』/g;
/** 主角的心理、感官、主动小动作；玩家没写就不该由执笔补出来。 */
const PROTAGONIST_INNER =
  /觉得|发觉|感到|意识到|想起|以为|听见|听出|心里|脑中|喉咙|咽|呼吸|心跳|视线|目光|眼神|张了张嘴|发麻|发烫|发热|不受控制/;

/** 引号里的句号不算断句，否则「他说：「……」」会被切成两半，清洗时看不见完整引语。 */
function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let current = "";
  let depth = 0;
  for (const char of text) {
    current += char;
    if (char === "「" || char === "『" || char === "“" || char === "‘") {
      depth += 1;
    } else if (char === "」" || char === "』" || char === "”" || char === "’") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && "。！？!?".includes(char)) {
      sentences.push(current);
      current = "";
    }
  }
  if (current.trim() !== "") {
    sentences.push(current);
  }
  return sentences;
}

function normalizeForCompare(text: string): string {
  return text.replace(/[\s，。！？、：；,.!?:;"'“”「」『』…—\-]/g, "");
}

function quotedContents(sentence: string): string[] {
  return [...sentence.matchAll(QUOTED_IN_PARAGRAPH)]
    .map((match) => match[1] ?? match[2] ?? match[3] ?? "")
    .filter((item) => item.trim() !== "");
}

/**
 * 兜底清洗：执笔偶尔仍会给主角补一句台词。凡是「主角上下文里出现玩家没说过的新引语」，
 * 整句删掉；主角上下文遇到别的具名人物就结束，避免误删别人的台词。
 */
export function stripProtagonistInvention(
  paragraphs: string[],
  input: string,
  bible: WorldBible,
  protagonistId: string,
): string[] {
  const protagonist = bible.characters.find(
    (character) => character.id === protagonistId,
  );
  if (protagonist === undefined) {
    return paragraphs;
  }
  const protagonistPronoun = pronounOf(protagonist);
  const normalizedInput = normalizeForCompare(input);
  const otherNames = bible.characters
    .filter((character) => character.id !== protagonistId)
    .map((character) => character.name.trim())
    .filter((name) => name !== "");

  return paragraphs
    .map((paragraph) => {
      const sentences = splitSentences(paragraph).filter(
        (sentence) => sentence.trim() !== "",
      );
      let inProtagonistContext = false;
      const kept: string[] = [];
      for (const sentence of sentences) {
        const narration = sentence.replace(QUOTED_IN_PARAGRAPH, "");
        const subject = narration.split(/[，,；;：:]/)[0] ?? "";
        if (narration.includes(protagonist.name)) {
          inProtagonistContext = true;
        } else if (otherNames.some((name) => subject.includes(name))) {
          inProtagonistContext = false;
        }
        const hasNewQuote = quotedContents(sentence).some((quote) => {
          const normalized = normalizeForCompare(quote);
          return normalized !== "" && !normalizedInput.includes(normalized);
        });
        const hasGivenQuote = quotedContents(sentence).some((quote) => {
          const normalized = normalizeForCompare(quote);
          return normalized !== "" && normalizedInput.includes(normalized);
        });
        const belongsToProtagonist =
          subject.includes(protagonist.name) ||
          (inProtagonistContext && subject.startsWith(protagonistPronoun));
        if (inProtagonistContext && hasNewQuote) {
          continue;
        }
        // 玩家这一句里的原话必须留下；只有玩家没写过的心理和感官才删。
        if (
          !hasGivenQuote &&
          belongsToProtagonist &&
          PROTAGONIST_INNER.test(narration)
        ) {
          continue;
        }
        kept.push(sentence);
      }
      return kept.join("").trim();
    })
    .filter((paragraph) => paragraph !== "");
}

const WRITER_RETRY =
  "上一版不是合法的执笔输出。重写这一拍：给 3–5 段正文和一个不超过 90 字的 hint；不要新增人物动作，不要替主角加动作或台词。";
const WRITER_HINT_RETRY =
  "上一版缺少 hint。保留同样的正文，补一个不超过 90 字的 hint：先一句主角看不到的态势，再给两三个动作方向。";
const ECHO_RETRY =
  "上一版复读了玩家的话或用了「这两个字/这个词/把这一个词/一个字一个字地」这类转播句。重写这一段：直接回应内容，不要引用、复述或点评玩家原句。";

/** 执笔最多试两次；复读命中再重写一次。 */
export async function runWriter(
  input: WriterInput,
): Promise<{ value: WriterOutput; attempts: number }> {
  const messages = buildWriterMessages(input);
  const extra: string[] = [];
  let attempts = 0;

  for (let round = 1; round <= 2; round += 1) {
    let value: WriterOutput | null = null;
    for (let inner = 1; inner <= 2; inner += 1) {
      attempts += 1;
      try {
        const raw = await fetchCompatMessages(messages, extra, 3000);
        const parsed = parseWriterOutput(raw);
        const protagonist = pickProtagonist(input.bible);
        const paragraphs =
          protagonist === null
            ? parsed.paragraphs
            : stripProtagonistInvention(
                parsed.paragraphs,
                input.input,
                input.bible,
                protagonist.id,
              );
        if (paragraphs.length === 0) {
          throw new Error("执笔把正文全写成了主角的新台词。");
        }
        value = { ...parsed, paragraphs };
        break;
      } catch (error) {
        if (inner >= 2) {
          throw error;
        }
        extra.push(
          error instanceof Error && error.message.includes("hint")
            ? WRITER_HINT_RETRY
            : WRITER_RETRY,
        );
      }
    }
    if (value === null) {
      continue;
    }
    const echo = findEchoKind(input.input, value.paragraphs, input.bible);
    if (echo === null) {
      return { value, attempts };
    }
    if (round < 2) {
      extra.push(ECHO_RETRY);
    }
  }

  throw new Error("执笔两次都复读了玩家的话。");
}

/** 极端情况下用人物输出拼一个兜底正文，保证这一回合不 502。 */
export function fallbackWriter(input: WriterInput): WriterOutput {
  const protagonist = pickProtagonist(input.bible);
  const paragraphs: string[] = [];
  const reactions: string[] = [];
  for (const id of input.present) {
    if (id === protagonist?.id) {
      continue;
    }
    const thought = input.thoughts[id];
    if (thought === undefined) {
      continue;
    }
    const name = nameOf(input.bible, id);
    const action = thought.action.trim();
    const rawLine = thought.line.trim();
    // 兜底正文也不能复读玩家原话；命中的台词直接丢掉，只留动作。
    const line =
      rawLine !== "" &&
      findEchoKind(input.input, [`「${rawLine}」`], input.bible) === null
        ? rawLine
        : "";
    if (action !== "" || line !== "") {
      reactions.push(
        `${name}${action === "" ? "" : action}${line === "" ? "" : `「${line}」`}`,
      );
    }
  }
  paragraphs.push(
    "场面停了一拍。",
    reactions.length === 0
      ? "对面的人没有立刻接话，只把目光落在他身上。"
      : reactions.join(""),
    "这一拍没有散，反而更紧了。",
  );
  return {
    paragraphs,
    hint: "接住对方刚才那句话，或者直接说出你想要什么。",
    ending: null,
  };
}

export function writerClockText(clock: ClockItem[]): string {
  return describeClock(clock);
}
