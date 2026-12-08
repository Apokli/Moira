import { parseStory, type Story } from "@/lib/story";
import type { WorldBible } from "@/lib/world";
import { fetchCompatStory } from "@/lib/llm/compat";
import { buildMockStory } from "@/lib/llm/mock";
import {
  resolveProvider,
  type GenerateResult,
  type ProviderName,
} from "@/lib/llm/provider";

const RETRY_PREFIX = "上一次的输出不符合结构，请按同样的设定重写：";

function isStoryValidationError(error: unknown): error is Error {
  return (
    error instanceof Error && error.message.startsWith("故事数据校验失败")
  );
}

/** 调一次上游并校验。校验消息只含路径、键名与类型，不含故事正文。 */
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
    return { story: buildMockStory(bible), provider };
  }

  try {
    return { story: await requestStory(bible, []), provider };
  } catch (error) {
    if (!isStoryValidationError(error)) {
      throw error;
    }

    // 只重试一次；只回传校验消息，不回传上一次输出的正文。
    return {
      story: await requestStory(bible, [`${RETRY_PREFIX}${error.message}`]),
      provider,
    };
  }
}
