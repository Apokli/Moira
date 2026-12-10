import {
  CHARACTER_FIELD_BY_KEY,
  CHARACTER_FIELD_KEYS,
  type CharacterField,
} from "@/lib/character-fields";
import type { ChatMessage } from "@/lib/llm/prompt";
import type { Gender } from "@/lib/world";

/** 与 /api/polish 相同的字段形状；图片与关系不参与补全。 */
export interface PolishCharacter extends Record<CharacterField, string> {
  name: string;
  gender: Gender;
  identity: string;
  wants: string;
  fears: string;
  knows: string;
  savesEffort: string;
  body: string;
}

/** 提示词里解释各栏的顺序，按交接单：body → identity → wants → fears → knows → savesEffort。 */
const PROMPT_FIELD_ORDER: readonly CharacterField[] = [
  "body",
  "identity",
  "wants",
  "fears",
  "knows",
  "savesEffort",
];

export const POLISH_SYSTEM_PROMPT_LINES: readonly string[] = [
  "你是给互动小说人物补设定的写手。只输出 JSON，不要 Markdown 代码块，不要解释。输出结构：{\"fields\":{\"字段名\":\"内容\"}}，只返回下面要求的字段。",
  "任务是把玩家写得单薄的设定补丰满，不是重写：已写的意思、身份、性别、年龄、职业、关系都不许改，只能往里加具体细节。",
  "各字段该补什么：",
  ...PROMPT_FIELD_ORDER.map((field) => {
    const spec = CHARACTER_FIELD_BY_KEY[field];
    return `- ${field}：${spec.prompt}`;
  }),
  "只写这个人本身，不写别人怎么看他，不写剧情，不写对话。",
  "不要复述原文的句子：把原文的意思揉进去，写成更具体的一整段。",
  "长度：每个字段尽量写满但不要硬凑，靠近上限就当够了。",
  "玩家给了方向时按方向补，但方向只能当骨架，不能推翻已填内容。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
];

export const POLISH_SYSTEM_PROMPT = POLISH_SYSTEM_PROMPT_LINES.join("\n");

function addLine(lines: string[], label: string, value: string): void {
  const text = value.trim();
  if (text !== "") {
    lines.push(`- ${label}：${text}`);
  }
}

/** 用户消息：已填字段中文清单 + 要补的字段 + 方向。 */
export function buildPolishUserMessage(
  character: PolishCharacter,
  fields: readonly CharacterField[],
  direction?: string,
): string {
  const lines: string[] = [];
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

  const requested = fields.map((field) => CHARACTER_FIELD_BY_KEY[field].label);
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
  fields: readonly CharacterField[],
  direction?: string,
): ChatMessage[] {
  return [
    { role: "system", content: POLISH_SYSTEM_PROMPT },
    {
      role: "user",
      content: buildPolishUserMessage(character, fields, direction),
    },
  ];
}
