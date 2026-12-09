import type { Ledger } from "@/lib/session";
import {
  HARSHNESS_LABELS,
  RELATIONSHIP_KIND_LABELS,
  TONE_LABELS,
  type WorldBible,
} from "@/lib/world";

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

const EMPTY_FIELD = "（留空，由你决定）";

function textLine(label: string, value: string): string {
  return `${label}：${value.trim() === "" ? EMPTY_FIELD : value}`;
}

function textValue(value: string): string {
  return value.trim() === "" ? EMPTY_FIELD : value;
}

function choiceLine<T extends string>(
  label: string,
  value: T | "",
  labels: Record<T, string>,
): string {
  return `${label}：${value === "" ? EMPTY_FIELD : labels[value]}`;
}

function listLines(label: string, items: string[]): string[] {
  if (items.length === 0) {
    return [`${label}：${EMPTY_FIELD}`];
  }
  return [`${label}：`, ...items.map((item) => `- ${item}`)];
}

const SYSTEM_PROMPT = [
  "你是给互动小说写第一幕的写手。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出必须严格符合这个结构：",
  '{"id":"gen-1","title":"标题","language":"zh","start":"scene-1","scenes":{"scene-1":{"id":"scene-1","text":["第一段","第二段"],"choices":[{"id":"scene-1-a","label":"选项文字","next":"scene-2"}]}}}',
  "text 是段落数组；choices 为空数组表示故事到此结束。",
  "固定写 3 个场景，键依次是 scene-1、scene-2、scene-3；第三场是结束场景（choices 为空数组）。",
  '每个场景对象里的 id 必须与它所在的键一字不差（键是 scene-2，id 就是 "scene-2"）。',
  '不要给场景 id 加 gen- 前缀；顶层故事 id 用 "gen-1"。',
  "选项 id 必须全篇唯一，格式为「场景键-字母」：scene-1-a、scene-1-b、scene-2-a……",
  'start 必须是 "scene-1"；next 只能是 scene-1/scene-2/scene-3 之一。',
  "每场 2–4 段，每段 40–120 字；每个非结束场景正好 2 个选项。",
  "玩家写了的内容必须照办，不要推翻或改写。",
  "玩家留空的字段由你决定：只能填补空缺，不能推翻玩家已写的内容，而且决定之后整篇保持一致。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
  "输出前自检：每个场景的 id 与它的键一致；所有选项 id 不重复；所有 next 都指向存在的场景键。",
].join("\n");

/** 把 bible 序列化成中文清单，而不是直接丢原始 JSON。 */
export function describeBible(bible: WorldBible): string {
  const lines: string[] = [
    textLine("一句话设定", bible.oneline),
    textLine("第一个场景", bible.firstScene),
    "",
    "世界：",
    textLine("名字", bible.world.name),
    choiceLine("基调", bible.world.tone, TONE_LABELS),
    choiceLine("世界恶劣度", bible.world.harshness, HARSHNESS_LABELS),
    ...listLines(
      "规则",
      bible.world.rules.items.filter((rule) => rule.trim() !== ""),
    ),
    "",
    "人物：",
  ];

  bible.characters.forEach((character, index) => {
    lines.push(`${index + 1}. 名字：${character.name}`);
    lines.push(`   ${textLine("谁、多大、干什么", character.identity)}`);
    lines.push(`   ${textLine("想要什么", character.wants)}`);
    lines.push(`   ${textLine("害怕什么", character.fears)}`);
    lines.push(`   ${textLine("知道什么", character.knows)}`);
    lines.push(`   ${textLine("怎么省力", character.savesEffort)}`);
    lines.push(`   ${textLine("外形或身体的一句话", character.body)}`);
  });

  lines.push("", "关系：");
  if (bible.relationships.items.length === 0) {
    lines.push(EMPTY_FIELD);
  } else {
    for (const relationship of bible.relationships.items) {
      const from =
        bible.characters.find((character) => character.id === relationship.fromId)
          ?.name ?? relationship.fromId;
      const to =
        bible.characters.find((character) => character.id === relationship.toId)
          ?.name ?? relationship.toId;
      lines.push(
        `- ${from} — ${RELATIONSHIP_KIND_LABELS[relationship.kind]} — ${to}`,
      );
      lines.push(`  一句张力：${textValue(relationship.tension)}`);
      lines.push(`  谁欠谁：${textValue(relationship.debt)}`);
    }
  }

  return lines.join("\n");
}

/** 生成第一幕的请求消息；设定清单由 describeBible 共用。 */
export function buildMessages(bible: WorldBible): ChatMessage[] {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: ["请根据下面这份设定写第一幕。", "", describeBible(bible)].join(
        "\n",
      ),
    },
  ];
}

