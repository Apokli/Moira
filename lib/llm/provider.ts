import type { Ledger } from "@/lib/session";
import type { Story } from "@/lib/story";

export type ProviderName = "mock" | "compat";

export interface GenerateResult {
  story: Story;
  provider: ProviderName;
  /** 实际尝试上游的次数；mock 固定为 1。 */
  attempts: number;
}

/** 开场生成结果：段落与开场账本。 */
export interface OpeningResult {
  paragraphs: string[];
  ledger: Ledger;
  provider: ProviderName;
  /** 实际尝试上游的次数；mock 固定为 1。 */
  attempts: number;
}

/**
 * 只有显式设置 MOIRA_LLM=compat 才会调用 OpenAI 兼容端点。
 * 未设置或写错时一律回到离线示范，避免意外联网与计费。
 */
export function resolveProvider(): ProviderName {
  return process.env.MOIRA_LLM === "compat" ? "compat" : "mock";
}
