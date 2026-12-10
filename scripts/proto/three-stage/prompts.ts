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

/** 第三人称代词；没写性别时不用猜，直接让执笔用名字。 */
export function pronounOf(character: Character): string {
  if (character.gender === "female") {
    return "她";
  }
  if (character.gender === "male") {
    return "他";
  }
  return "未定（用名字）";
}

/**
 * 找玩家控制的主角。设定本身没有这个字段；创建向导约定第一个人物就是主角，
 * 所以默认取 characters[0]，显式传入 id 或名字时优先用它。
 */
export function pickProtagonist(
  bible: WorldBible,
  requested: string | undefined,
): Character | null {
  const wanted = requested?.trim() ?? "";
  if (wanted !== "") {
    const found = bible.characters.find(
      (character) => character.id === wanted || character.name === wanted,
    );
    if (found !== undefined) {
      return found;
    }
  }
  return bible.characters[0] ?? null;
}

/**
 * 给执笔的只读代词表。主角由参数指定（没指定时见 pickProtagonist）。
 * 只给 id / 名字 / 代词 / 是否主角，不给性格与秘密。
 */
export function describePronounTable(
  bible: WorldBible,
  protagonistId: string,
): string {
  return [
    "id | 名字 | 代词 | 是否主角",
    ...bible.characters.map(
      (character) =>
        `${character.id} | ${character.name} | ${pronounOf(character)} | ${
          character.id === protagonistId ? "是" : "否"
        }`,
    ),
  ].join("\n");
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
  '{"beat":{"who":["人物id"],"tasks":[{"id":"人物id","want":"这个人这一拍要拿到的具体结果","how":"这个人准备用的手段","outcome":"give 或 refuse 或 shift","result":"这个人这一拍具体拿到或失去什么"}],"repeatKey":"这一拍主要诉求的短标签，4–8 字；同一件事必须一直用同一个标签","change":"这一回合必须发生的改变","hook":"留给下一拍的钩子","scene":"继续 或 收尾"}}',
  "导演只负责四件事：",
  "1. 推进：这一回合必须比上一回合往前走一步，不能原地重复同一个要求。",
  "2. 谁出手：tasks 是 1–2 项，每一项都属于一个在场人物。id 必须唯一、必须在场、不许是主角；who 只写有 task 的人，谁没有自己的诉求就不要写进 who。",
  "3. 这一拍必须有什么改变：change 写一件外部可见、不可撤销的新改变——交出一样东西、做了一步实质推进、答应或拒绝到底、立场或关系变了。不能是上一回合那件事换种说法；同一个诉求（同一件要对方承认或说清的事）一场戏里最多出现两次，第三次必须直接给结果：给、拒、或改成明确条件。",
  '每个 task 的 outcome 是那个人这一拍的落点，只能三选一：give（交出一件具体的东西：一句真话、一次让步、一个答案、一次靠近、一样实物）、refuse（明确拒绝，并写清拒绝之后改谈什么）、shift（把话题或注意力移到一件新事情上）。result 必须写清那个人自己具体拿到或失去什么，不能写「给一个交代」这类空话。',
  "两个同场的人各有诉求时，两项必须不同，方向可以相反：一个人要拉，另一个人可以拆；一个人要争，另一个人可以让。每项 want 都必须是那个人自己想要的，result 必须是那个人自己拿到或失去的。不许写「当见证」「递水」「在旁边看」「替别人传话」这类任务——那样的人不该进 who。",
  "同一个诉求进入第三拍之前，必须落到 give 或 refuse，不许到第三拍还 shift 走开。任何一拍给了结果（give 或 refuse）之后，下一拍必须换新诉求或 shift，不许再追同一件事。",
  "下面会列出【本场已经落地的改变】。新 change 必须与每一条都不同：换词不算不同，必须是状态真的变了——谁得到了什么、谁失去了什么、谁改了口、谁做了之前没做过的事。只把上一拍的说法换个说法、换个人称、换个情绪，都不算。",
  "repeatKey 是这一拍核心诉求的短标签（4–8 字，例如「逼认那一眼」「要一句准话」）。两项诉求不同时，写最主要那一项（tasks 的第一项）的标签。同一件事不管换多少种说法，repeatKey 必须一模一样；换了新诉求才换标签。前两拍的标签会列在下面，先看清再用。",
  "4. 什么时候收尾：scene 只写「继续」或「收尾」；只有这一场已经没有可推进的下一拍时才写「收尾」。",
  "玩家这一回合写下的动作是命令，必须照办：玩家写「往前走」「带我看看操场」，这一拍就得真的移动，不许安排任何角色拦住他、拖住他、要求他先答话。",
  "玩家控制的人物是主角，玩家原话里的「我」就是他。who 里只选其他在场人物，不许把主角写进 who，也不许替主角安排台词或动作。",
  "人物不许提出换地点、去某处、安排下一次见面，也不许自己先挪步把主角往别处带；目的地只能由玩家提出。玩家这一回合没有移动时，change 里不能出现「她带他去某处」「两人走到某处」，place 也不许因此改变。",
  "不许把玩家写的动作改派给别人：玩家写「我转身往前走」，就不能写成别人先走、主角跟上；这一拍必须以主角的动作已经发生为起点。",
  "主角在移动或离开时，change 必须写他真的到了新位置；人物只能跟着走、在走动中说话，不能拦住他，也不能要求他先答话再走。",
  "人物不得用身体阻挡主角离开或前进；可以把话说得更急、跟着走、边走边说。",
  "每个 task 只属于 tasks 里的一个人：want 是那个人这一拍要拿到的具体结果；how 是那个人准备用的手段，要和那个人的能力、喜好一致。两个 task 的 want 不许是同一件事换说法。",
  "hook 是留给下一拍的钩子，一句；没有就写空串。",
].join("\n");

