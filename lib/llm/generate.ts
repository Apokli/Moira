import { parseStory, type Story } from "@/lib/story";
import type { WorldBible } from "@/lib/world";
import { fetchCompatStory } from "@/lib/llm/compat";
import { LlmError } from "@/lib/llm/errors";
import { buildMockStory } from "@/lib/llm/mock";
import {
  resolveProvider,
  type GenerateResult,
  type ProviderName,
} from "@/lib/llm/provider";

const MAX_ATTEMPTS = 3;
const VALIDATION_RETRY_PREFIX = "上一次的输出不符合结构，请按同样的设定重写：";
const INVALID_JSON_RETRY =
  "上一次的输出不是合法的 JSON（可能是括号或引号不匹配），请重新输出一个完整的 JSON 对象，不要加代码块。";
const EMPTY_BODY_RETRY = "上一次的回复没有正文，请直接输出 JSON 对象。";

function isStoryValidationError(error: unknown): error is Error {
  return (
    error instanceof Error && error.message.startsWith("故事数据校验失败")
  );
}

/**
 * 返回重试时要追加的 user 消息；null 表示重试没有意义。
 * 消息里只有固定句子或 parseStory 的路径/键名/类型，永远不带故事正文。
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

  if (isStoryValidationError(error)) {
    return `${VALIDATION_RETRY_PREFIX}${error.message}`;
  }

  return null;
}

/** 把尝试次数挂在最终抛出的错误上，文案与类型保持原样。 */
function annotateAttempts(error: unknown, attempts: number): Error {
  if (!(error instanceof Error)) {
    return new Error("生成第一幕时遇到未知错误。");
  }
  Object.defineProperty(error, "attempts", {
    value: attempts,
    configurable: true,
  });
  return error;
}

/** 调一次上游并校验。 */
async function requestStory(
  bible: WorldBible,
  extraUserMessages: readonly string[],
): Promise<Story> {
  const raw = await fetchCompatStory(bible, extraUserMessages);
  return parseStory(raw);
}

export async function generateStory(
  bible: WorldBible,
): Promise<GenerateResult> {
  const provider: ProviderName = resolveProvider();

  if (provider === "mock") {
    return { story: buildMockStory(bible), provider, attempts: 1 };
  }

  const extraUserMessages: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const story = await requestStory(bible, extraUserMessages);
      return { story, provider, attempts: attempt };
    } catch (error) {
      const retryMessage = retryMessageFor(error);

      // 上游 HTTP/网络/超时错误不重试；用完三次尝试后抛最后一次错误。
      if (retryMessage === null || attempt === MAX_ATTEMPTS) {
        throw annotateAttempts(error, attempt);
      }

      extraUserMessages.push(retryMessage);
    }
  }

  throw new Error("生成第一幕时遇到未知错误。");
}
