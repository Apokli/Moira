import { WORLD_LIMITS } from "@/lib/world";

/**
 * 人物卡的六栏（名字、性别之外）。字段名、中文标签、上限、编辑提示与
 * AI 补全提示都只在这里写一次；人物库、创建向导、/api/polish 和提示词
 * 都从这里读。栏目改名时只改这一处（上限仍以 lib/world.ts 为准）。
 */
export type CharacterField =
  | "personality"
  | "looks"
  | "abilities"
  | "likes"
  | "weaknesses"
  | "secrets";

export interface CharacterFieldSpec {
  field: CharacterField;
  label: string;
  limit: number;
  placeholder: string;
  hint: string;
  /** 提示词里解释「这一栏该补什么」。 */
  prompt: string;
}

/** 展示顺序：性格 → 外貌 → 能力 → 喜好 → 弱点 → 秘密。 */
export const CHARACTER_FIELDS: readonly CharacterFieldSpec[] = [
  {
    field: "personality",
    label: "性格",
    limit: WORLD_LIMITS.personality,
    placeholder: "这个人是谁、什么脾气、说话做事什么习惯",
    hint: "例：北航自动化大一新生，话少，怕生，一紧张就盯着人家的手看。",
    prompt:
      "这个人是谁、什么脾气、说话做事什么习惯；把身份、年纪和处境也揉进来。",
  },
  {
    field: "looks",
    label: "外貌",
    limit: WORLD_LIMITS.looks,
    placeholder: "身高体态、骨架、肤色、发型、穿衣、一眼能记住的特征",
    hint: "只说会反复用到的，不写心理和剧情。",
    prompt:
      "身高体态、骨架、肤色、发型、脸、穿衣习惯、一眼能看见的特征；不写心理和剧情。",
  },
  {
    field: "abilities",
    label: "能力",
    limit: WORLD_LIMITS.abilities,
    placeholder: "会什么、擅长什么、惯用什么办法办事",
    hint: "",
    prompt: "会什么、擅长什么、惯用什么办法办事，落到具体做法和动作。",
  },
  {
    field: "likes",
    label: "喜好",
    limit: WORLD_LIMITS.likes,
    placeholder: "喜欢什么、想得到什么",
    hint: "",
    prompt: "喜欢什么、想得到什么；写具体的对象和动作，不写抽象的「想要爱」。",
  },
  {
    field: "weaknesses",
    label: "弱点",
    limit: WORLD_LIMITS.weaknesses,
    placeholder: "怕什么、哪里容易被击中",
    hint: "",
    prompt: "怕什么、哪里容易被击中；写具体会失去或发生的事。",
  },
  {
    field: "secrets",
    label: "秘密",
    limit: WORLD_LIMITS.secrets,
    placeholder: "别人不知道、能拿来交换或威胁的事",
    hint: "只有他自己知道、能当筹码或把柄的事。",
    prompt: "别人不知道、能被用来交换或威胁的事；要具体到能当筹码。",
  },
] as const;

export const CHARACTER_FIELD_KEYS: readonly CharacterField[] = CHARACTER_FIELDS.map(
  (item) => item.field,
);

/** 懒人路径的一句话设定，只存在人物库里，不进 bible / 会话。 */
export const CHARACTER_BRIEF_MAX_LENGTH = 300;

/** 按一句话生成时可以补的栏位：八栏里再加上名字和性别。 */
export const CHARACTER_GENERATE_KEYS = [
  "name",
  "gender",
  ...CHARACTER_FIELD_KEYS,
] as const;

export type CharacterGenerateField = (typeof CHARACTER_GENERATE_KEYS)[number];

export const CHARACTER_FIELD_BY_KEY: Record<CharacterField, CharacterFieldSpec> =
  Object.fromEntries(
    CHARACTER_FIELDS.map((item) => [item.field, item]),
  ) as Record<CharacterField, CharacterFieldSpec>;

export const CHARACTER_FIELD_LABELS: Record<CharacterField, string> =
  Object.fromEntries(
    CHARACTER_FIELDS.map((item) => [item.field, item.label]),
  ) as Record<CharacterField, string>;

export const CHARACTER_FIELD_LIMITS: Record<CharacterField, number> =
  Object.fromEntries(
    CHARACTER_FIELDS.map((item) => [item.field, item.limit]),
  ) as Record<CharacterField, number>;

export function isCharacterField(value: unknown): value is CharacterField {
  return (
    typeof value === "string" &&
    (CHARACTER_FIELD_KEYS as readonly string[]).includes(value)
  );
}
