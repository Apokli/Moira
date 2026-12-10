import type { AdviceTarget } from "@/lib/advice";
import { buildAdviceMessages } from "@/lib/llm/advice-prompt";
import { LlmError } from "@/lib/llm/errors";
import {
  buildOpenMessages,
  buildTurnMessages,
  type ChatMessage,
  type TurnPromptInput,
} from "@/lib/llm/prompt";
import {
  buildPolishMessages,
  type PolishCharacter,
  type PolishField,
} from "@/lib/llm/polish-prompt";
import type { WorldBible } from "@/lib/world";

const DEFAULT_BASE_URL = "https://api.deepseek.com/v1";
const DEFAULT_MODEL = "deepseek-flash";
const TIMEOUT_MS = 90_000;

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;
}

type ThinkingMode = "enabled" | "disabled";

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
    return "请求被上游拒绝（可能是内容策略或参数问题）。";
  }
  if (status >= 500 && status <= 599) {
    return "DeepSeek 服务暂时出错。";
  }
  return "DeepSeek 请求失败，请稍后再试。";
}

/** 默认关闭思考，避免 max_tokens 被 reasoning 内容烧光。 */
function resolveThinking(): ThinkingMode {
  return process.env.MOIRA_LLM_THINKING?.trim() === "enabled"
    ? "enabled"
    : "disabled";
}

/**
 * 保守地去掉模型偶尔包在正文外层的 Markdown 代码围栏。
 * 只处理首尾成对的 ``` / ```json 与空白，不改动正文内部的任何字符。
 */
function stripCodeFence(content: string): string {
  let text = content.trim();
  if (text.startsWith("```")) {
    text = text.slice(3);
    // 同一行的可选语言标记，例如 json。
    text = text.replace(/^[a-zA-Z0-9_-]*[ \t]*\r?\n/, "");
  }
  if (text.endsWith("```")) {
    text = text.slice(0, -3);
  }
  return text.trim();
}

/**
 * 调一次 OpenAI 兼容端点并把 content 解析成 JSON 交给调用方校验。
 * 所有错误都换成固定中文句子；上游响应原文、思考内容不进日志与错误信息。
 */
async function requestJson(
  baseMessages: ChatMessage[],
  extraUserMessages: readonly string[],
  maxTokens: number,
): Promise<unknown> {
  const apiKey = process.env.MOIRA_LLM_API_KEY?.trim() ?? "";
  if (apiKey === "") {
    throw new LlmError("未配置 MOIRA_LLM_API_KEY，无法调用真实模型。", 500);
  }

  const baseUrl = (
    process.env.MOIRA_LLM_BASE_URL?.trim() || DEFAULT_BASE_URL
  ).replace(/\/+$/, "");
  const model = process.env.MOIRA_LLM_MODEL?.trim() || DEFAULT_MODEL;
  const thinking = resolveThinking();

  const requestBody: Record<string, unknown> = {
    model,
    messages: [
      ...baseMessages,
      ...extraUserMessages.map((content) => ({
        role: "user" as const,
        content,
      })),
    ],
    max_tokens: maxTokens,
    response_format: { type: "json_object" },
    thinking: { type: thinking },
  };
  // 思考模式不支持 temperature，只在关闭思考时发送。
  if (thinking === "disabled") {
    requestBody.temperature = 1.0;
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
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
    throw new LlmError("模型返回的不是合法 JSON", 502);
  }

  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    // 只有 reasoning_content 不算正文，不能拿来顶替。
    throw new LlmError(
      "上游只返回了思考内容，没有给出正文",
      502,
      "empty-body",
    );
  }

  try {
    return JSON.parse(stripCodeFence(content)) as unknown;
  } catch {
    throw new LlmError("模型返回的不是合法 JSON", 502, "invalid-json");
  }
}

/**
 * v2 三段式：导演、人物、执笔各自拼好 messages 后走同一个端点。
 * 校验与重试由调用方负责，这里只做一次上游请求。
 */
export async function fetchCompatMessages(
  messages: ChatMessage[],
  extraUserMessages: readonly string[] = [],
  maxTokens = 2000,
): Promise<unknown> {
  return requestJson(messages, extraUserMessages, maxTokens);
}

/** 生成开场：输出段落与开场账本。 */
export async function fetchCompatOpening(
  bible: WorldBible,
  extraUserMessages: readonly string[] = [],
): Promise<unknown> {
  return requestJson(buildOpenMessages(bible), extraUserMessages, 3000);
}

/** 继续一回合：带设定、账本、最近原文与玩家输入。 */
export async function fetchCompatTurn(
  input: TurnPromptInput,
  extraUserMessages: readonly string[] = [],
): Promise<unknown> {
  return requestJson(buildTurnMessages(input), extraUserMessages, 3000);
}

/** 世界顾问：同一套端点与 key，输出更短，token 上限更小。 */
export async function fetchCompatAdvice(
  bible: WorldBible,
  focus: AdviceTarget | undefined,
  direction: string | undefined,
  extraUserMessages: readonly string[] = [],
): Promise<unknown> {
  return requestJson(
    buildAdviceMessages(bible, focus, direction),
    extraUserMessages,
    1500,
  );
}

/** AI 补全人物设定：一次最多六栏，token 上限放宽一点。 */
export async function fetchCompatPolish(
  character: PolishCharacter,
  fields: readonly PolishField[],
  direction: string | undefined,
  extraUserMessages: readonly string[] = [],
  brief?: string,
): Promise<unknown> {
  return requestJson(
    buildPolishMessages(character, fields, direction, brief),
    extraUserMessages,
    2400,
  );
}
