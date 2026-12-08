import { parseStory, type Story } from "@/lib/story";

/** 故事文件的站点内路径：只在这里出现一次。 */
export const STORY_PATH = "/stories/moira-01.json";

/** 运行时加载故事的结果：用可辨识联合表达三种状态，避免 Story | null 的歧义。 */
export type StoryLoadResult =
  | { status: "ready"; story: Story }
  | { status: "missing" }
  | { status: "invalid"; error: string };

const INVALID_PREFIX = "故事数据校验失败：";

/**
 * 从 public/stories 读取故事并做运行时校验。
 * 文件不存在或网络失败返回 missing，数据不合法返回 invalid；两者都不抛异常。
 */
export async function loadStory(): Promise<StoryLoadResult> {
  let response: Response;
  try {
    response = await fetch(STORY_PATH, { cache: "no-store" });
  } catch {
    return { status: "missing" };
  }

  if (!response.ok) {
    return { status: "missing" };
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch (error) {
    const message = `${INVALID_PREFIX}无法解析 JSON。`;
    console.error(message, error);
    return { status: "invalid", error: message };
  }

  try {
    return { status: "ready", story: parseStory(raw) };
  } catch (error) {
    const message =
      error instanceof Error && error.message.startsWith(INVALID_PREFIX)
        ? error.message
        : `${INVALID_PREFIX}${error instanceof Error ? error.message : String(error)}`;
    console.error(message);
    return { status: "invalid", error: message };
  }
}
