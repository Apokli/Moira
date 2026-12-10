import { fetchCompatMessages } from "@/lib/llm/compat";
import type { ChatMessage } from "@/lib/llm/prompt";

export interface StageResult<T> {
  value: T;
  attempts: number;
}

/**
 * 一个阶段的「调用 → 校验」循环。校验器抛错时追加重试提示再试一次；
 * 最多 maxAttempts 次（默认 2，避免一个阶段把整回合拖到 30 秒）。
 */
export async function runStage<T>(
  messages: ChatMessage[],
  parse: (raw: unknown) => T,
  options: {
    maxTokens: number;
    retryMessage: string;
    maxAttempts?: number;
    onRetry?: (error: unknown, attempt: number) => void;
  },
): Promise<StageResult<T>> {
  const maxAttempts = options.maxAttempts ?? 2;
  const extra: string[] = [];
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const raw = await fetchCompatMessages(messages, extra, options.maxTokens);
      return { value: parse(raw), attempts: attempt };
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts) {
        break;
      }
      options.onRetry?.(error, attempt);
      extra.push(options.retryMessage);
    }
  }

  throw lastError instanceof Error ? lastError : new Error("阶段调用失败。");
}
