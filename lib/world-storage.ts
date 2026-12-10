import {
  parseWorldBible,
  type StepNumber,
  type WorldBible,
} from "@/lib/world";

/**
 * 存储键只在本文件出现。草稿允许未填完；成品必须通过严格校验。
 */
const DRAFT_KEY = "moira.world.draft.v1";
const WORLD_KEY = "moira.world.v1";

/** 草稿是成品形状外加一个步骤号，这样读取时仍能走 parseWorldBible。 */
type DraftRecord = WorldBible & { step: StepNumber };

export interface LoadedDraft {
  bible: WorldBible;
  step: StepNumber;
}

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

function readStep(raw: unknown): StepNumber | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const step = (raw as Record<string, unknown>).step;
  // 旧草稿是 5 步：4 是关系页（现在并在人物页），5 是确认页。
  if (step === 1 || step === 2 || step === 3) {
    return step;
  }
  if (step === 4) {
    return 3;
  }
  if (step === 5) {
    return 4;
  }
  return 1;
}

function removeKey(key: string): void {
  try {
    getStorage()?.removeItem(key);
  } catch {
    // 存储不可用时没有可清的内容。
  }
}

/** 读草稿；JSON 损坏、结构不合法或步骤号缺失都当作没有草稿。 */
export function loadDraft(): LoadedDraft | null {
  try {
    const storage = getStorage();
    if (!storage) {
      return null;
    }
    const rawText = storage.getItem(DRAFT_KEY);
    if (rawText === null) {
      return null;
    }

    const raw: unknown = JSON.parse(rawText);
    const step = readStep(raw);
    if (step === null) {
      // 旧格式或坏数据：直接删键，不迁移。
      removeKey(DRAFT_KEY);
      return null;
    }

    const bible = parseWorldBible(raw, { allowIncomplete: true });
    return { bible, step };
  } catch {
    removeKey(DRAFT_KEY);
    return null;
  }
}

/** 写草稿；隐私模式或配额不足时返回 false，不抛异常。 */
export function saveDraft(bible: WorldBible, step: StepNumber): boolean {
  try {
    const storage = getStorage();
    if (!storage) {
      return false;
    }
    const record: DraftRecord = { ...bible, step };
    storage.setItem(DRAFT_KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/** 读已保存的世界；坏数据一律当作没有。 */
export function loadWorld(): WorldBible | null {
  try {
    const storage = getStorage();
    if (!storage) {
      return null;
    }
    const rawText = storage.getItem(WORLD_KEY);
    if (rawText === null) {
      return null;
    }
    const raw: unknown = JSON.parse(rawText);
    return parseWorldBible(raw);
  } catch {
    removeKey(WORLD_KEY);
    return null;
  }
}

/** 写成品；失败时返回 false，界面据此提示，不抛异常。 */
export function saveWorld(bible: WorldBible): boolean {
  try {
    const storage = getStorage();
    if (!storage) {
      return false;
    }
    storage.setItem(WORLD_KEY, JSON.stringify(bible));
    return true;
  } catch {
    return false;
  }
}

/** 清空草稿与已保存的世界。 */
export function clearAll(): void {
  try {
    const storage = getStorage();
    if (!storage) {
      return;
    }
    storage.removeItem(DRAFT_KEY);
    storage.removeItem(WORLD_KEY);
  } catch {
    // 存储不可用时没有可清空的内容。
  }
}
