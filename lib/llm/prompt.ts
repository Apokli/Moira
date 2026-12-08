import {
  HARSHNESS_LABELS,
  RELATIONSHIP_KIND_LABELS,
  TONE_LABELS,
  type FieldStatus,
  type OptionalChoice,
  type OptionalList,
  type OptionalText,
  type WorldBible,
} from "@/lib/world";

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

const STATUS_TEXT: Record<FieldStatus, string> = {
  set: "已指定",
  delegate: "交给你",
  unset: "未定",
};

function textLine(label: string, field: OptionalText): string {
  if (field.status === "set") {
    return `${label}：${field.value}（已指定）`;
  }
  return `${label}：（${STATUS_TEXT[field.status]}）`;
}

function textValue(field: OptionalText): string {
  if (field.status === "set") {
    return `${field.value}（已指定）`;
  }
  return `（${STATUS_TEXT[field.status]}）`;
}

function choiceLine<T extends string>(
  label: string,
  field: OptionalChoice<T>,
  labels: Record<T, string>,
): string {
  if (field.status === "set") {
    return `${label}：${labels[field.value as T]}（已指定）`;
  }
  return `${label}：（${STATUS_TEXT[field.status]}）`;
}

function listLines(label: string, field: OptionalList<string>): string[] {
  if (field.status !== "set" || field.items.length === 0) {
    return [`${label}：（${STATUS_TEXT[field.status]}）`];
  }
  return [
    `${label}（已指定）：`,
    ...field.items.map((item) => `- ${item}`),
  ];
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
  "字段状态必须遵守：标「已指定」的内容必须照办；标「交给你」表示用户授权你自行补写，但必须与其它设定一致；标「未定」表示用户没有授权，不要替用户决定，用模糊的方式绕开。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
  "输出前自检：每个场景的 id 与它的键一致；所有选项 id 不重复；所有 next 都指向存在的场景键。",
].join("\n");

/** 把 bible 序列化成中文清单，而不是直接丢原始 JSON。 */
export function describeBible(bible: WorldBible): string {
  const lines: string[] = [
    `一句话设定：${bible.oneline}（已指定）`,
    `第一个场景：${bible.firstScene}（已指定）`,
    "",
    "世界：",
    textLine("名字", bible.world.name),
    choiceLine("基调", bible.world.tone, TONE_LABELS),
    choiceLine("世界恶劣度", bible.world.harshness, HARSHNESS_LABELS),
    ...listLines("规则", bible.world.rules),
    "",
    "人物：",
  ];

  bible.characters.forEach((character, index) => {
    lines.push(`${index + 1}. 名字：${character.name}（已指定）`);
    lines.push(`   ${textLine("谁、多大、干什么", character.identity)}`);
    lines.push(`   ${textLine("想要什么", character.wants)}`);
    lines.push(`   ${textLine("害怕什么", character.fears)}`);
    lines.push(`   ${textLine("知道什么", character.knows)}`);
    lines.push(`   ${textLine("怎么省力", character.savesEffort)}`);
    lines.push(`   ${textLine("外形或身体的一句话", character.body)}`);
  });

  lines.push("", "关系：");
  if (bible.relationships.status !== "set" || bible.relationships.items.length === 0) {
    lines.push(`（${STATUS_TEXT[bible.relationships.status]}）`);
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
