import type { Story } from "@/lib/story";

export type ProviderName = "mock" | "compat";

export interface GenerateResult {
  story: Story;
  provider: ProviderName;
}

/**
 * 只有显式设置 MOIRA_LLM=compat 才会调用 OpenAI 兼容端点。
 * 未设置或写错时一律回到离线示范，避免意外联网与计费。
 */
export function resolveProvider(): ProviderName {
  return process.env.MOIRA_LLM === "compat" ? "compat" : "mock";
}
