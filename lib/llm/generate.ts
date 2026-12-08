import { parseStory, type Story } from "@/lib/story";
import type { WorldBible } from "@/lib/world";
import { fetchCompatStory } from "@/lib/llm/compat";
import { buildMockStory } from "@/lib/llm/mock";
import {
  resolveProvider,
  type GenerateResult,
  type ProviderName,
} from "@/lib/llm/provider";
import { withRetries } from "@/lib/llm/retry";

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

  const { value: story, attempts } = await withRetries((extraUserMessages) =>
    requestStory(bible, extraUserMessages),
  );

  return { story, provider, attempts };
}
