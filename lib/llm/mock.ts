import type { Ledger, LedgerUpdate } from "@/lib/session";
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
  hint: string | null;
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

  const likes = bible.characters[0]?.likes.trim() ?? "";
  const ledger: Ledger = {
    place: trim(place, 80),
    time: "故事开始的时候",
    cast: bible.characters.map((character) => ({
      id: character.id,
      at: trim(place, 80),
      doing: "刚到场",
      wantsNow: trim(character.likes, 80),
      knows:
        character.secrets.trim() === ""
          ? []
          : [trim(character.secrets, 80)],
      owes: [],
      condition: "",
    })),
    facts: [],
    rules: [],
    open:
      likes === ""
        ? []
        : [trim(`${primary}想要的：${likes}`, 80)],
    turn: 0,
  };

  return {
    paragraphs,
    ledger,
    hint: `先开口问一句、把话岔开，或者等对方先动。`,
  };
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

const TURN_HINTS = [
  "接住这句话、反问一句，或者干脆不吭声。",
  "顺着往下走、停下来观察，或者直接转身。",
  "应下这个台阶、讨价还价，或者把话说死。",
];

const OPEN_THREADS = [
  "对方还没说清真正想要什么",
  "门外那件事还没有人提起",
  "那句欠下的话还没还",
  "码头上的约定还悬着",
  "谁先开口还没定",
];

/** mock 回合：动作由正文上方的「你 · …」行展示，正文只写反应；facts 至少追加一条。 */
export function buildMockTurn(
  bible: WorldBible,
  ledger: Ledger,
  _recent: string[][],
  input: string,
  advance = false,
): {
  paragraphs: string[];
  update: LedgerUpdate;
  ending: string | null;
  hint: string | null;
} {
  const names = bible.characters
    .map((character) => character.name.trim())
    .filter((name) => name !== "");
  const primaryName = names[0] ?? "主角";
  const otherName = names[1] ?? "旁边的人";
  const place = ledger.place.trim() !== "" ? ledger.place : "这里";
  const turn = ledger.turn + 1;
  const action = trim(input, 80);
  // 同一地点最多待 6 回合：第 7 回合换到门外，让前端出现一行场景分隔。
  const moved = advance || turn === 7;
  const nextPlace = moved
    ? advance
      ? `${place}外`
      : `${place}东门外`
    : place;
  const nextTime = moved ? (advance ? "稍后" : "入夜") : ledger.time;
  const castId =
    ledger.cast.find((member) =>
      bible.characters.some((character) => character.id === member.id),
    )?.id ??
    bible.characters[0]?.id ??
    "";

  const paragraphs = advance
    ? [
        `${primaryName}推门进去的时候，${otherName}已经在里面了。`,
        `${otherName}正低头做自己的事，听见门响才抬眼。`,
        "新的地方没有等他。",
      ]
    : [
        `${TURN_OPENERS[(turn - 1) % TURN_OPENERS.length]}${primaryName}照你说的做了。`,
        `${otherName}${TURN_REACTIONS[(turn - 1) % TURN_REACTIONS.length]}`,
        TURN_CLOSERS[(turn - 1) % TURN_CLOSERS.length],
      ];

  const update: LedgerUpdate = {
    place: trim(nextPlace, 80),
    time: trim(nextTime, 80),
    cast:
      castId === ""
        ? []
        : [
            {
              id: castId,
              doing: advance ? "刚换了场景" : trim(`刚做完：${action}`, 80),
              wantsNow: trim(bible.characters[0]?.likes ?? "", 80),
              knows: [trim(`稽核组第 ${turn + 3} 天后来查账`, 80)],
              owes: turn >= 8 ? [trim("欠茶摊三块钱", 80)] : [],
            },
          ],
    facts_add: [
      advance
        ? trim(`换到了：${nextPlace}`, 80)
        : trim(`${primaryName}做了：${action}`, 80),
    ],
    rules_used_add: [],
    open_add: [trim(OPEN_THREADS[(turn - 1) % OPEN_THREADS.length], 80)],
    open_done: [],
  };

  return {
    paragraphs,
    update,
    ending: null,
    hint: TURN_HINTS[(turn - 1) % TURN_HINTS.length],
  };
}

