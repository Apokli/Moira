import {
  parseAdvice,
  type Advice,
  type AdviceTarget,
} from "@/lib/advice";
import { buildMockAdvice } from "@/lib/llm/advice-mock";
import { fetchCompatAdvice } from "@/lib/llm/compat";
import {
  resolveProvider,
  type ProviderName,
} from "@/lib/llm/provider";
import { withRetries } from "@/lib/llm/retry";
import type { WorldBible } from "@/lib/world";

export interface AdviceResult {
  suggestions: Advice[];
  provider: ProviderName;
  /** 实际尝试上游的次数；mock 固定为 1。 */
  attempts: number;
}

export async function generateAdvice(
  bible: WorldBible,
  focus?: AdviceTarget,
  direction?: string,
): Promise<AdviceResult> {
  const provider: ProviderName = resolveProvider();

  if (provider === "mock") {
    return {
      suggestions: buildMockAdvice(bible, focus),
      provider,
      attempts: 1,
    };
  }

  const { value: suggestions, attempts } = await withRetries(
    async (extraUserMessages) => {
      const raw = await fetchCompatAdvice(
        bible,
        focus,
        direction,
        extraUserMessages,
      );
      return parseAdvice(raw, bible);
    },
  );

  return { suggestions, provider, attempts };
}
