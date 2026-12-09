import { WORLD_LIMITS, type Gender } from "@/lib/world";

/**
 * 人物库只活在本机浏览器里：读、写、导入都走 localStorage，不发任何请求。
 * 读入一律按 WORLD_LIMITS 裁剪，避免手改 localStorage 把超长字段带进 bible。
 */
export const CHARACTER_LIBRARY_KEY = "moira.characters.v1";

export interface LibraryCharacter {
  id: string;
  name: string;
  gender: Gender;
  identity: string;
  wants: string;
  fears: string;
  knows: string;
  savesEffort: string;
  body: string;
  /** ISO 字符串。 */
  savedAt: string;
}

export interface CharacterLibraryInput {
  id?: string;
  name: string;
  gender: Gender;
  identity: string;
  wants: string;
  fears: string;
  knows: string;
  savesEffort: string;
  body: string;
}

export interface ImportResult {
  added: number;
  skipped: number;
}

const CHARACTER_TEXT_LIMITS = {
  name: WORLD_LIMITS.characterName,
  identity: WORLD_LIMITS.identity,
  wants: WORLD_LIMITS.wants,
  fears: WORLD_LIMITS.fears,
  knows: WORLD_LIMITS.knows,
  savesEffort: WORLD_LIMITS.savesEffort,
  body: WORLD_LIMITS.body,
} as const;

type TextField = keyof typeof CHARACTER_TEXT_LIMITS;

const TEXT_FIELDS = Object.keys(CHARACTER_TEXT_LIMITS) as TextField[];

const STORAGE_UNAVAILABLE = "这个浏览器不允许用本地存储，人物库暂时用不了。";
const STORAGE_WRITE_FAILED = "本地存储写入失败，可能是空间已满。";

/** 存储不可用、备份损坏等可预期错误；message 直接给玩家看。 */
export class CharacterLibraryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CharacterLibraryError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `character-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getStorage(): Storage {
  try {
    if (typeof window === "undefined") {
      throw new Error("no window");
    }
    return window.localStorage;
  } catch {
    throw new CharacterLibraryError(STORAGE_UNAVAILABLE);
  }
}

/** 读一个文本字段：缺失当空串，类型不对当非法，长度一律裁到上限。 */
function readText(
  record: Record<string, unknown>,
  field: TextField,
): string | null {
  const value = record[field];
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    return null;
  }
  return value.trim().slice(0, CHARACTER_TEXT_LIMITS[field]);
}

function readSavedAt(record: Record<string, unknown>): string {
  const value = record.savedAt;
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) {
    return value;
  }
  return new Date().toISOString();
}

/** 旧条目没有性别；缺失、非字符串或未知取值都按「不指定」读。 */
function readGender(record: Record<string, unknown>): Gender {
  const value = record.gender;
  if (value === "female" || value === "male") {
    return value;
  }
  return "";
}

/** 把存储或导入里的原始条目归一化；名字为空、字段类型不对都算非法。 */
function normalize(raw: unknown): LibraryCharacter | null {
  if (!isRecord(raw)) {
    return null;
  }
  const texts = {} as Record<TextField, string>;
  for (const field of TEXT_FIELDS) {
    const value = readText(raw, field);
    if (value === null) {
      return null;
    }
    texts[field] = value;
  }
  if (texts.name === "") {
    return null;
  }
  const id =
    typeof raw.id === "string" && raw.id.trim() !== "" ? raw.id.trim() : newId();
  return {
    id,
    name: texts.name,
    gender: readGender(raw),
    identity: texts.identity,
    wants: texts.wants,
    fears: texts.fears,
    knows: texts.knows,
    savesEffort: texts.savesEffort,
    body: texts.body,
    savedAt: readSavedAt(raw),
  };
}

function readAll(): LibraryCharacter[] {
  const storage = getStorage();
  let rawText: string | null;
  try {
    rawText = storage.getItem(CHARACTER_LIBRARY_KEY);
  } catch {
    throw new CharacterLibraryError(STORAGE_UNAVAILABLE);
  }
  if (rawText === null) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }

  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.characters)
      ? parsed.characters
      : [];

  return list.flatMap((item) => {
    const character = normalize(item);
    return character ? [character] : [];
  });
}

function writeAll(characters: LibraryCharacter[]): void {
  const storage = getStorage();
  try {
    storage.setItem(
      CHARACTER_LIBRARY_KEY,
      JSON.stringify({ version: 1, characters }),
    );
  } catch {
    throw new CharacterLibraryError(STORAGE_WRITE_FAILED);
  }
}

/** 读取全部人物，返回前已按上限裁剪。 */
export function listCharacters(): LibraryCharacter[] {
  return readAll();
}

/** 按 id 覆盖已有条目；没有 id 或 id 不存在时新增。 */
export function saveCharacter(
  character: CharacterLibraryInput,
): LibraryCharacter {
  const name = character.name.trim().slice(0, CHARACTER_TEXT_LIMITS.name);
  if (name === "") {
    throw new CharacterLibraryError("先给这个人物起个名字。");
  }

  const next: LibraryCharacter = {
    id:
      typeof character.id === "string" && character.id.trim() !== ""
        ? character.id.trim()
        : newId(),
    name,
    gender: character.gender,
    identity: character.identity.trim().slice(0, CHARACTER_TEXT_LIMITS.identity),
    wants: character.wants.trim().slice(0, CHARACTER_TEXT_LIMITS.wants),
    fears: character.fears.trim().slice(0, CHARACTER_TEXT_LIMITS.fears),
    knows: character.knows.trim().slice(0, CHARACTER_TEXT_LIMITS.knows),
    savesEffort: character.savesEffort
      .trim()
      .slice(0, CHARACTER_TEXT_LIMITS.savesEffort),
    body: character.body.trim().slice(0, CHARACTER_TEXT_LIMITS.body),
    savedAt: new Date().toISOString(),
  };

  const characters = readAll();
  const index = characters.findIndex((item) => item.id === next.id);
  if (index >= 0) {
    characters[index] = next;
  } else {
    characters.push(next);
  }
  writeAll(characters);
  return next;
}

export function removeCharacter(id: string): void {
  writeAll(readAll().filter((character) => character.id !== id));
}

/** 只改名字，savedAt 保持原样。 */
export function renameCharacter(id: string, name: string): void {
  const trimmed = name.trim().slice(0, CHARACTER_TEXT_LIMITS.name);
  if (trimmed === "") {
    throw new CharacterLibraryError("先给这个人物起个名字。");
  }
  writeAll(
    readAll().map((character) =>
      character.id === id ? { ...character, name: trimmed } : character,
    ),
  );
}

/** 导出的 JSON 带 version 和 characters；导入也接受裸数组。 */
export function exportLibrary(): string {
  return JSON.stringify({ version: 1, characters: readAll() }, null, 2);
}

/** 逐条校验、裁剪；非法条目跳过，返回加入与跳过的数量。 */
export function importLibrary(text: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CharacterLibraryError("这不是有效的备份文字。");
  }

  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.characters)
      ? parsed.characters
      : null;
  if (list === null) {
    throw new CharacterLibraryError("备份里没有人物列表。");
  }

  const characters = readAll();
  const usedIds = new Set(characters.map((character) => character.id));
  let added = 0;
  let skipped = 0;

  for (const item of list) {
    const character = normalize(item);
    if (!character) {
      skipped += 1;
      continue;
    }
    if (usedIds.has(character.id)) {
      character.id = newId();
    }
    usedIds.add(character.id);
    characters.push(character);
    added += 1;
  }

  writeAll(characters);
  return { added, skipped };
}
