import { parseStory, type Story } from "@/lib/story";

/** 生成结果只存这一个键；世界数据仍走 lib/world-storage。 */
const GENERATED_KEY = "moira.generated.v1";

export type GeneratedLoadResult =
  | { status: "ready"; story: Story }
  | { status: "missing" }
  | { status: "invalid" };

function getStorage(): Storage | null {
  try {
    if (typeof window === "undefined") {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

function removeKey(): void {
  try {
    getStorage()?.removeItem(GENERATED_KEY);
  } catch {
    // 存储不可用时没有可清的内容。
  }
}

/** 读取时用 parseStory 校验；缺失、损坏或结构不对都不抛异常。 */
export function loadGenerated(): GeneratedLoadResult {
  try {
    const storage = getStorage();
    if (!storage) {
      return { status: "missing" };
    }
    const rawText = storage.getItem(GENERATED_KEY);
    if (rawText === null) {
      return { status: "missing" };
    }
    const raw: unknown = JSON.parse(rawText);
    return { status: "ready", story: parseStory(raw) };
  } catch {
    removeKey();
    return { status: "invalid" };
  }
}

/** 写生成结果；隐私模式或配额不足时返回 false，不抛异常。 */
export function saveGenerated(story: Story): boolean {
  try {
    const storage = getStorage();
    if (!storage) {
      return false;
    }
    storage.setItem(GENERATED_KEY, JSON.stringify(story));
    return true;
  } catch {
    return false;
  }
}

/** 清掉生成的 story，播放页回到空态。 */
export function clearGenerated(): void {
  try {
    const storage = getStorage();
    if (!storage) {
      return;
    }
    storage.removeItem(GENERATED_KEY);
  } catch {
    // 存储不可用时没有可清空的内容。
  }
}
