import { WORLD_LIMITS } from "@/lib/world";

/**
 * 人物卡的六栏（名字、性别之外）。字段名、中文标签、上限、编辑提示与
 * AI 补全提示都只在这里写一次；人物库、/api/polish 和提示词都从这里读。
 * 栏目改名时只改这一处（上限仍以 lib/world.ts 的 WORLD_LIMITS 为准）。
 */
export type CharacterField =
  | "identity"
  | "wants"
  | "fears"
  | "knows"
  | "savesEffort"
  | "body";

export interface CharacterFieldSpec {
  field: CharacterField;
  label: string;
  limit: number;
  placeholder: string;
  hint: string;
  /** 提示词里解释「这一栏该补什么」。 */
  prompt: string;
}

/** 编辑面板的展示顺序：身份 → 想要 → 害怕 → 知道 → 省力 → 外形。 */
export const CHARACTER_FIELDS: readonly CharacterFieldSpec[] = [
  {
    field: "identity",
    label: "身份",
    limit: WORLD_LIMITS.identity,
    placeholder: "谁、多大、干什么",
    hint: "例：北航自动化大一新生，话少，怕生，一紧张就盯着人家的手看。",
    prompt: "职业/身份的具体化——做什么工作、什么年纪、处在什么处境。",
  },
  {
    field: "wants",
    label: "想要",
    limit: WORLD_LIMITS.wants,
    placeholder: "想要什么",
    hint: "",
    prompt: "想要的具体对象和具体动作，不是抽象的「想要爱」。",
  },
  {
    field: "fears",
    label: "害怕",
    limit: WORLD_LIMITS.fears,
    placeholder: "害怕什么",
    hint: "",
    prompt: "具体会失去什么、发生什么，不是抽象的「害怕失去」。",
  },
  {
    field: "knows",
    label: "知道",
    limit: WORLD_LIMITS.knows,
    placeholder: "知道什么",
    hint: "",
    prompt: "这个人知道的具体信息（能用作筹码或秘密的事实）。",
  },
  {
    field: "savesEffort",
    label: "省力",
    limit: WORLD_LIMITS.savesEffort,
    placeholder: "怎么省力",
    hint: "",
    prompt: "这个人惯用的省力办法，落到具体做法和习惯动作。",
  },
  {
    field: "body",
    label: "外形",
    limit: WORLD_LIMITS.body,
    placeholder: "身高体态、骨架、肤色、发型、穿衣、一眼能记住的特征",
    hint: "只说会反复用到的，不写心理和剧情。",
    prompt:
      "身材、骨架、肌肉或瘦削、肤色、发型、脸、穿着习惯、一眼能看见的特征；不写心理和剧情。",
  },
] as const;

export const CHARACTER_FIELD_KEYS: readonly CharacterField[] = CHARACTER_FIELDS.map(
  (item) => item.field,
);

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
