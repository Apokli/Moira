/**
 * 临时策略：故事暂时不允许由模型结束（owner 2026-12-11 授权）。
 *
 * 关闭时，执笔提示词要求继续写，服务端转换层把模型给的 ending 压成 null，
 * 客户端与存档解析也忽略 ended / endingReason。恢复旧行为只需把这里改回 true；
 * 会话键、版本和既有字段都不变。
 */
export const STORY_ENDING_ALLOWED = false;

/** 结构上压掉模型给出的结局；即使提示词被忽略，也只有 null 能过这一关。 */
export function suppressEnding(reason: string | null): string | null {
  return STORY_ENDING_ALLOWED ? reason : null;
}
