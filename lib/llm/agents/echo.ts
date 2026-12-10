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
 * 引语不算；短句和惯用语不算。只用于拦「同一段环境描写又抄一遍」。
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

/**
 * 最后一层安全处理：把与最近几场逐字重复的长句/整段删掉，保留这一拍新写的内容。
 * 删空时返回空数组，由调用方决定兜底。
 */
export function stripRepeatedNarration(
  paragraphs: string[],
  recent: string[][],
): string[] {
  if (recent.length === 0) {
    return paragraphs;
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

  const result: string[] = [];
  for (const paragraph of paragraphs) {
    const normalized = normalizedNarration(paragraph);
    if (
      normalized.length >= MIN_REPEAT_PARAGRAPH &&
      previousParagraphs.some(
        (before) => before === normalized || before.includes(normalized),
      )
    ) {
      continue;
    }
    const kept = paragraph
      .split(/(?<=[。！？!?])/)
      .filter((sentence) => {
        const sentenceNormalized = normalizedNarration(sentence);
        if (sentenceNormalized.length < MIN_REPEAT_SENTENCE) {
          return true;
        }
        return !(
          previousSentences.has(sentenceNormalized) ||
          previousSentenceList.some((before) =>
            isNearDuplicateSentence(before, sentenceNormalized),
          )
        );
      })
      .join("")
      .trim();
    if (kept !== "") {
      result.push(kept);
    }
  }
  return result;
}

/**
 * 容易被当成「每拍固定背景」的常见环境物件。只用来发现装饰复读，
 * 不参与人物动作判定。
 */
const DECOR_MOTIFS = [
  "吹风机",
  "拖把",
  "水声",
  "水龙头",
  "水流",
  "电流",
  "顶灯",
  "灯管",
  "日光灯",
  "灯光",
  "卷帘门",
  "脚步声",
  "广播",
  "钟声",
  "水管",
  "暖气",
  "空调",
  "风扇",
  "换气扇",
];

function decorativeSceneCount(recent: string[][], motif: string): number {
  let count = 0;
  for (const scene of recent) {
    const text = scene
      .filter((paragraph) => !paragraph.startsWith(PLAYER_ACTION_PREFIX))
      .join("");
    if (text.includes(motif)) {
      count += 1;
    }
  }
  return count;
}

/**
 * 最近几场已经把同一件环境物件当背景写过，这一拍又写它，就算装饰复读。
 * 只出现一次也不再重复；这是「吹风机每拍都响一次」那类问题。
 */
export function findRepeatedDecoration(
  paragraphs: string[],
  recent: string[][],
): string | null {
  for (const paragraph of paragraphs) {
    for (const sentence of paragraph.split(/(?<=[。！？!?])/)) {
      const narration = sentence.replace(QUOTED_IN_OUTPUT, "");
      // 带对白或人称的句子可能在写人物动作，不当作装饰。
      if (/[他她我]/.test(narration)) {
        continue;
      }
      for (const motif of DECOR_MOTIFS) {
        if (
          narration.includes(motif) &&
          decorativeSceneCount(recent, motif) >= 1
        ) {
          return motif;
        }
      }
    }
  }
  return null;
}

/**
 * 最后一层安全处理：删掉只写环境、重复使用同一物件的句子。
 * 带对白、人物名或人称的句子不动；只由重复环境句组成的段落整段删掉。
 */
export function stripRepeatedDecoration(
  paragraphs: string[],
  recent: string[][],
  names: string[],
): string[] {
  const repeated = DECOR_MOTIFS.filter(
    (motif) => decorativeSceneCount(recent, motif) >= 1,
  );
  if (repeated.length === 0) {
    return paragraphs;
  }
  const result: string[] = [];
  for (const paragraph of paragraphs) {
    const kept = paragraph
      .split(/(?<=[。！？!?])/)
      .filter((sentence) => {
        const hasQuote = /[「『“‘]/.test(sentence);
        const hasPerson =
          /[他她我]/.test(sentence) ||
          names.some((name) => name !== "" && sentence.includes(name));
        const motif = repeated.find((item) => sentence.includes(item));
        return motif === undefined || hasQuote || hasPerson;
      })
      .join("")
      .trim();
    if (kept !== "") {
      result.push(kept);
    }
  }
  return result;
}

/** 环境收尾句里不含人物信息，比较时把常见虚词二连排除掉。 */
const CODA_STOP_CHARS = new Set(
  "的了着过又还在是有和就都也把被从到向对与而或很才只没不这那一个两几上下里外中头尾".split(
    "",
  ),
);
const MIN_CODA_SENTENCE = 10;

/** 只写环境、不写任何人物的一整句；短于下限的不参与比较。 */
function isEnvironmentOnly(sentence: string, names: string[]): boolean {
  const narration = sentence.replace(QUOTED_IN_OUTPUT, "").trim();
  if (narration === "" || /[他她我]/.test(narration)) {
    return false;
  }
  if (names.some((name) => name !== "" && narration.includes(name))) {
    return false;
  }
  return normalizedNarration(sentence).length >= MIN_CODA_SENTENCE;
}

function contentBigrams(sentence: string): string[] {
  const text = normalizedNarration(sentence);
  const grams: string[] = [];
  for (let index = 0; index + 1 < text.length; index += 1) {
    grams.push(text.slice(index, index + 2));
  }
  return grams;
}

/** 这一拍最后一句；跳过玩家动作段和空段。 */
function lastNarrationSentence(
  paragraphs: string[],
): string | null {
  for (let index = paragraphs.length - 1; index >= 0; index -= 1) {
    const paragraph = paragraphs[index];
    if (
      paragraph === undefined ||
      paragraph.trim() === "" ||
      paragraph.startsWith(PLAYER_ACTION_PREFIX)
    ) {
      continue;
    }
    const sentences = paragraph
      .split(/(?<=[。！？!?])/)
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence !== "");
    return sentences.at(-1) ?? null;
  }
  return null;
}

