import type { WorldBible } from "@/lib/world";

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
