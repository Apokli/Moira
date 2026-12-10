import { CHARACTER_FIELD_LIMITS } from "@/lib/character-fields";
import { fetchCompatPolish } from "@/lib/llm/compat";
import { attemptsOf, LlmError } from "@/lib/llm/errors";
import { buildMockPolish } from "@/lib/llm/polish-mock";
import {
  polishFieldLabel,
  type PolishCharacter,
  type PolishField,
} from "@/lib/llm/polish-prompt";
import { resolveProvider, type ProviderName } from "@/lib/llm/provider";
import { withRetries } from "@/lib/llm/retry";
import { WORLD_LIMITS } from "@/lib/world";

export interface PolishResult {
  fields: Partial<Record<PolishField, string>>;
  provider: ProviderName;
  /** 实际尝试上游的次数；mock 固定为 1。 */
  attempts: number;
}

/** 漏字段 / 空串 / 性别不合法算校验失败；带上已拿到的字段，重试后仍缺就只返回这些。 */
export class PolishFieldsError extends Error {
  readonly missingFields: PolishField[];
  readonly received: Partial<Record<PolishField, string>>;

  constructor(
    missingFields: PolishField[],
    received: Partial<Record<PolishField, string>>,
  ) {
    super(`润色数据校验失败：缺少 ${missingFields.join("、")}。`);
    this.name = "PolishFieldsError";
    this.missingFields = missingFields;
    this.received = received;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 先按英文键读，读不到再按中文标签读；空串也当成没给。多余键一律忽略。 */
function readRawField(
  rawFields: Record<string, unknown> | null,
  field: PolishField,
): unknown {
  if (rawFields === null) {
    return undefined;
  }
  const english = rawFields[field];
  if (typeof english === "string" && english.trim() !== "") {
    return english;
  }
  return rawFields[polishFieldLabel(field)];
}

/**
 * 超长截断：优先收在句末标点；退而求其次收在分句标点并把标点换成句号；
 * 都没有才硬切并补句号。结果不超过 limit，且不会留下半句或逗号结尾。
 */
function truncateAtPunctuation(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  const slice = text.slice(0, limit);

  // 1) 最后一个句末标点；位置太靠前就当没找到。
  let sentenceEnd = -1;
  for (let index = slice.length - 1; index >= 0; index -= 1) {
    if ("。！？…".includes(slice[index])) {
      sentenceEnd = index;
      break;
    }
  }
  if (sentenceEnd >= Math.floor(limit * 0.4)) {
    // 句末标点后面紧跟的收引号一起留下。
    let end = sentenceEnd;
    while (end + 1 < slice.length && "」』”".includes(slice[end + 1])) {
      end += 1;
    }
    return slice.slice(0, end + 1).trim();
  }

  // 2) 退到最后一个分句标点，并把那个标点换成句号。
  let clauseEnd = -1;
  for (let index = slice.length - 1; index >= 0; index -= 1) {
    if ("；，、".includes(slice[index])) {
      clauseEnd = index;
      break;
    }
  }
  if (clauseEnd > 0) {
    return `${slice.slice(0, clauseEnd).trimEnd()}。`;
  }

  // 3) 硬切，留一个字的位置补句号。
  const base = slice.trimEnd().slice(0, Math.max(0, limit - 1));
  return base === "" ? "。" : `${base}。`;
}

function parsePolishFields(
  raw: unknown,
  requested: readonly PolishField[],
): Partial<Record<PolishField, string>> {
  const root = asRecord(raw);
  const rawFields = root ? asRecord(root.fields) : null;
  const received: Partial<Record<PolishField, string>> = {};
  const missing: PolishField[] = [];

  for (const field of requested) {
    const value = readRawField(rawFields, field);
    if (typeof value !== "string" || value.trim() === "") {
      missing.push(field);
      continue;
    }

    if (field === "name") {
      received.name = value
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, WORLD_LIMITS.characterName);
      continue;
    }

    if (field === "gender") {
      const gender = value.trim().toLowerCase();
      if (gender !== "female" && gender !== "male") {
        missing.push(field);
        continue;
      }
      received.gender = gender;
      continue;
    }

    received[field] = truncateAtPunctuation(
      value.trim(),
      CHARACTER_FIELD_LIMITS[field],
    );
  }

  if (missing.length > 0) {
    // 整体不是对象也按「全部字段都没给」处理，交给统一的校验错误。
    if (rawFields === null && root !== null) {
      throw new LlmError("模型返回的补全格式不对", 502, "invalid-json");
    }
    throw new PolishFieldsError(missing, received);
  }

  return received;
}

export async function generatePolish(
  character: PolishCharacter,
  fields: readonly PolishField[],
  direction?: string,
  brief?: string,
): Promise<PolishResult> {
  const provider: ProviderName = resolveProvider();

  if (provider === "mock") {
    return {
      fields: buildMockPolish(character, fields, brief),
      provider,
      attempts: 1,
    };
  }

  try {
    const { value, attempts } = await withRetries(
      async (extraUserMessages) => {
        const raw = await fetchCompatPolish(
          character,
          fields,
          direction,
          extraUserMessages,
          brief,
        );
        return parsePolishFields(raw, fields);
      },
      { maxAttempts: 2 },
    );
    return { fields: value, provider, attempts };
  } catch (error) {
    // 重试后仍有字段缺失：只返回拿到的，不判 502。
    if (error instanceof PolishFieldsError) {
      if (Object.keys(error.received).length > 0) {
        return {
          fields: error.received,
          provider,
          attempts: attemptsOf(error),
        };
      }
    }
    throw error;
  }
}
