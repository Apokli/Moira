import { SESSION_LIMITS, type LedgerV2, type Mind } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import { buildMockOpening } from "@/lib/llm/mock";
import type { DirectorInput } from "@/lib/llm/agents/director";
import type { CharacterInput } from "@/lib/llm/agents/character";
import type { WriterInput } from "@/lib/llm/agents/writer";
import type { DirectorOutput, MindBeat, WriterOutput } from "@/lib/llm/agents/types";
import { nameOf, pickProtagonist, presentIdsOf } from "@/lib/llm/agents/shared";

/** 离线开场：复用旧 mock 的段落，账本转成 v2。 */
export function buildMockOpeningV2(bible: WorldBible): {
  paragraphs: string[];
  ledger: LedgerV2;
  hint: string | null;
} {
  const legacy = buildMockOpening(bible);
  return {
    paragraphs: legacy.paragraphs,
    hint: legacy.hint,
    ledger: {
      place: legacy.ledger.place,
      time: legacy.ledger.time,
      clockMinutes: 0,
      present: legacy.ledger.cast.map((member) => member.id),
      stage: [],
      recap: [],
      clock: [],
      minds: {},
    },
  };
}

const ACTIONS = [
  "把手里的东西换到另一只手上",
  "往旁边让了半步",
  "抬眼看了他一下",
  "把杯子往桌里推了推",
  "收回视线，继续做手上的事",
];

const LINES = [
  "你先说。",
  "这话我听见了。",
  "嗯，然后呢？",
  "你倒是直接。",
  "我还没想好怎么答。",
];

/** 离线导演：只有快进才换场，cue 只写位置和台上的东西。 */
export function buildMockDirector(input: DirectorInput): DirectorOutput {
  const present = presentIdsOf(input.ledger, input.bible);
  const place = input.ledger.place.trim() === "" ? "这里" : input.ledger.place;
  const nextPlace = input.advance ? `${place}外` : place;
  const nextTime = input.advance
    ? "稍后"
    : input.ledger.time.trim() === ""
      ? "此刻"
      : input.ledger.time;
  return {
    present,
    place: nextPlace,
    time: nextTime,
    cue: present.map((id) => ({
      id,
      cue: `${nameOf(input.bible, id)}在${nextPlace}，手边是刚才用到的东西。`,
    })),
    clock:
      input.ledger.clock.length > 0
        ? input.ledger.clock.slice(0, 2)
        : [{ when: "稍后", what: "外面的人开始收摊" }],
    offstage: ["楼道里有人经过"],
  };
}

/** 离线人物：心情先定，动作从心情长出来；记忆整份重写。 */
export function buildMockMind(input: CharacterInput): MindBeat {
  const index = Math.abs(input.character.name.length + input.ledger.recap.length);
  const action = ACTIONS[index % ACTIONS.length];
  const line = LINES[index % LINES.length];
  const like = input.character.likes.trim();
  const secret = input.character.secrets.trim();
  const previous = input.ledger.minds[input.character.id];
  const want =
    like === ""
      ? "把这一拍接住，不让他看出我在意"
      : like.slice(0, 30);
  const memory: Mind = {
    mood: "有点意外，但不想让他看出来。",
    view:
      previous?.view.length === 1
        ? previous.view
        : ["他说话直，我一时没接住"],
    knows:
      previous?.knows.length === 1
        ? previous.knows
        : secret === ""
          ? []
          : [secret.slice(0, 30)],
    owes: previous?.owes ?? [],
    state: input.place.trim() === "" ? [] : [`还在${input.place.slice(0, 26)}`],
    wanted: previous?.wanted.length === 1 ? previous.wanted : [want],
    lastSeen: input.ledger.clockMinutes,
    whereabouts: (input.cue.trim() || previous?.whereabouts || "").slice(
      0,
      SESSION_LIMITS.whereabouts,
    ),
  };
  return {
    mood: "我有点意外，但不想让他看出来。",
    want,
    action,
    line,
    silent: "他到底想从我这里拿走什么。",
    did: "",
    memory,
  };
}

/** 离线执笔：只缝人物输出的动作和台词，不替主角加东西。 */
export function buildMockWriter(input: WriterInput): WriterOutput {
  const protagonist = pickProtagonist(input.bible);
  const protagonistName = protagonist?.name ?? "主角";
  const place = input.director.place.trim() === "" ? "这里" : input.director.place;
  // 离线托管的第几拍：最近三场里已经出现过几次托管正文。
  const autoBeat =
    input.recent.filter((scene) =>
      scene.some((paragraph) => paragraph.includes("托管续写")),
    ).length + 1;
  const reactions = input.present
    .filter((id) => input.auto === true || id !== protagonist?.id)
    .map((id) => {
      const thought = input.thoughts[id];
      if (thought === undefined) {
        return "";
      }
      const name = nameOf(input.bible, id);
      const action = thought.action.trim();
      const line = thought.line.trim();
      return `${name}${action === "" ? "" : action}${line === "" ? "" : `，「${line}」`}`;
    })
    .filter((item) => item !== "");

  return {
    paragraphs: [
      input.advance
        ? `${protagonistName}跟着场面换到了${place}。`
        : input.auto === true
          ? `托管续写的第 ${autoBeat} 拍仍在${place}，主角和场上的人把话接了下去。`
          : input.input.trim() === ""
            ? `场面在${place}里停了一拍。`
            : `${protagonistName}的话落在${place}里。`,
      reactions.length === 0
        ? "对面的人没有立刻接话，只把目光落在他身上。"
        : reactions.join("。") + "。",
      "这一拍没有散，反而更紧了。",
    ],
    hint:
      input.auto === true
        ? "托管续写停在下一拍之前：你可以接着写，也可以让它继续。"
        : "局面停在这里：顺着她的话往下问、把话挑明，或者先不接。",
    ending: null,
  };
}