export interface RepeatedEnvironmentCoda {
  sentence: string;
  motif: string;
}

/**
 * 连续几拍都用「纯环境声响」收尾，哪怕换了物件，也是同一种装饰复读。
 * 只在两边都是环境句、且共享两个以上实词二连时才判定，避免误伤正常换景。
 */
export function findRepeatedEnvironmentCoda(
  paragraphs: string[],
  recent: string[][],
  names: string[] = [],
): RepeatedEnvironmentCoda | null {
  const current = lastNarrationSentence(paragraphs);
  if (current === null || !isEnvironmentOnly(current, names)) {
    return null;
  }
  const grams = contentBigrams(current);
  if (grams.length < 2) {
    return null;
  }
  const gramSet = new Set(grams);
  for (const scene of recent) {
    for (const paragraph of scene) {
      if (paragraph.startsWith(PLAYER_ACTION_PREFIX)) {
        continue;
      }
      for (const sentence of paragraph.split(/(?<=[。！？!?])/)) {
        if (!isEnvironmentOnly(sentence, names)) {
          continue;
        }
        if (normalizedNarration(sentence).length < MIN_CODA_SENTENCE) {
          continue;
        }
        const other = new Set(contentBigrams(sentence));
        const shared = grams.filter((gram) => other.has(gram));
        if (shared.length < 2) {
          continue;
        }
        const motif =
          shared.find((gram) =>
            [...gram].every((char) => !CODA_STOP_CHARS.has(char)),
          ) ?? shared[0]!;
        return { sentence: current, motif };
      }
    }
  }
  return null;
}

/** 删掉这一拍里被判成重复环境收尾的最后一句；删空就整段去掉。 */
export function stripRepeatedEnvironmentCoda(
  paragraphs: string[],
  recent: string[][],
  names: string[] = [],
): string[] {
  const coda = findRepeatedEnvironmentCoda(paragraphs, recent, names);
  if (coda === null) {
    return paragraphs;
  }
  const result = [...paragraphs];
  for (let index = result.length - 1; index >= 0; index -= 1) {
    const paragraph = result[index];
    if (
      paragraph === undefined ||
      paragraph.trim() === "" ||
      paragraph.startsWith(PLAYER_ACTION_PREFIX)
    ) {
      continue;
    }
    const trimmed = paragraph.trimEnd();
    const tail = coda.sentence.trim();
    if (!trimmed.endsWith(tail)) {
      break;
    }
    const kept = trimmed.slice(0, trimmed.length - tail.length).trimEnd();
    if (kept === "") {
      result.splice(index, 1);
    } else {
      result[index] = kept;
    }
    break;
  }
  return result;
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
