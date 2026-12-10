import type { WorldBible } from "@/lib/world";
import { PLAYER_ACTION_PREFIX } from "@/lib/session";

const HAN_RUN = /[\u3400-\u4dbf\u4e00-\u9fff]+/g;
const QUOTED_IN_OUTPUT = /「[^」]*」|“[^”]*”|『[^』]*』|‘[^’]*’/g;
const QUOTED_SPEECH =
  /「([^」]*)」|『([^』]*)』|“([^”]*)”|‘([^’]*)’|"([^"]*)"/g;
const SPEECH_AFTER_VERB = /[说问答喊回](?:道|了|着)?[：:，,]?([^。！？\n]+)/g;

/** 「这两个字 / 这个词 / 把这一个词 / 一个字一个字地」这类转播腔。 */
const META_VARIANT =
  /(?:这|那)(?:两|几|一)?个字|(?:这|那)(?:一)?个词|把(?:这|那)?(?:一)?个?词|一个字一个字|逐字|原话|照念|学舌/;
/** 「重复了一遍」「复述」；同句里带指代/引语才算。 */
const META_ECHO = /重复了一遍|复述|重复说|学说了一遍/;
const SAY_ONCE = /说了一遍|念了一遍/g;
const SAY_ONCE_BEFORE = /把|将|跟着|照着|学|原话|刚说|刚才|他刚|她刚|重复/;
const SAY_ONCE_AFTER = /^[^。！？\n]{0,6}(他|她|这句|那句|原话|刚才)/;
const MIN_QUOTE_ECHO = 8;

function hasMetaEcho(output: string): boolean {
  if (META_VARIANT.test(output) || META_ECHO.test(output)) {
    return true;
  }
  for (const match of output.matchAll(SAY_ONCE)) {
    const index = match.index ?? 0;
    const before =
      output
        .slice(Math.max(0, index - 20), index)
        .split(/[。！？\n]/)
        .at(-1) ?? "";
    if (SAY_ONCE_BEFORE.test(before)) {
      return true;
    }
    const after = output.slice(
      index + match[0].length,
      index + match[0].length + 8,
    );
    if (SAY_ONCE_AFTER.test(after)) {
      return true;
    }
  }
  return false;
}

/** 玩家这一回合说出口的话：优先取引号内容，没有引号就取「说/问/喊/答/回」后面的部分。 */
function playerSpeech(input: string): string {
  const quoted = [...input.matchAll(QUOTED_SPEECH)]
    .map(
      (match) =>
        match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? "",
    )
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
 * 找复读痕迹：meta（转播腔）或 quote（引号里照念玩家 ≥5 字片段）。
 * 设定里的人名地名先剔掉，避免把正常提到名字误判成复读。
 */
export function findEchoKind(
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

const MIN_REPEAT_SENTENCE = 14;
const MIN_REPEAT_PARAGRAPH = 24;
/** 近逐字重复：长句只差一两个字，同样算复读。 */
const MIN_NEAR_SENTENCE = 18;
const NARRATION_NOISE =
  /[\s，。！？、：；,.!?:;""''「」『』…—\-（）()【】\[\]《》]/g;

/** 带上限的编辑距离；超过 max 就提前返回 max + 1。 */
function editDistanceWithin(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) {
    return max + 1;
  }
  const previous = new Array<number>(b.length + 1);
  const current = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) {
    previous[j] = j;
  }
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    let rowMin = current[0] ?? 0;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
      rowMin = Math.min(rowMin, current[j] ?? 0);
    }
    if (rowMin > max) {
      return max + 1;
    }
    for (let j = 0; j <= b.length; j += 1) {
      previous[j] = current[j] ?? 0;
    }
  }
  return previous[b.length] ?? max + 1;
}

