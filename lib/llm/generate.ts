import { parseStory } from "@/lib/story";
import type { WorldBible } from "@/lib/world";
import { fetchDeepSeekStory } from "@/lib/llm/deepseek";
import { LlmError } from "@/lib/llm/errors";
import { buildMockStory } from "@/lib/llm/mock";
import {
  resolveProvider,
  type GenerateResult,
  type ProviderName,
} from "@/lib/llm/provider";

export async function generateStory(
  bible: WorldBible,
): Promise<GenerateResult> {
  const provider: ProviderName = resolveProvider();

  if (provider === "mock") {
    return { story: buildMockStory(bible), provider };
  }

  const raw = await fetchDeepSeekStory(bible);
  try {
    return { story: parseStory(raw), provider };
  } catch {
    throw new LlmError("模型返回的数据不符合故事格式。", 502);
  }
}
