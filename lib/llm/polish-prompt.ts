import {
  CHARACTER_FIELD_BY_KEY,
  CHARACTER_FIELD_KEYS,
  CHARACTER_FIELDS,
  type CharacterField,
  type CharacterGenerateField,
} from "@/lib/character-fields";
import type { ChatMessage } from "@/lib/llm/prompt";
import { WORLD_LIMITS, type Gender } from "@/lib/world";

/** 补全时能落在的栏位：普通模式只有六栏，generate 模式多名字和性别。 */
export type PolishField = CharacterGenerateField;

const GENERATE_FIELD_LABELS: Record<"name" | "gender", string> = {
  name: "名字",
  gender: "性别",
};

/** 与 /api/polish 相同的字段形状；图片与关系不参与补全。 */
export interface PolishCharacter extends Record<CharacterField, string> {
  name: string;
  gender: Gender;
  personality: string;
  looks: string;
  abilities: string;
  likes: string;
  weaknesses: string;
  secrets: string;
}

/** 提示词里解释各栏的顺序，与编辑器一致。 */
const PROMPT_FIELD_ORDER: readonly CharacterField[] = [
  "personality",
  "looks",
  "abilities",
  "likes",
  "weaknesses",
  "secrets",
];

/** 从 CHARACTER_FIELDS 生成的每栏上限，避免提示词里手写数字。 */
const FIELD_LIMITS = CHARACTER_FIELDS.map(
  (spec) => `${spec.label} ≤${spec.limit} 字`,
).join("、");

const STOP_AT_SENTENCE_LINE =
  "写到上限前就用句号把这一句收住，不要写到一半断掉；宁可少写一句，不要留下半句。";

export const POLISH_SYSTEM_PROMPT_LINES: readonly string[] = [
  "你是给互动小说人物补设定的写手。只输出 JSON，不要 Markdown 代码块，不要解释。输出结构：{\"fields\":{\"字段名\":\"内容\"}}，只返回下面要求的字段。",
  `字段名只能用英文键：${CHARACTER_FIELD_KEYS.join("、")}；不许用「${CHARACTER_FIELDS.map((spec) => spec.label).join("」「")}」这类中文键；不要输出 fields 以外的任何键，也不要加 _note 之类的解释键。`,
  "任务是把玩家写得单薄的设定补丰满，不是重写：已写的意思、身份、性别、年龄、职业、关系都不许改，只能往里加具体细节。",
  "各字段该补什么：",
  ...PROMPT_FIELD_ORDER.map((field) => {
    const spec = CHARACTER_FIELD_BY_KEY[field];
    return `- ${field}：${spec.prompt}`;
  }),
  "只写这个人本身，不写别人怎么看他，不写剧情，不写对话。",
  "不要复述原文的句子：把原文的意思揉进去，写成更具体的一整段。",
  `各栏字数上限：${FIELD_LIMITS}。`,
  STOP_AT_SENTENCE_LINE,
  "玩家给了方向时按方向补，但方向只能当骨架，不能推翻已填内容。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
];

export const POLISH_SYSTEM_PROMPT = POLISH_SYSTEM_PROMPT_LINES.join("\n");

/** 懒人路径：从一句笼统描述扩成完整人物。 */
export const POLISH_GENERATE_SYSTEM_PROMPT_LINES: readonly string[] = [
  '你拿到的是玩家写的一句笼统描述，要把它扩成一个完整的人物。只输出 JSON：{"fields":{"字段名":"内容"}}，只返回要求的字段。不要 Markdown 代码块，不要解释。',
  "字段名只能用英文键：name、gender、personality、looks、abilities、likes、weaknesses、secrets；不许用「名字」「性格」这类中文键。",
  "名字、年龄、性别、职业、外貌、能力、喜好、弱点、秘密要彼此吻合，能互相解释：个子高的人能力/外貌里要有对应的东西；凶的人弱点和秘密要能看出他/她怕什么、瞒着什么。",
  "不复述玩家那句话；不要写剧情、不要写对话、不要写别人怎么看这个人。",
  `各栏字数：名字 ≤${WORLD_LIMITS.characterName} 字、${FIELD_LIMITS}。`,
  STOP_AT_SENTENCE_LINE,
  "性别只能输出 female 或 male；按描述里的性别线索判断，描述里完全没线索时按名字/称呼的常见用法判断，判不出来返回 female。",
  "名字是这个人物的名字，2–20 字，中文姓名优先；描述里已经给了名字就照用。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
];

export const POLISH_GENERATE_SYSTEM_PROMPT =
  POLISH_GENERATE_SYSTEM_PROMPT_LINES.join("\n");

function addLine(lines: string[], label: string, value: string): void {
  const text = value.trim();
  if (text !== "") {
    lines.push(`- ${label}：${text}`);
  }
}

/** 中文字段名：解析容错和用户消息共用同一份映射。 */
export function polishFieldLabel(field: PolishField): string {
  return field === "name" || field === "gender"
    ? GENERATE_FIELD_LABELS[field]
    : CHARACTER_FIELD_BY_KEY[field].label;
}

/** 用户消息：已填字段中文清单 + 要补的字段 + 方向或一句话设定。 */
export function buildPolishUserMessage(
  character: PolishCharacter,
  fields: readonly PolishField[],
  direction?: string,
  brief?: string,
): string {
  const lines: string[] = [];
  const trimmedBrief = brief?.trim() ?? "";
  if (trimmedBrief !== "") {
    lines.push("一句话设定：", trimmedBrief, "");
  }

  addLine(lines, "名字", character.name);
  if (character.gender === "female") {
    addLine(lines, "性别", "女");
  } else if (character.gender === "male") {
    addLine(lines, "性别", "男");
  }
  for (const field of CHARACTER_FIELD_KEYS) {
    addLine(lines, CHARACTER_FIELD_BY_KEY[field].label, character[field]);
  }
  if (lines.length === 0) {
    lines.push("- （还没填）");
  }

  const requested = fields.map(polishFieldLabel);

  if (trimmedBrief !== "") {
    const requestedWithKeys = fields
      .map((field) => `${field}（${polishFieldLabel(field)}）`)
      .join("、");
    return [
      ...lines,
      "",
      `要补的字段：${requestedWithKeys}`,
      "按这句话补全；玩家已经写好的内容一个字都别改。",
    ].join("\n");
  }

  const trimmedDirection = direction?.trim() ?? "";
  const directionLine =
    trimmedDirection === ""
      ? "方向：玩家没有给方向"
      : `方向：${trimmedDirection}`;

  return [
    "人物设定：",
    ...lines,
    "",
    `要补的字段：${requested.join("、")}`,
    directionLine,
  ].join("\n");
}

export function buildPolishMessages(
  character: PolishCharacter,
  fields: readonly PolishField[],
  direction?: string,
  brief?: string,
): ChatMessage[] {
  const trimmedBrief = brief?.trim() ?? "";
  return [
    {
      role: "system",
      content:
        trimmedBrief === ""
          ? POLISH_SYSTEM_PROMPT
          : POLISH_GENERATE_SYSTEM_PROMPT,
    },
    {
      role: "user",
      content: buildPolishUserMessage(
        character,
        fields,
        direction,
        trimmedBrief === "" ? undefined : trimmedBrief,
      ),
    },
  ];
}
