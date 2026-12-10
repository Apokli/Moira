import {
  CHARACTER_BRIEF_MAX_LENGTH,
  CHARACTER_FIELD_KEYS,
  CHARACTER_FIELD_LIMITS,
  type CharacterField,
  type CharacterGenerateField,
} from "@/lib/character-fields";
import { WORLD_LIMITS, type Gender } from "@/lib/world";

/** 少于 4 个字就不发请求；和按钮禁用、提示共用同一个阈值。 */
export const BRIEF_MIN_LENGTH = 4;
export const BRIEF_PLACEHOLDER =
  "一句话说清这个人：多大、干什么的、什么样子、什么脾气";
export const BRIEF_TOO_SHORT_HINT = "先写一句话";
export const BRIEF_EMPTY_ERROR = "每一栏都写好了，不用再生成。";
export const BRIEF_ERROR_FALLBACK = "生成失败，请再试一次。";
export const BRIEF_NO_RESULT = "模型没有给出可用的设定，请再试一次。";

/** 人物库编辑器和创建向导里，生成一句话设定时需要的最小人物形状。 */
export type BriefCharacter = Record<CharacterField, string> & {
  name: string;
  gender: Gender;
};

export function isBriefTooShort(brief: string): boolean {
  return brief.trim().length < BRIEF_MIN_LENGTH;
}

/** 只算当前为空的栏位；名字、性别也算在内。 */
export function emptyGenerateFields(
  character: BriefCharacter,
): CharacterGenerateField[] {
  const fields: CharacterGenerateField[] = [];
  if (character.name.trim() === "") {
    fields.push("name");
  }
  if (character.gender === "") {
    fields.push("gender");
  }
  for (const field of CHARACTER_FIELD_KEYS) {
    if (character[field].trim() === "") {
      fields.push(field);
    }
  }
  return fields;
}

/** 只读取生成模式返回的名字 / 性别 / 六栏。 */
export function readGeneratedPatch(
  raw: unknown,
  fields: readonly CharacterGenerateField[],
): Partial<Record<CharacterGenerateField, string>> {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const record = raw as Record<string, unknown>;
  const patch: Partial<Record<CharacterGenerateField, string>> = {};
  for (const field of fields) {
    const value = record[field];
    if (typeof value !== "string") {
      continue;
    }
    if (field === "name") {
      const name = value.trim().slice(0, WORLD_LIMITS.characterName);
      if (name !== "") {
        patch.name = name;
      }
      continue;
    }
    if (field === "gender") {
      if (value === "female" || value === "male") {
        patch.gender = value;
      }
      continue;
    }
    const text = value.trim();
    if (text !== "") {
      patch[field] = text.slice(0, CHARACTER_FIELD_LIMITS[field]);
    }
  }
  return patch;
}

/** 把服务端下发的 error 句子读出来；没有就返回 null。 */
export function readApiError(payload: unknown): string | null {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof (payload as { error?: unknown }).error === "string"
  ) {
    return (payload as { error: string }).error;
  }
  return null;
}

/**
 * 懒人路径：请求 /api/polish 的 generate 模式。
 * 只返回请求过的空栏，调用方只用它填仍是空的栏位。
 */
export async function requestBriefFields(
  character: BriefCharacter,
  brief: string,
  fields: readonly CharacterGenerateField[],
): Promise<Partial<Record<CharacterGenerateField, string>>> {
  const snippet = brief.trim().slice(0, CHARACTER_BRIEF_MAX_LENGTH);
  const response = await fetch("/api/polish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      character: {
        name: character.name,
        gender: character.gender,
        personality: character.personality,
        looks: character.looks,
        abilities: character.abilities,
        likes: character.likes,
        weaknesses: character.weaknesses,
        secrets: character.secrets,
      },
      fields,
      brief: snippet,
    }),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(readApiError(payload) ?? BRIEF_ERROR_FALLBACK);
  }

  const rawFields =
    typeof payload === "object" && payload !== null && "fields" in payload
      ? (payload as { fields: unknown }).fields
      : {};
  const patch = readGeneratedPatch(rawFields, fields);
  if (Object.keys(patch).length === 0) {
    throw new Error(BRIEF_NO_RESULT);
  }
  return patch;
}

/** 写回时只填空栏；已经写好的内容一个字都不动。 */
export function applyBriefPatch<T extends BriefCharacter>(
  character: T,
  patch: Partial<Record<CharacterGenerateField, string>>,
): T {
  const next = { ...character };
  if (patch.name !== undefined && next.name.trim() === "") {
    next.name = patch.name;
  }
  if (patch.gender !== undefined && next.gender === "") {
    next.gender = patch.gender as Gender;
  }
  for (const field of CHARACTER_FIELD_KEYS) {
    const value = patch[field];
    if (value !== undefined && next[field].trim() === "") {
      next[field] = value;
    }
  }
  return next;
}
