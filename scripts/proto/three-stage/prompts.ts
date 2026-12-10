import { describeLedger } from "../../../lib/llm/prompt";
import type { Ledger, LedgerCast } from "../../../lib/session";
import {
  HARSHNESS_LABELS,
  TONE_LABELS,
  type Character,
  type WorldBible,
} from "../../../lib/world";

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

const EMPTY = "（留空）";
const RECENT_EMPTY = "（这是第一回合，没有更早的原文）";

function value(text: string): string {
  return text.trim() === "" ? EMPTY : text.trim();
}

function genderLabel(gender: Character["gender"]): string {
  if (gender === "female") {
    return "女";
  }
  if (gender === "male") {
    return "男";
  }
  return "未写";
}

/** 一个人物的八栏；导演与角色 agent 共用同一份格式。 */
export function characterFieldLines(character: Character): string[] {
  return [
    `名字：${character.name}（id：${character.id}）`,
    `性别：${genderLabel(character.gender)}`,
    `性格：${value(character.personality)}`,
    `外貌：${value(character.looks)}`,
    `能力：${value(character.abilities)}`,
    `喜好：${value(character.likes)}`,
    `弱点：${value(character.weaknesses)}`,
    `秘密：${value(character.secrets)}`,
  ];
}

function describeWorld(bible: WorldBible): string {
  const rules = bible.world.rules.items.filter((rule) => rule.trim() !== "");
  return [
    `一句话设定：${value(bible.oneline)}`,
    `第一个场景：${value(bible.firstScene)}`,
    `世界名字：${value(bible.world.name)}`,
    `基调：${bible.world.tone === "" ? EMPTY : TONE_LABELS[bible.world.tone]}`,
    `世界恶劣度：${
      bible.world.harshness === ""
        ? EMPTY
        : HARSHNESS_LABELS[bible.world.harshness]
    }`,
    `世界规则：${rules.length === 0 ? EMPTY : rules.join("；")}`,
  ].join("\n");
}

export function recentText(recent: string[][]): string {
  if (recent.length === 0) {
    return RECENT_EMPTY;
  }
  return recent
    .map(
      (scene, index) =>
        `【最近第 ${index + 1} 场】（越靠后越近）\n${scene.join("\n")}`,
    )
    .join("\n\n");
}

export const DIRECTOR_SYSTEM_PROMPT = [
  "你是「导演」，只决定这一回合怎么走，不写正文，也不写账本。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出必须严格符合这个结构：",
  '{"beat":{"who":["人物id"],"task":{"id":"人物id","want":"这一拍她要达到的具体结果","how":"用什么手段去压"},"change":"这一回合必须发生的改变","hook":"留给下一拍的钩子","scene":"继续 或 收尾"}}',
  "导演只负责四件事：",
  "1. 推进：这一回合必须比上一回合往前走一步，不能原地重复同一个要求。",
  "2. 谁出手：who 只能从在场人物里选 1–2 个，写人物 id，不要写名字或占位符。",
  "3. 这一拍必须有什么改变：change 写一件外部可见、不可撤销的改变——交出一样东西、做了一步实质推进、答应或拒绝到底、立场或关系变了。只把同一个要求再问一遍不算改变。",
  "4. 什么时候收尾：scene 只写「继续」或「收尾」；只有这一场已经没有可推进的下一拍时才写「收尾」。",
  "task 只给 who 里的一个人：want 是她这一拍要拿到的具体结果；how 是她准备用的手段，要和她的能力、喜好一致。",
  "hook 是留给下一拍的钩子，一句；没有就写空串。",
].join("\n");

export interface DirectorInput {
  bible: WorldBible;
  ledger: Ledger;
  recent: string[][];
  input: string;
  presentIds: string[];
}