export interface DirectorInput {
  bible: WorldBible;
  protagonistId: string;
  ledger: Ledger;
  recent: string[][];
  input: string;
  presentIds: string[];
  previousWants: string[];
}

export function buildDirectorMessages(input: DirectorInput): ChatMessage[] {
  const present = input.bible.characters.filter((character) =>
    input.presentIds.includes(character.id),
  );
  const protagonist = input.bible.characters.find(
    (character) => character.id === input.protagonistId,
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
        "【玩家控制的人物】",
        protagonist === undefined
          ? "（未指定；玩家原话里的「我」就是主角）"
          : `${protagonist.name}（id：${protagonist.id}）——玩家原话里的「我」就是他。这一回合的动作已经由他做完，who 不要选他，也不要替他写台词或动作。`,
        "",
        "【在场人物】",
        presentText,
        "",
        "【账本】",
        describeLedger(input.ledger, input.bible),
        "",
        "【本场已经落地的改变（最近 8 条；新 change 必须和每一条都不同，换词不算不同）】",
        input.ledger.facts.length === 0
          ? "（还没有落地的改变）"
          : input.ledger.facts
              .slice(-8)
              .map((fact, index) => `${index + 1}. ${fact}`)
              .join("\n"),
        "",
        "【最近 3 场原文】",
        recentText(input.recent),
        "",
        "【玩家这一回合的原话】",
        input.input,
        "",
        "【本场已经用过的诉求（同一诉求最多两次；出现两次的，这一拍必须给结果）】",
        input.previousWants.length === 0
          ? "（这是第一拍，还没有用过诉求）"
          : input.previousWants
              .map((want, index) => `${index + 1}. ${want}`)
              .join("\n"),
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
  "5. 你要做的事必须在玩家动作的方向上发生：他要走，你就跟着走，或在走动中说；不许把人按住不让走。",
  "6. 不许安排地点、时间或下一次见面，不许替玩家决定去哪、什么时候走；也不许自己先挪步去别处等玩家跟上来。",
  "7. 玩家控制的是主角，玩家原话里的「我」就是他；不要替他行动，也不要让他按你的意思做事。",
  "8. 这一拍必须兑现导演给你的 outcome：give → gives 必须写清交出了什么，不能空；refuse → refuses 必须写清拒了什么、之后改谈什么；shift → action 里必须能看出换成了什么新事。gives / refuses 与 outcome 不一致算无效输出。",
  "9. 你只拿自己这一条 task，看不到别人的诉求，也不替别人完成：gives / refuses 必须是你自己拿到或让出的东西，不是替别人传话、见证或递水。",
  "action 写别人看得见的动作；line 写你说出口的话；silent 写没说出口的潜台词；gives 和 refuses 只写这一拍实际让出或拒绝的东西。",
].join("\n");

export interface CharacterInput {
  character: Character;
  protagonistName: string;
  member: LedgerCast | undefined;
  recent: string[][];
  input: string;
  task: { want: string; how: string; outcome: string; result: string };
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
        "【玩家控制的人物】",
        `${input.protagonistName}。玩家原话里的「我」就是他；不要替他行动，也不要让他按你的意思做事。`,
        "",
        "【导演给你的这一拍】",
        `想要的结果：${value(input.task.want)}`,
        `准备用的手段：${value(input.task.how)}`,
        `这一拍必须落到：${
          input.task.outcome === "give"
            ? "give——交出一件具体的东西"
            : input.task.outcome === "refuse"
              ? "refuse——明确拒绝，并说清之后改谈什么"
              : input.task.outcome === "shift"
                ? "shift——把话题或注意力移到一件新事情上"
                : "（导演没写 outcome，按你想要的结果落一个具体结果）"
        }`,
        `具体结果：${value(input.task.result)}`,
      ].join("\n"),
    },
  ];
}

