/**
 * 上游模型的错误一律用固定的中文句子表达。
 * status 是希望 API 路由返回给浏览器的状态码，绝不携带上游响应原文。
 */
export class LlmError extends Error {
  readonly status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "LlmError";
    this.status = status;
  }
}