export function buildDirectorMessages(input: DirectorInput): ChatMessage[] {
  const present = input.bible.characters.filter((character) =>
    input.presentIds.includes(character.id),
  );
  const presentText =
    present.length === 0
      ? "（账本里没有在场人物）"
      : present
          .map(
            (character, index) =>
              `${index + 1}. ${characterFieldLines(character).join("\n   ")}`,
          )
          .join("\n");

  return [
    { role: "system", content: DIRECTOR_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        "请决定玩家这一回合之后，下一拍怎么走。",
        "",
        "【设定摘要】",
        describeWorld(input.bible),
        "",
        "【在场人物】",
        presentText,
        "",
        "【账本】",
        describeLedger(input.ledger, input.bible),
        "",
        "【最近 3 场原文】",
        recentText(input.recent),
        "",
        "【玩家这一回合的原话】",
        input.input,
      ].join("\n"),
    },
  ];
}

export const CHARACTER_SYSTEM_PROMPT = [
  "你是故事里的一个角色，只扮演被指派的那个人。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出必须严格符合这个结构：",
  '{"action":"外部可见的动作（不写心理旁白）","line":"台词，可以为空串","silent":"没说出口的（给执笔做潜台词，不会直接进正文）","gives":"这一拍让出/给出的东西，没有就空串","refuses":"拒绝的，没有就空串"}',
  "角色规则只有这些：",
  "1. 按自己的喜好、能力、弱点行事；用你惯用的方式施加影响，不要变成审问或说教。",
  "2. 力度逐回合加重：试探 → 明说 → 动手；不要三回合都停在同一个力度。",
  "3. 不复述玩家刚说的话，不引用玩家原句，不转播「你刚才说」「这两个字」这类元话语。",
  "4. 只知道自己知道的事；账本里没写、你的设定里也没有的信息，不要凭空说出来。",
  "5. 不许安排地点或时间，不许替玩家决定去哪、什么时候走。",
  "action 写别人看得见的动作；line 写你说出口的话；silent 写没说出口的潜台词；gives 和 refuses 只写这一拍实际让出或拒绝的东西。",
].join("\n");

export interface CharacterInput {
  character: Character;
  member: LedgerCast | undefined;
  recent: string[][];
  input: string;
  task: { want: string; how: string };
}

export function buildCharacterMessages(input: CharacterInput): ChatMessage[] {
  const member = input.member;
  const memberText =
    member === undefined
      ? "（账本里还没有你的条目）"
      : [
          `在哪：${value(member.at)}`,
          `在做什么：${value(member.doing)}`,
          `此刻想要什么：${value(member.wantsNow)}`,
          `现在知道：${member.knows.length === 0 ? EMPTY : member.knows.join("；")}`,
          `现在欠或被欠：${
            member.owes.length === 0 ? EMPTY : member.owes.join("；")
          }`,
          `当下状态：${value(member.condition)}`,
        ].join("\n");

  return [
    { role: "system", content: CHARACTER_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        "你就是下面这个人。请以她的身份回应玩家这一回合。",
        "",
        "【你自己】",
        characterFieldLines(input.character).join("\n"),
        "",
        "【你在账本里的当下】",
        memberText,
        "",
        "【最近 3 场原文】",
        recentText(input.recent),
        "",
        "【玩家这一回合的原话】",
        input.input,
        "",
        "【导演给你的这一拍】",
        `想要的结果：${value(input.task.want)}`,
        `准备用的手段：${value(input.task.how)}`,
      ].join("\n"),
    },
  ];
}

export const WRITER_SYSTEM_PROMPT = [
  "你是「执笔」，只负责把导演的节拍和角色的回应写成正文，并独占账本写入。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出沿用现有回合格式：",
  '{"scene":{"paragraphs":["…"]},"update":{"place":"…","time":"…","cast":[{"id":"从设定里照抄的 id","at":"…","doing":"…","wantsNow":"…","knows":["此刻仍然成立的信息"],"owes":["此刻仍然被欠或欠着的"],"condition":"…"}],"facts_add":["…"],"rules_used_add":[{"rule":"…","cost":"…"}],"open_add":["…"],"open_done":["…"]},"hint":"…","ending":null}',
  "正文：第三人称，3–5 段，每段 1–400 字，中文。",
  "不复述玩家原话，不写「你刚才说」「这两个字」「重复了一遍」这类元话语，也不写「他该怎么办」这类反问收尾。",
  "把每个角色的 action、line 缝进正文；台词尽量保留角色原话，只做必要的衔接润色。silent 只当潜台词，不要直接写成心理旁白。",
  "如果角色给出了 gives 或 refuses，要在正文里让玩家看见这个让出或拒绝；没有给出的东西不要替角色给。",
  "账本只有你写：",
  "- facts_add 每回合最多 2 条，只写以后不得推翻的新事实；place/time 只在玩家明确移动或时间真的过去时才改。",
  "- cast 的 knows/owes 每回合整份重写（最多 12 / 8 条），删掉过时和重复的；condition 只写伤、醉、被通缉这类当下状态。",
  "- open_add 一个悬念只写一条；已经收束的旧线头放进 open_done。",
  "- update 里没有变化的字段可以省略；数组没有内容时给空数组。",
  "hint 是给玩家看的方向提示，一句，最多 60 字，给两三个这一拍能做的具体动作方向；不是正文，不要写「你可以输入……」。",
  "只有剧情自然走到结局时才给 ending；否则给 null。不要写未成年性内容、不要写现实政治、不要写真实伤害。",
].join("\n");

