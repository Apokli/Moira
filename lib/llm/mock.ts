import type {
  Ledger,
  LedgerUpdate,
} from "@/lib/session";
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
function trim(text: string, max: number): string {
  return text.trim().slice(0, max);
}

/** mock 开场：段落来自 firstScene，开场账本给出每个人的初始位置。 */
export function buildMockOpening(bible: WorldBible): {
  paragraphs: string[];
  ledger: Ledger;
} {
  const names = bible.characters
    .map((character) => character.name.trim())
    .filter((name) => name !== "");
  const primary = names[0] ?? "主角";
  const place =
    bible.world.name.trim() !== "" ? bible.world.name.trim() : "开场的地方";
  const paragraphs = splitParagraphs(bible.firstScene);
  paragraphs.push(
    names.length > 0
      ? `在场的人：${names.join("、")}。`
      : "在场的人还没有名字。",
  );
  if (paragraphs.length < 2) {
    paragraphs.unshift("故事从这里开始。");
  }
  if (paragraphs.length > 4) {
    paragraphs.length = 4;
  }

  const wants = bible.characters[0]?.wants.trim() ?? "";
  const ledger: Ledger = {
    place: trim(place, 80),
    time: "故事开始的时候",
    cast: bible.characters.map((character) => ({
      id: character.id,
      at: trim(place, 80),
      doing: "刚到场",
      wantsNow: trim(character.wants, 80),
      knows:
        character.knows.trim() === ""
          ? []
          : [trim(character.knows, 80)],
      owes: [],
      condition: "",
    })),
    facts: [],
    rules: [],
    open:
      wants === ""
        ? []
        : [trim(`${primary}想要的：${wants}`, 80)],
    turn: 0,
  };

  return { paragraphs, ledger };
}

const TURN_OPENERS = [
  "没有迟疑，",
  "停了一拍，",
  "先把呼吸放稳，",
  "看了一眼四周，",
  "顺着刚才的话头，",
];

const TURN_REACTIONS = [
  "没有立刻接话，只是把目光移开了。",
  "往旁边让了半步，手停在半空。",
  "低声重复了一遍刚才那句话。",
  "先看了看门口，又看回来。",
  "把杯子往桌里推了推。",
];

const TURN_CLOSERS = [
  "这件事落下来以后，还得决定下一步往哪走。",
  "话到这里没有散，反而更紧了。",
  "四周安静了一会儿，才有人动。",
  "眼下还没有到收场的时候。",
  "接下来怎么做，仍在你手里。",
];

/** mock 回合：始终引用玩家输入，facts 至少追加一条。 */
export function buildMockTurn(
  bible: WorldBible,
  ledger: Ledger,
  _recent: string[][],
  input: string,
): { paragraphs: string[]; update: LedgerUpdate; ending: string | null } {
  const names = bible.characters
    .map((character) => character.name.trim())
    .filter((name) => name !== "");
  const primaryName = names[0] ?? "主角";
  const otherName = names[1] ?? "旁边的人";
  const place = ledger.place.trim() !== "" ? ledger.place : "这里";
  const turn = ledger.turn + 1;
  const action = trim(input, 80);
  const castId =
    ledger.cast.find((member) =>
      bible.characters.some((character) => character.id === member.id),
    )?.id ??
    bible.characters[0]?.id ??
    "";

  const paragraphs = [
    `${TURN_OPENERS[(turn - 1) % TURN_OPENERS.length]}${primaryName}照你说的做了：${action}`,
    `${otherName}${TURN_REACTIONS[(turn - 1) % TURN_REACTIONS.length]}`,
    TURN_CLOSERS[(turn - 1) % TURN_CLOSERS.length],
  ];

  const update: LedgerUpdate = {
    place: trim(place, 80),
    time: `第 ${turn} 回合之后`,
    cast:
      castId === ""
        ? []
        : [
            {
              id: castId,
              doing: trim(`刚做完：${action}`, 80),
              wantsNow: trim(bible.characters[0]?.wants ?? "", 80),
              knows_add:
                turn % 2 === 0
                  ? [trim(`${otherName}看见了${primaryName}的举动`, 80)]
                  : [],
              owes_add: [],
            },
          ],
    facts_add: [trim(`${primaryName}做了：${action}`, 80)],
    rules_used_add: [],
    open_add:
      turn % 2 === 1
        ? [trim(`${primaryName}还没决定下一步`, 80)]
        : [],
    open_done: [],
  };

  return { paragraphs, update, ending: null };
}

export function buildMockStory(bible: WorldBible): Story {
  const names = bible.characters
    .map((character) => character.name.trim())
    .filter((name) => name !== "");

  const primary = names[0] ?? "主角";
  const others = names.slice(1);
  const worldName = bible.world.name.trim();
  const wants = bible.characters[0]?.wants.trim() ?? "";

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
