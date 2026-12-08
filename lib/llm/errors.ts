/**
 * 上游模型的错误一律用固定的中文句子表达。
 * status 是希望 API 路由返回给浏览器的状态码，绝不携带上游响应原文。
 *
 * kind 让重试策略能区分「换个说法再试一次可能有用」和「重试也没意义」：
 * - upstream：HTTP 状态、网络、超时，不重试；
 * - invalid-json：模型正文不是合法 JSON，可重试；
 * - empty-body：模型没有给出正文，可重试。
 */
export type LlmErrorKind = "upstream" | "invalid-json" | "empty-body";

export class LlmError extends Error {
  readonly status: number;
  readonly kind: LlmErrorKind;

  constructor(
    message: string,
    status = 502,
    kind: LlmErrorKind = "upstream",
  ) {
    super(message);
    this.name = "LlmError";
    this.status = status;
    this.kind = kind;
  }
}

/** 重试次数挂在最终抛出的错误上，路由只读这个数字，不读故事正文。 */
export function attemptsOf(error: unknown): number {
  if (typeof error === "object" && error !== null) {
    const attempts = (error as { attempts?: unknown }).attempts;
    if (
      typeof attempts === "number" &&
      Number.isInteger(attempts) &&
      attempts > 0
    ) {
      return attempts;
    }
  }
  return 1;
}

/**
 * 面向玩家的一句话。诊断用的原始 message 只留在服务端，不下发浏览器。
 * 这里只做文案映射，不改 kind，重试策略仍按 kind 判断。
 */
export function playerMessage(error: LlmError): string {
  if (error.kind === "invalid-json" || error.kind === "empty-body") {
    return "模型这次没写出能用的内容，再点一次试试。";
  }
  return error.message;
}
