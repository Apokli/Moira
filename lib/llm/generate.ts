import type { WorldBible } from "@/lib/world";
import { parseOpeningOutput } from "@/lib/session";
import { fetchCompatOpening } from "@/lib/llm/compat";
import { buildMockOpeningV2 } from "@/lib/llm/agents/mock";
import {
  resolveProvider,
  type OpeningResult,
  type ProviderName,
} from "@/lib/llm/provider";
import { withRetries } from "@/lib/llm/retry";

interface ParsedOpening {
  paragraphs: string[];
  ledger: ReturnType<typeof parseOpeningOutput>["ledger"];
  hint: ReturnType<typeof parseOpeningOutput>["hint"];
}

/** 调一次上游并校验开场输出。 */
async function requestOpening(
  bible: WorldBible,
  extraUserMessages: readonly string[],
): Promise<ParsedOpening> {
  const raw = await fetchCompatOpening(bible, extraUserMessages);
  return parseOpeningOutput(raw, bible);
}

export async function generateOpening(
  bible: WorldBible,
): Promise<OpeningResult> {
  const provider: ProviderName = resolveProvider();

  if (provider === "mock") {
    const opening = buildMockOpeningV2(bible);
    return { ...opening, provider, attempts: 1 };
  }

  const { value, attempts } = await withRetries((extraUserMessages) =>
    requestOpening(bible, extraUserMessages),
  );

  return { ...value, provider, attempts };
}
