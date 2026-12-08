import type { Story } from "@/lib/story";

export type ProviderName = "mock" | "deepseek";

export interface GenerateResult {
  story: Story;
  provider: ProviderName;
}

/**
 * 只有显式设置 MOIRA_LLM=deepseek 才会调用真实模型。
 * 未设置或写错时一律回到离线示范，避免意外联网与计费。
 */
export function resolveProvider(): ProviderName {
  return process.env.MOIRA_LLM === "deepseek" ? "deepseek" : "mock";
}
