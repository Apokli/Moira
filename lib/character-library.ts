import {
  CHARACTER_BRIEF_MAX_LENGTH,
  CHARACTER_FIELD_KEYS,
  CHARACTER_FIELD_LIMITS,
  type CharacterField,
} from "@/lib/character-fields";
import { WORLD_LIMITS, type Gender } from "@/lib/world";

/**
 * 人物库只活在本机浏览器里：读、写、导入都走 localStorage，不发任何请求。
 * 读入一律按 CHARACTER_FIELD_LIMITS 裁剪，避免手改 localStorage 把超长字段带进 bible。
 * 只认新八栏：缺栏位或带旧字段名的条目一律丢弃；图片可选。
 */
export const CHARACTER_LIBRARY_KEY = "moira.characters.v1";

export interface LibraryCharacter extends Record<CharacterField, string> {
  id: string;
  name: string;
  gender: Gender;
  /** 人物图片：data:image/... base64 或 http(s) 地址；没有就是空。 */
  image?: string;
  /** 一句话设定：只存在人物库，不进 bible / 会话。 */
  brief?: string;
  /** ISO 字符串。 */
  savedAt: string;
}

export interface CharacterLibraryInput extends Record<CharacterField, string> {
  id?: string;
  name: string;
  gender: Gender;
  /** undefined 表示更新时保留原图；null 或空串表示移除图片。 */
  image?: string | null;
  /** undefined 表示保留原句；null 或空串表示清掉。 */
  brief?: string | null;
}

export interface ImportResult {
  added: number;
  skipped: number;
}

/** 单张图片的字符上限（含 data URL 前缀）；超了就不收。 */
export const CHARACTER_IMAGE_MAX_LENGTH = 260_000;

const IMAGE_DATA_PATTERN =
  /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=\s]+$/;
const IMAGE_HTTP_PATTERN = /^https?:\/\/\S+$/i;

/** 只认内嵌的 jpeg/png/webp data URL，或 http(s) 地址。 */
export function isValidCharacterImage(value: string): boolean {
  if (value === "" || value.length > CHARACTER_IMAGE_MAX_LENGTH) {
    return false;
  }
  return IMAGE_DATA_PATTERN.test(value) || IMAGE_HTTP_PATTERN.test(value);
}

const STORAGE_UNAVAILABLE = "这个浏览器不允许用本地存储，人物库暂时用不了。";
const STORAGE_WRITE_FAILED =
  "本地存储写入失败，可能是空间已满（图片很占地方）。";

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

/** 读一个文本字段：缺失或类型不对都当非法，长度一律裁到上限。 */
function readText(
  record: Record<string, unknown>,
  field: CharacterField,
): string | null {
  const value = record[field];
  if (typeof value !== "string") {
    return null;
  }
  return value.trim().slice(0, CHARACTER_FIELD_LIMITS[field]);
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

/** 旧条目没有图片；缺失、类型不对、格式不认或超长都当没有图片。 */
function readImage(record: Record<string, unknown>): string | undefined {
  const value = record.image;
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return isValidCharacterImage(trimmed) ? trimmed : undefined;
}

/** 旧条目没有一句话设定；缺失或类型不对都当没有。 */
function readBrief(record: Record<string, unknown>): string | undefined {
  const value = record.brief;
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim().slice(0, CHARACTER_BRIEF_MAX_LENGTH);
  return trimmed === "" ? undefined : trimmed;
}

/** 把存储或导入里的原始条目归一化；名字为空、字段类型不对都算非法。 */
function normalize(raw: unknown): LibraryCharacter | null {
  if (!isRecord(raw)) {
    return null;
  }
  const texts = {} as Record<CharacterField, string>;
  for (const field of CHARACTER_FIELD_KEYS) {
    const value = readText(raw, field);
    if (value === null) {
      return null;
    }
    texts[field] = value;
  }
  if (typeof raw.name !== "string" || raw.name.trim() === "") {
    return null;
  }
  const id =
    typeof raw.id === "string" && raw.id.trim() !== "" ? raw.id.trim() : newId();
  const image = readImage(raw);
  const brief = readBrief(raw);
  return {
    id,
    name: raw.name.trim().slice(0, WORLD_LIMITS.characterName),
    gender: readGender(raw),
    ...texts,
    ...(image !== undefined ? { image } : {}),
    ...(brief !== undefined ? { brief } : {}),
    savedAt: readSavedAt(raw),
  };
}

function removeStored(): void {
  try {
    getStorage().removeItem(CHARACTER_LIBRARY_KEY);
  } catch {
    // 存储不可用时没有可清的内容。
  }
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
    removeStored();
    return [];
  }

  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.characters)
      ? parsed.characters
      : null;

  if (list === null) {
    removeStored();
    return [];
  }

  const characters: LibraryCharacter[] = [];
  for (const item of list) {
    const character = normalize(item);
    if (character) {
      characters.push(character);
    }
  }

  // 旧格式（缺新栏位）一条都读不出来：按交接单直接删键，不写迁移。
  if (characters.length === 0 && list.length > 0) {
    removeStored();
  }
  return characters;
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
  const name = character.name.trim().slice(0, WORLD_LIMITS.characterName);
  if (name === "") {
    throw new CharacterLibraryError("先给这个人物起个名字。");
  }

  const id =
    typeof character.id === "string" && character.id.trim() !== ""
      ? character.id.trim()
      : newId();

  const texts = {} as Record<CharacterField, string>;
  for (const field of CHARACTER_FIELD_KEYS) {
    texts[field] = character[field].trim().slice(0, CHARACTER_FIELD_LIMITS[field]);
  }

  const next: LibraryCharacter = {
    id,
    name,
    gender: character.gender,
    ...texts,
    savedAt: new Date().toISOString(),
  };

  const characters = readAll();
  const index = characters.findIndex((item) => item.id === next.id);
  const existing = index >= 0 ? characters[index] : undefined;

  // undefined 表示「没动图片」；更新时沿用库里原来的那张。
  if (character.image !== undefined) {
    const trimmed = character.image === null ? "" : character.image.trim();
    if (trimmed !== "") {
      if (trimmed.length > CHARACTER_IMAGE_MAX_LENGTH) {
        throw new CharacterLibraryError("这张图太大");
      }
      if (!isValidCharacterImage(trimmed)) {
        throw new CharacterLibraryError("这张图看起来不是有效的图片。");
      }
      next.image = trimmed;
    }
  } else if (existing?.image !== undefined) {
    next.image = existing.image;
  }

  // 一句话设定和图片一样：undefined 保留，空串清掉。
  if (character.brief !== undefined) {
    const trimmed =
      character.brief === null
        ? ""
        : character.brief.trim().slice(0, CHARACTER_BRIEF_MAX_LENGTH);
    if (trimmed !== "") {
      next.brief = trimmed;
    }
  } else if (existing?.brief !== undefined) {
    next.brief = existing.brief;
  }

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
  const trimmed = name.trim().slice(0, WORLD_LIMITS.characterName);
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

/** 逐条校验、裁剪；非法条目跳过计数，合法条目追加进库。 */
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

  // 旧八栏之前的备份不再兼容：一条都没读出来就直接报格式不支持。
  if (added === 0 && skipped > 0) {
    throw new CharacterLibraryError("这份备份的格式已经不支持了。");
  }

  writeAll(characters);
  return { added, skipped };
}
