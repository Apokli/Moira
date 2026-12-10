import { CHARACTER_FIELD_BY_KEY } from "@/lib/character-fields";
import { LlmError } from "@/lib/llm/errors";

/** 两个生成入口共用：坏 JSON / 空正文 / 校验失败都重试，但总共只试三次。 */
export const MAX_ATTEMPTS = 3;
const VALIDATION_RETRY_PREFIX = "上一次的输出不符合结构，请按同样的设定重写：";
const INVALID_JSON_RETRY =
  "上一次的输出不是合法的 JSON（可能是括号或引号不匹配），请重新输出一个完整的 JSON 对象，不要加代码块。";
const EMPTY_BODY_RETRY = "上一次的回复没有正文，请直接输出 JSON 对象。";
const HINT_RETRY =
  "上一次的输出缺少 hint。重写同一场，并按要求补上这一回合的 hint。";
const ADVANCE_RETRY =
  "上一版没有换场景。这次必须换地点或换时间，写到新场景里已经在发生的事。";
const PLACE_GUARD_RETRY =
  "玩家这一回合没有要换地方。把这一场留在原地重写：不要替主角提议去某处，也不要让关键人物拍板出发。";
const POLISH_RETRY =
  "上一次的输出没有可用的设定，请重新输出一个完整的 JSON 对象，只返回要求的字段。";

/** 把校验器带出的字段名换成中文标签；未知值原样保留。 */
export function polishMissingMessage(error: Error): string {
  const missing = (error as { missingFields?: unknown }).missingFields;
  if (Array.isArray(missing) && missing.length > 0) {
    const labels = missing.map((field) => {
      if (field === "name") {
        return "名字";
      }
      if (field === "gender") {
        return "性别";
      }
      return typeof field === "string" && field in CHARACTER_FIELD_BY_KEY
        ? CHARACTER_FIELD_BY_KEY[field as keyof typeof CHARACTER_FIELD_BY_KEY]
            .label
        : String(field);
    });
    return `上一次少了这些字段：${labels.join("、")}，请补齐。`;
  }
  return POLISH_RETRY;
}

export function isValidationError(error: unknown): error is Error {
  return (
    error instanceof Error &&
    (error.message.startsWith("故事数据校验失败") ||
      error.message.startsWith("会话数据校验失败") ||
      error.message.startsWith("润色数据校验失败"))
  );
}

/**
 * 返回重试时要追加的 user 消息；null 表示重试没有意义。
 * 消息里只有固定句子或校验器的路径/键名/类型，永远不带正文。
 */
function retryMessageFor(error: unknown): string | null {
  if (error instanceof LlmError) {
    if (error.kind === "invalid-json") {
      return INVALID_JSON_RETRY;
    }
    if (error.kind === "empty-body") {
      return EMPTY_BODY_RETRY;
    }
    return null;
  }

  if (isValidationError(error)) {
    if (error.message.startsWith("润色数据校验失败")) {
      return polishMissingMessage(error);
    }
    if (error.message.startsWith("会话数据校验失败：缺少 hint")) {
      return HINT_RETRY;
    }
    if (error.message.startsWith("会话数据校验失败：没有换场景")) {
      return ADVANCE_RETRY;
    }
    if (error.message.startsWith("会话数据校验失败：玩家没有换地方")) {
      return PLACE_GUARD_RETRY;
    }
    return `${VALIDATION_RETRY_PREFIX}${error.message}`;
  }

  return null;
}

/** 把尝试次数挂在最终抛出的错误上，文案与类型保持原样。 */
function annotateAttempts(error: unknown, attempts: number): Error {
  if (!(error instanceof Error)) {
    return new Error("生成时遇到未知错误。");
  }
  Object.defineProperty(error, "attempts", {
    value: attempts,
    configurable: true,
  });
  return error;
}

export interface RetryResult<T> {
  value: T;
  attempts: number;
}

/**
 * 调一次 request 并校验；坏 JSON、空正文、校验失败会追加固定提示后重试。
 * HTTP/网络/超时不重试；最后一次失败时把 attempts 挂到错误上再抛出。
 * maxAttempts 默认 MAX_ATTEMPTS；补全人物这类只允许再试一次的入口传 2。
 */
export async function withRetries<T>(
  request: (extraUserMessages: readonly string[]) => Promise<T>,
  options: { onRetry?: (error: unknown, attempt: number) => void; maxAttempts?: number } = {},
): Promise<RetryResult<T>> {
  const extraUserMessages: string[] = [];
  const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const value = await request(extraUserMessages);
      return { value, attempts: attempt };
    } catch (error) {
      const retryMessage = retryMessageFor(error);

      if (retryMessage === null || attempt === maxAttempts) {
        throw annotateAttempts(error, attempt);
      }

      options.onRetry?.(error, attempt);
      extraUserMessages.push(retryMessage);
    }
  }

  throw new Error("生成时遇到未知错误。");
}