/** 执笔拿不到设定，只按 id→名字 的映射展示账本里的人物。 */
function describeLedgerLite(
  ledger: Ledger,
  names: Map<string, string>,
): string {
  const castLines =
    ledger.cast.length === 0
      ? ["（没有在场人物）"]
      : ledger.cast.flatMap((member) => [
          `- ${names.get(member.id) ?? member.id}（id：${member.id}）`,
          `  在哪：${value(member.at)}`,
          `  在做什么：${value(member.doing)}`,
          `  此刻想要什么：${value(member.wantsNow)}`,
          `  现在知道：${member.knows.length === 0 ? EMPTY : member.knows.join("；")}`,
          `  现在欠或被欠：${
            member.owes.length === 0 ? EMPTY : member.owes.join("；")
          }`,
          `  当下状态：${value(member.condition)}`,
        ]);
  const facts =
    ledger.facts.length === 0 ? [EMPTY] : ledger.facts.map((item) => `- ${item}`);
  const rules =
    ledger.rules.length === 0
      ? [EMPTY]
      : ledger.rules.map(
          (item) =>
            `- ${item.rule}（代价：${value(item.cost)}；第 ${item.turn} 回合）`,
        );
  const open =
    ledger.open.length === 0 ? [EMPTY] : ledger.open.map((item) => `- ${item}`);

  return [
    `已完成的回合数：${ledger.turn}`,
    `地点：${value(ledger.place)}`,
    `时间：${value(ledger.time)}`,
    "",
    "在场人物：",
    ...castLines,
    "",
    "不可撤销的事实：",
    ...facts,
    "",
    "用过的世界规则：",
    ...rules,
    "",
    "还悬着的线头：",
    ...open,
  ].join("\n");
}

export interface WriterCharacterLine {
  id: string;
  name: string;
  output: {
    action: string;
    line: string;
    silent: string;
    gives: string;
    refuses: string;
  };
}

export interface WriterInput {
  ledger: Ledger;
  recent: string[][];
  input: string;
  beat: unknown;
  characters: WriterCharacterLine[];
  currentParagraphs: string[];
}

export function buildWriterMessages(input: WriterInput): ChatMessage[] {
  const characterText =
    input.characters.length === 0
      ? "（这一回合没有角色回应）"
      : input.characters
          .map(
            (item) =>
              `【${item.name}（id：${item.id}）】\n${JSON.stringify(item.output)}`,
          )
          .join("\n\n");

  return [
    { role: "system", content: WRITER_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        "请把这一拍写成正文，并给出账本增量与 hint。",
        "",
        "【导演这一拍】",
        JSON.stringify(input.beat, null, 2),
        "",
        "【角色这一拍给出的】",
        characterText,
        "",
        "【账本】",
        describeLedgerLite(
          input.ledger,
          new Map(input.characters.map((item) => [item.id, item.name])),
        ),
        "",
        "【最近 3 场原文】",
        recentText(input.recent),
        "",
        "【玩家这一回合的原话】",
        input.input,
        "",
        "【本场已有段落】",
        input.currentParagraphs.length === 0
          ? "（空）"
          : input.currentParagraphs.join("\n"),
      ].join("\n"),
    },
  ];
}