export const WRITER_SYSTEM_PROMPT = [
  "你是「执笔」，只负责把导演的节拍和角色的回应写成正文，并独占账本写入。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出沿用现有回合格式：",
  '{"scene":{"paragraphs":["…"]},"update":{"place":"…","time":"…","cast":[{"id":"从设定里照抄的 id","at":"…","doing":"…","wantsNow":"…","knows":["此刻仍然成立的信息"],"owes":["此刻仍然被欠或欠着的"],"condition":"…"}],"facts_add":["…"],"rules_used_add":[{"rule":"…","cost":"…"}],"open_add":["…"],"open_done":["…"]},"hint":"…","ending":null}',
  "正文：第三人称，3–5 段，每段 1–400 字，中文。",
  "正文里每个人的代词都以【代词表（只读）】为准，全篇一致；主角用名字或表里的代词。不要凭感觉默认「他」。场上男女都有时用「你们」或直接写名字，不许按自己这一方的性别写成「她们」「他们」。",
  "主角的动作只用玩家原话里的；不要给主角添加玩家没写的动作或台词，也不要让别人先动、把主角晾在后面。玩家没写的动作一律不写，包括跟上、转身、伸手、换手拿东西这些收尾动作。",
  "玩家写下的动作要先被写出来（他已经在走、已经出门），再写别人怎么反应；不许颠倒成「被拦住所以没走成」。",
  "不复述玩家原话，不写「你刚才说」「这两个字」「重复了一遍」这类元话语，也不写「他该怎么办」这类反问收尾。",
  "同一个诉求（同一件要对方承认或说清的事）一场戏里最多出现两次，第三次必须直接给结果：给、拒、或改成明确条件。",
  "这一拍可能有一个或两个任务（【导演这一拍】里的 tasks）。每个任务的主人都必须在正文里看得出他自己想干什么，不许把第二个主人写成旁白、看客或传声筒。",
  "任务的结果要落在正文里：give 要让读者指出那个人交出了什么，refuse 要让读者指出他拒了什么、之后改谈什么，shift 要让读者指出他换到了什么新事。只写态度、气氛或对峙，不算落到了结果。",
  "如果两个人的诉求冲突，正文必须写出冲突的结果：谁让了、谁拿到了、谁没拿到；不许两边都只表个态就收场。",
  "把每个角色的 action、line 缝进正文；台词尽量保留角色原话，只做必要的衔接润色。silent 只当潜台词，不要直接写成心理旁白。",
  "如果角色给出了 gives 或 refuses，要在正文里让玩家看见这个让出或拒绝；没有给出的东西不要替角色给。",
  "账本只有你写：",
  "- update 必须带非空的 place 与 time。第一回合按设定里的第一个场景与最近原文推断出一个具体地点和时间；之后沿用上一回合的值，只有玩家明确移动或按了快进才改。玩家明确移动时，place 必须写成移动后的具体位置，不能继续用旧地点。",
  "- facts_add 每回合最多 2 条，只写以后不得推翻的新事实。",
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
  bible: WorldBible;
  protagonistId: string;
  playerMoved: boolean;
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
        "【代词表（只读）】",
        describePronounTable(input.bible, input.protagonistId),
        "",
        "【第一个场景（只用于推断地点与时间）】",
        value(input.bible.firstScene),
        "",
        "【账本】",
        describeLedgerLite(
          input.ledger,
          new Map(input.characters.map((item) => [item.id, item.name])),
        ),
        "",
        "【账本现有地点与时间（玩家没移动就原样写回）】",
        `place：${value(input.ledger.place)}`,
        `time：${value(input.ledger.time)}`,
        ...(input.playerMoved
          ? [
              "",
              "【玩家这一回合移动了】",
              `place 必须写成移动后的新位置，不能还是「${value(
                input.ledger.place,
              )}」；在旧地点后面接上具体位置，或直接写下一个地点。`,
            ]
          : []),
        "",
        "【最近 3 场原文】",
        recentText(input.recent),
        "",
        "【玩家这一回合的原话】",
        input.input,
        "",
        "【玩家控制的人物】",
        `${
          input.bible.characters.find(
            (character) => character.id === input.protagonistId,
          )?.name ?? "主角"
        }——玩家原话里的「我」就是他。正文第 1 段必须先写他已经做完这个动作，再写别人怎么反应；不许让别人先动把他晾在后面，也不许加玩家没写的台词。`,
        "",
        "【本场已有段落】",
        input.currentParagraphs.length === 0
          ? "（空）"
          : input.currentParagraphs.join("\n"),
      ].join("\n"),
    },
  ];
}
