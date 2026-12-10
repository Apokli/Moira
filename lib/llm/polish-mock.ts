import {
  CHARACTER_FIELD_LIMITS,
  type CharacterField,
} from "@/lib/character-fields";
import type {
  PolishCharacter,
  PolishField,
} from "@/lib/llm/polish-prompt";

const MOCK_SUFFIX: Record<CharacterField, string> = {
  personality: "白天在旧城替人跑腿，晚上守着一间没人来的铺子，话少，先看人的手。",
  looks: "身量匀称，穿得朴素，手上带着常年做事留下的痕迹。",
  abilities: "遇到麻烦先找最省力的那条路，习惯用旧关系换一次方便。",
  likes: "想拿回一件早就该属于自己的东西，而且不想再等。",
  weaknesses: "最怕别人当众提起那件旧事，一被说破就会先退半步。",
  secrets: "知道一桩别人以为没人看见的旧账，一直没拿出来用。",
};

/**
 * 离线示范：把玩家写过的内容接在模板句前面。
 * 保证非空、且不超过字段上限。
 */
export function buildMockPolish(
  character: PolishCharacter,
  fields: readonly PolishField[],
  brief?: string,
): Partial<Record<PolishField, string>> {
  const result: Partial<Record<PolishField, string>> = {};
  const hintedMale = (brief ?? "").includes("男");
  for (const field of fields) {
    if (field === "name") {
      result.name = character.name.trim() || "林见夏";
      continue;
    }
    if (field === "gender") {
      result.gender = character.gender || (hintedMale ? "male" : "female");
      continue;
    }
    const value = character[field].trim().replace(/[。！？!?；;，,、\s]+$/, "");
    const suffix = MOCK_SUFFIX[field];
    const limit = CHARACTER_FIELD_LIMITS[field];
    result[field] =
      value === ""
        ? suffix.slice(0, limit)
        : `${value}，${suffix}`.slice(0, limit);
  }
  return result;
}
