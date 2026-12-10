import { CHARACTER_FIELD_LIMITS } from "@/lib/character-fields";
import { fetchCompatPolish } from "@/lib/llm/compat";
import { attemptsOf, LlmError } from "@/lib/llm/errors";
import { buildMockPolish } from "@/lib/llm/polish-mock";
import type {
  PolishCharacter,
  PolishField,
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

/** 超长按最后一个标点截断；后半段一个标点都没有时才硬切。 */
function truncateAtPunctuation(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  const slice = text.slice(0, limit);
  let cut = -1;
  for (let index = slice.length - 1; index >= 0; index -= 1) {
    if (/[。！？；，、,.!?;]/.test(slice[index])) {
      cut = index;
      break;
    }
  }
  if (cut >= Math.floor(limit * 0.5)) {
    return slice.slice(0, cut + 1).trim();
  }
  return slice.trim();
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
    const value = rawFields?.[field];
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