/** 长句近逐字重复：同一句只改一两个字也算，避免换个虚词再抄一遍。 */
function isNearDuplicateSentence(a: string, b: string): boolean {
  if (a === b) {
    return true;
  }
  const shorter = Math.min(a.length, b.length);
  if (shorter < MIN_NEAR_SENTENCE) {
    return false;
  }
  const max = shorter >= 30 ? 3 : 2;
  return editDistanceWithin(a, b, max) <= max;
}

/** 去掉引语和标点，只比较叙述部分；标点/空白差异不影响判定。 */
function normalizedNarration(text: string): string {
  return text.replace(QUOTED_IN_OUTPUT, "").replace(NARRATION_NOISE, "");
}

export interface RepeatedNarration {
  kind: "paragraph" | "sentence";
  text: string;
}

/**
 * 跨回合找逐字重复的叙述：整段（标点/空白归一化后相同或包含）或长句。
 * 引语不算；短句和惯用语不算。只用于回归/探针检查，不进入执笔的接受或删除路径。
 */
export function findRepeatedNarration(
  paragraphs: string[],
  recent: string[][],
): RepeatedNarration | null {
  if (recent.length === 0) {
    return null;
  }
  const previousSentences = new Set<string>();
  const previousSentenceList: string[] = [];
  const previousParagraphs: string[] = [];
  for (const scene of recent) {
    for (const paragraph of scene) {
      if (paragraph.startsWith(PLAYER_ACTION_PREFIX)) {
        continue;
      }
      const normalized = normalizedNarration(paragraph);
      if (normalized.length >= MIN_REPEAT_PARAGRAPH) {
        previousParagraphs.push(normalized);
      }
      for (const sentence of paragraph
        .replace(QUOTED_IN_OUTPUT, "")
        .split(/(?<=[。！？!?])/)) {
        const sentenceNormalized = normalizedNarration(sentence);
        if (sentenceNormalized.length >= MIN_REPEAT_SENTENCE) {
          previousSentences.add(sentenceNormalized);
          previousSentenceList.push(sentenceNormalized);
        }
      }
    }
  }

  for (const paragraph of paragraphs) {
    const normalized = normalizedNarration(paragraph);
    if (
      normalized.length >= MIN_REPEAT_PARAGRAPH &&
      previousParagraphs.some(
        (before) => before === normalized || before.includes(normalized),
      )
    ) {
      return { kind: "paragraph", text: paragraph };
    }
    for (const sentence of paragraph
      .replace(QUOTED_IN_OUTPUT, "")
      .split(/(?<=[。！？!?])/)) {
      const sentenceNormalized = normalizedNarration(sentence);
      if (
        sentenceNormalized.length >= MIN_REPEAT_SENTENCE &&
        (previousSentences.has(sentenceNormalized) ||
          previousSentenceList.some((before) =>
            isNearDuplicateSentence(before, sentenceNormalized),
          ))
      ) {
        return { kind: "sentence", text: sentence };
      }
    }
  }
  return null;
}

/** 最近一场最后一段是不是用问题收尾；用来拦住连续两拍都逼玩家回答。 */
export function recentEndsWithQuestion(recent: string[][]): boolean {
  const last = recent.at(-1);
  if (last === undefined) {
    return false;
  }
  for (let index = last.length - 1; index >= 0; index -= 1) {
    const paragraph = last[index];
    if (
      paragraph === undefined ||
      paragraph.trim() === "" ||
      paragraph.startsWith(PLAYER_ACTION_PREFIX)
    ) {
      continue;
    }
    return /[？?]\s*[」』”’"']?\s*$/.test(paragraph.trim());
  }
  return false;
}

export function endsWithQuestion(paragraphs: string[]): boolean {
  for (let index = paragraphs.length - 1; index >= 0; index -= 1) {
    const paragraph = paragraphs[index];
    if (paragraph === undefined || paragraph.trim() === "") {
      continue;
    }
    return /[？?]\s*[」』”’"']?\s*$/.test(paragraph.trim());
  }
  return false;
}
