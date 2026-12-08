import { LlmError } from "@/lib/llm/errors";
import { buildMessages } from "@/lib/llm/prompt";
import type { WorldBible } from "@/lib/world";

const ENDPOINT = "https://api.deepseek.com/chat/completions";
const MODEL = "deepseek-flash";
const TIMEOUT_MS = 90_000;

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;
}

function statusMessage(status: number): string {
  if (status === 401) {
    return "DeepSeek key 无效或未授权。";
  }
  if (status === 402) {
    return "DeepSeek 账户余额不足。";
  }
  if (status === 429) {
    return "请求太频繁，稍后再试。";
  }
  if (status === 400) {
    return "请求被上游拒绝（可能是内容策略）。";
  }
  if (status >= 500 && status <= 599) {
    return "DeepSeek 服务暂时出错。";
  }
  return "DeepSeek 请求失败，请稍后再试。";
}

/**
 * 调用 DeepSeek 并把 content 解析成 JSON 交给调用方校验。
 * 所有错误都换成固定中文句子；上游响应原文不进日志、不进错误信息。
 */
export async function fetchDeepSeekStory(bible: WorldBible): Promise<unknown> {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim() ?? "";
  if (apiKey === "") {
    throw new LlmError("未配置 DEEPSEEK_API_KEY，无法调用真实模型。", 500);
  }

  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: buildMessages(bible),
        response_format: { type: "json_object" },
        max_tokens: 2000,
        temperature: 1.0,
        stream: false,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    ) {
      throw new LlmError("模型响应超时。", 504);
    }
    throw new LlmError("连不上 DeepSeek。", 502);
  }

  if (!response.ok) {
    throw new LlmError(
      statusMessage(response.status),
      response.status === 429 ? 429 : 502,
    );
  }

  let payload: ChatCompletionResponse;
  try {
    payload = (await response.json()) as ChatCompletionResponse;
  } catch {
    throw new LlmError("模型返回的数据不符合故事格式。", 502);
  }

  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new LlmError("模型返回的数据不符合故事格式。", 502);
  }

  try {
    return JSON.parse(content) as unknown;
  } catch {
    throw new LlmError("模型返回的数据不符合故事格式。", 502);
  }
}