const OPEN_SYSTEM_PROMPT = [
  "你是给互动小说写开场的写手。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出必须严格符合这个结构：",
  '{"paragraphs":["第一段","第二段"],"ledger":{"place":"此刻在哪","time":"此刻什么时候","cast":[{"id":"c1","at":"在哪","doing":"在做什么","wantsNow":"此刻想要什么","knows":["知道的事"],"owes":["欠或被欠"],"condition":"伤、醉、被通缉这类当下状态"}],"facts":["已经发生、不可撤销的事"],"open":["还悬着的线头"]}}',
  "paragraphs 写 2–4 段，每段 1–400 字，中文；不要生成选项列表，不要问玩家「你要选 A 还是 B」。",
  "ledger 是开场账本：place、time 写清楚；cast 只写设定里已有的人物，id 必须与设定里的人物 id 一字不差；每个在场人物写 at/doing/wantsNow/condition，knows/owes 没有就写空数组。",
  "facts 写 0–3 条；open 写 0–3 条；没有就给空数组。",
  "玩家留空的设定由你决定：只能填补空缺，不能推翻玩家已写的内容，而且决定之后整篇保持一致。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
].join("\n");

const TURN_SYSTEM_PROMPT = [
  "你是接着写互动小说的写手。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出必须严格符合这个结构：",
  '{"scene":{"paragraphs":["第一段","第二段"]},"update":{"place":"…","time":"…","cast":[{"id":"c1","at":"…","doing":"…","wantsNow":"…","knows_add":["…"],"owes_add":["…"],"condition":"…"}],"facts_add":["…"],"rules_used_add":[{"rule":"…","cost":"…"}],"open_add":["…"],"open_done":["…"]},"ending":{"reason":"…"}}',
  "scene.paragraphs 写 2–4 段，每段 1–400 字，中文。",
  "不要生成选项列表，不要问玩家「你要选 A 还是 B」；每一回合结束在玩家还能继续行动的地方。",
  "玩家这一回合写下的内容是命令，必须照它推进；玩家没写的事你不能替他做重大决定（不替他杀人、不替他表白、不替他离开），只写他的动作带来的直接后果，以及别人和环境的反应。玩家写「我掏出枪」，就写枪出现的后果，不替他决定是否开枪。",
  "人物只能用设定里已有的 id，不能凭空把新角色写进 cast；路人可以出现，但不进账本。",
  "不能改设定：世界与人物里已经写下的内容不得推翻；留空的设定由第一幕确定，之后保持一致。",
  "违反世界规则要有代价，并把用到的规则与代价记进 rules_used_add。",
  "facts / knows / owes / rules 只追加，不能改写历史；open_done 只用来标记旧的线头已经收束。",
  "只有剧情自然走到结局时才给 ending；否则不要给 ending，或给 null。",
  "update 里没有变化的字段可以省略；数组字段没有内容时给空数组。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
].join("\n");

/** 把账本写成中文清单，供开场与回合提示词共用。 */
export function describeLedger(ledger: Ledger): string {
  const lines: string[] = [
    textLine("地点", ledger.place),
    textLine("时间", ledger.time),
    "",
    "在场人物：",
  ];

  if (ledger.cast.length === 0) {
    lines.push(EMPTY_FIELD);
  } else {
    for (const member of ledger.cast) {
      lines.push(`- ${member.id}`);
      lines.push(`  ${textLine("在哪", member.at)}`);
      lines.push(`  ${textLine("在做什么", member.doing)}`);
      lines.push(`  ${textLine("此刻想要什么", member.wantsNow)}`);
      lines.push(
        `  知道：${
          member.knows.length === 0 ? EMPTY_FIELD : member.knows.join("；")
        }`,
      );
      lines.push(
        `  欠或被欠：${
          member.owes.length === 0 ? EMPTY_FIELD : member.owes.join("；")
        }`,
      );
      lines.push(`  ${textLine("当下状态", member.condition)}`);
    }
  }

  lines.push("", ...listLines("不可撤销的事实", ledger.facts));
  lines.push("", "用过的世界规则：");
  if (ledger.rules.length === 0) {
    lines.push(EMPTY_FIELD);
  } else {
    for (const entry of ledger.rules) {
      lines.push(
        `- ${entry.rule}（代价：${textValue(entry.cost)}；第 ${entry.turn} 回合）`,
      );
    }
  }

  lines.push("", ...listLines("还悬着的线头", ledger.open));
  return lines.join("\n");
}

/** 开场请求：设定 + 开场账本要求。 */
export function buildOpenMessages(bible: WorldBible): ChatMessage[] {
  return [
    { role: "system", content: OPEN_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        "请根据下面这份设定写开场，并给出开场账本。",
        "",
        describeBible(bible),
      ].join("\n"),
    },
  ];
}

export interface TurnPromptInput {
  bible: WorldBible;
  ledger: Ledger;
  recent: string[][];
  input: string;
}

/** 回合请求：设定 + 账本 + 最近原文 + 玩家这一回合写的内容。 */
export function buildTurnMessages(input: TurnPromptInput): ChatMessage[] {
  const recentText =
    input.recent.length === 0
      ? EMPTY_FIELD
      : input.recent
          .map(
            (scene, index) =>
              `【最近第 ${index + 1} 场】（越靠后越近）\n${scene.join("\n")}`,
          )
          .join("\n\n");

  return [
    { role: "system", content: TURN_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        "请根据设定、账本与最近原文，接续玩家这一回合的行动写下一场。",
        "",
        "【设定】",
        describeBible(input.bible),
        "",
        "【账本】",
        describeLedger(input.ledger),
        "",
        "【最近原文】",
        recentText,
        "",
        "【玩家这一回合写的】",
        input.input,
      ].join("\n"),
    },
  ];
}
