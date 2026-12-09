import type { Ledger } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import { parseTurnOutput } from "@/lib/session";
import { fetchCompatTurn } from "@/lib/llm/compat";
import { buildMockTurn } from "@/lib/llm/mock";
import { resolveProvider, type ProviderName } from "@/lib/llm/provider";
import { withRetries } from "@/lib/llm/retry";
import { mergeLedger } from "@/lib/session";

export interface TurnInput {
  bible: WorldBible;
  ledger: Ledger;
  recent: string[][];
  input: string;
}

export interface TurnResult {
  paragraphs: string[];
  ledger: Ledger;
  ending: string | null;
  provider: ProviderName;
  attempts: number;
}

interface ParsedTurn {
  paragraphs: string[];
  ledger: Ledger;
  ending: string | null;
}

async function requestTurn(
  input: TurnInput,
  extraUserMessages: readonly string[],
): Promise<ParsedTurn> {
  const raw = await fetchCompatTurn(input, extraUserMessages);
  const parsed = parseTurnOutput(raw, input.bible);
  return {
    paragraphs: parsed.paragraphs,
    ledger: mergeLedger(input.ledger, parsed.update, input.bible),
    ending: parsed.ending,
  };
}

/** 调一次上游或 mock，返回已经合并好的新账本；前端不自己合并。 */
export async function generateTurn(input: TurnInput): Promise<TurnResult> {
  const provider: ProviderName = resolveProvider();

  if (provider === "mock") {
    const mock = buildMockTurn(
      input.bible,
      input.ledger,
      input.recent,
      input.input,
    );
    return {
      paragraphs: mock.paragraphs,
      ledger: mergeLedger(input.ledger, mock.update, input.bible),
      ending: mock.ending,
      provider,
      attempts: 1,
    };
  }

  const { value, attempts } = await withRetries((extraUserMessages) =>
    requestTurn(input, extraUserMessages),
  );

  return { ...value, provider, attempts };
}
