import type { Story } from "@/lib/story";
import type { WorldBible } from "@/lib/world";

/** 把用户写的第一个场景切成 2–3 段；只改分段，不改字。 */
function splitParagraphs(text: string): string[] {
  const normalized = text.trim();
  if (normalized === "") {
    return [];
  }

  const sentences =
    normalized
      .match(/[^。！？!?；;\n]+[。！？!?；;]?/g)
      ?.map((sentence) => sentence.trim())
      .filter((sentence) => sentence !== "") ?? [normalized];

  if (sentences.length === 1) {
    const sentence = sentences[0];
    const comma = sentence.search(/[，,、]/);
    if (comma > 0 && comma < sentence.length - 1) {
      return [
        sentence.slice(0, comma + 1).trim(),
        sentence.slice(comma + 1).trim(),
      ].filter((part) => part !== "");
    }
    if (sentence.length >= 8) {
      const middle = Math.ceil(sentence.length / 2);
      return [sentence.slice(0, middle), sentence.slice(middle)];
    }
    return [sentence];
  }

  if (sentences.length <= 3) {
    return sentences;
  }

  const perParagraph = Math.ceil(sentences.length / 3);
  const paragraphs: string[] = [];
  for (let index = 0; index < sentences.length; index += perParagraph) {
    paragraphs.push(sentences.slice(index, index + perParagraph).join(""));
  }
  return paragraphs.slice(0, 3);
}

/**
 * 离线示范故事：完全确定性，只用 bible 里的文字与名字，加少量中性连接句。
 * 同一个 bible 永远得到同一个 story；id 以 mock- 开头，播放页据此显示离线提示。
 */
export function buildMockStory(bible: WorldBible): Story {
  const names = bible.characters
    .map((character) => character.name.trim())
    .filter((name) => name !== "");

  const primary = names[0] ?? "主角";
  const others = names.slice(1);
  const worldName = bible.world.name.value.trim();
  const wants = bible.characters[0]?.wants.value.trim() ?? "";

  const openingText = [
    ...splitParagraphs(bible.firstScene),
    names.length > 0 ? `在场的人：${names.join("、")}。` : "在场的人还没有名字。",
  ];

  return {
    id: `mock-${bible.id}`,
    title: worldName === "" ? "第一幕" : `${worldName}·第一幕`,
    language: "zh",
    start: "opening",
    scenes: {
      opening: {
        id: "opening",
        text: openingText,
        choices: [
          { id: "mock-choice-continue", label: "继续看下去", next: "second" },
          { id: "mock-choice-stop", label: "就此停下", next: "ending" },
        ],
      },
      second: {
        id: "second",
        text: [
          `${primary}停了一下，没有把话说满。`,
          wants === ""
            ? `${primary}想要什么，还没有说出口。`
            : `${primary}想要的，仍是${wants}。`,
          others.length > 0
            ? `${others.join("、")}看着${primary}，等一个回答。`
            : "四下里没有人替这个人回答。",
        ],
        choices: [
          { id: "mock-choice-finish", label: "让这一幕停在这里", next: "ending" },
        ],
      },
      ending: {
        id: "ending",
        text: [
          `${primary}把这一幕留在身后，没有回头。`,
          "（离线示范到此结束。）",
        ],
        choices: [],
      },
    },
  };
}
