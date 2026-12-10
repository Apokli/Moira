export type Tone = "cold" | "warm" | "danger" | "absurd" | "restrained";

export type Harshness = "fair-villains" | "relationships" | "real-cost";

/** 空字符串表示不指定；只影响提示词里的代词。 */
export type Gender = "female" | "male" | "";

export type RelationshipKind =
  | "opposed"
  | "dependent"
  | "shared-secret"
  | "old-acquaintance";

export interface WorldMeta {
  /** 空字符串表示留空，由模型决定。 */
  name: string;
  tone: Tone | "";
  harshness: Harshness | "";
  rules: { items: string[] };
}

export interface Character {
  id: string;
  name: string;
  /** 旧草稿没有这个字段，读取时按空字符串处理。 */
  gender: Gender;
  personality: string;
  looks: string;
  abilities: string;
  likes: string;
  weaknesses: string;
  secrets: string;
  /**
   * 这张卡在人物库里的来源 id；只用来覆盖同一条，不替代卡片自己的 id。
   * 旧草稿没有这个字段。
   */
  libraryId?: string;
}

export interface Relationship {
  id: string;
  fromId: string;
  toId: string;
  kind: RelationshipKind;
  tension: string;
  debt: string;
}

export interface WorldBible {
  version: 1;
  id: string;
  createdAt: string;
  updatedAt: string;
  /** 第 1 步「起点」：作者不能被代填的两项。 */
  oneline: string;
  firstScene: string;
  world: WorldMeta;
  characters: Character[];
  relationships: { items: Relationship[] };
}

/** 向导的五个步骤：起点 → 世界 → 人物 → 关系 → 确认。 */
export type StepNumber = 1 | 2 | 3 | 4;

export const WORLD_LIMITS = {
  oneline: 200,
  firstScene: 300,
  worldName: 40,
  rules: 3,
  rule: 80,
  characters: 6,
  characterName: 20,
  personality: 160,
  looks: 200,
  abilities: 120,
  likes: 120,
  weaknesses: 120,
  secrets: 120,
  relationships: 4,
  tension: 120,
  debt: 120,
} as const;

export const TONES = [
  { value: "cold", label: "冷峻" },
  { value: "warm", label: "温热" },
  { value: "danger", label: "危险" },
  { value: "absurd", label: "荒诞" },
  { value: "restrained", label: "克制" },
] as const satisfies ReadonlyArray<{ value: Tone; label: string }>;

export const TONE_LABELS: Record<Tone, string> = {
  cold: "冷峻",
  warm: "温热",
  danger: "危险",
  absurd: "荒诞",
  restrained: "克制",
};

export const HARSHNESS_LEVELS = [
  { value: "fair-villains", label: "坏人也讲理" },
  { value: "relationships", label: "冲突来自人际关系" },
  { value: "real-cost", label: "代价很真" },
] as const satisfies ReadonlyArray<{ value: Harshness; label: string }>;

export const HARSHNESS_LABELS: Record<Harshness, string> = {
  "fair-villains": "坏人也讲理",
  relationships: "冲突来自人际关系",
  "real-cost": "代价很真",
};

export const RELATIONSHIP_KINDS = [
  { value: "opposed", label: "对立" },
  { value: "dependent", label: "依赖" },
  { value: "shared-secret", label: "共享秘密" },
  { value: "old-acquaintance", label: "旧识" },
] as const satisfies ReadonlyArray<{ value: RelationshipKind; label: string }>;

export const RELATIONSHIP_KIND_LABELS: Record<RelationshipKind, string> = {
  opposed: "对立",
  dependent: "依赖",
  "shared-secret": "共享秘密",
  "old-acquaintance": "旧识",
};

function fail(path: string, reason: string): never {
  throw new Error(`世界数据校验失败：${path} ${reason}`);
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(path, "必须是一个对象。");
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) {
    fail(path, "必须是数组。");
  }
  return value;
}

function asString(
  value: unknown,
  path: string,
  options: { allowEmpty?: boolean; max?: number } = {},
): string {
  if (typeof value !== "string") {
    fail(path, "必须是字符串。");
  }
  if (!options.allowEmpty && value.trim() === "") {
    fail(path, "不能为空。");
  }
  if (options.max !== undefined && value.length > options.max) {
    fail(path, `最多 ${options.max} 字。`);
  }
  return value;
}

/**
 * 旧版可选字段是 { value, status }；新版直接存字符串。
 * 两种形状都接受，status 一律忽略，只取 value。
 */
function unwrapValue(raw: unknown): unknown {
  if (
    typeof raw === "object" &&
    raw !== null &&
    !Array.isArray(raw) &&
    "value" in raw
  ) {
    return (raw as Record<string, unknown>).value;
  }
  return raw;
}

function asText(raw: unknown, path: string, max: number): string {
  return asString(unwrapValue(raw), path, { allowEmpty: true, max });
}

function asChoice<T extends string>(
  raw: unknown,
  path: string,
  allowed: readonly T[],
): T | "" {
  const value = asString(unwrapValue(raw), path, { allowEmpty: true });
  if (value === "") {
    return "";
  }
  if (!allowed.includes(value as T)) {
    fail(path, `必须是 ${allowed.join(" / ")} 之一。`);
  }
  return value as T;
}

/** 性别只有两种取值；缺失、空串、null 一律按「不指定」处理，兼容旧数据。 */
function asGender(raw: unknown, path: string): Gender {
  const value = unwrapValue(raw);
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    fail(path, "必须是 female、male 或空。");
  }
  const text = value.trim();
  if (text === "") {
    return "";
  }
  if (text === "female" || text === "male") {
    return text;
  }
  fail(path, "必须是 female、male 或空。");
}

function asItemList<T>(
  raw: unknown,
  path: string,
  max: number,
  parseItem: (item: unknown, itemPath: string) => T,
): { items: T[] } {
  const rawItems = Array.isArray(raw)
    ? raw
    : asArray(asRecord(raw, path).items, `${path}.items`);
  if (rawItems.length > max) {
    fail(`${path}.items`, `最多 ${max} 条。`);
  }
  return {
    items: rawItems.map((item, index) =>
      parseItem(item, `${path}.items[${index}]`),
    ),
  };
}

function asTimestamp(value: unknown, path: string): string {
  const text = asString(value, path);
  if (Number.isNaN(Date.parse(text))) {
    fail(path, "必须是合法的 ISO 时间字符串。");
  }
  return text;
}

function parseWorldMeta(
  raw: unknown,
  path: string,
  options: { allowIncomplete: boolean },
): WorldMeta {
  const record = asRecord(raw, path);
  return {
    name: asText(record.name, `${path}.name`, WORLD_LIMITS.worldName),
    tone: asChoice(
      record.tone,
      `${path}.tone`,
      TONES.map((tone) => tone.value),
    ),
    harshness: asChoice(
      record.harshness,
      `${path}.harshness`,
      HARSHNESS_LEVELS.map((level) => level.value),
    ),
    rules: asItemList(
      record.rules,
      `${path}.rules`,
      WORLD_LIMITS.rules,
      (rule, rulePath) =>
        asString(rule, rulePath, {
          allowEmpty: options.allowIncomplete,
          max: WORLD_LIMITS.rule,
        }),
    ),
  };
}

/**
 * 人物库 id 是 UUID（36 字符），不能用 characterName 的 20 字上限裁，
 * 否则刷新后对不上、越存越多；这里仍设 64 字上限挡住手改的超长值。
 */
const LIBRARY_ID_LIMIT = 64;

function parseLibraryId(raw: unknown): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return undefined;
  }
  return trimmed.slice(0, LIBRARY_ID_LIMIT);
}

function parseCharacter(
  raw: unknown,
  path: string,
  options: { allowIncomplete: boolean },
): Character {
  const record = asRecord(raw, path);
  return {
    id: asString(record.id, `${path}.id`),
    name: asString(record.name, `${path}.name`, {
      allowEmpty: options.allowIncomplete,
      max: WORLD_LIMITS.characterName,
    }),
    gender: asGender(record.gender, `${path}.gender`),
    personality: asText(
      record.personality,
      `${path}.personality`,
      WORLD_LIMITS.personality,
    ),
    looks: asText(record.looks, `${path}.looks`, WORLD_LIMITS.looks),
    abilities: asText(
      record.abilities,
      `${path}.abilities`,
      WORLD_LIMITS.abilities,
    ),
    likes: asText(record.likes, `${path}.likes`, WORLD_LIMITS.likes),
    weaknesses: asText(
      record.weaknesses,
      `${path}.weaknesses`,
      WORLD_LIMITS.weaknesses,
    ),
    secrets: asText(record.secrets, `${path}.secrets`, WORLD_LIMITS.secrets),
    libraryId: parseLibraryId(record.libraryId),
  };
}

function parseRelationship(
  raw: unknown,
  path: string,
  characterIds: ReadonlySet<string>,
): Relationship {
  const record = asRecord(raw, path);
  const fromId = asString(record.fromId, `${path}.fromId`);
  const toId = asString(record.toId, `${path}.toId`);

  if (fromId === toId) {
    fail(path, "fromId 与 toId 必须是两个不同的人物。");
  }
  if (!characterIds.has(fromId)) {
    fail(`${path}.fromId`, `指向的人物 "${fromId}" 不存在。`);
  }
  if (!characterIds.has(toId)) {
    fail(`${path}.toId`, `指向的人物 "${toId}" 不存在。`);
  }

  return {
    id: asString(record.id, `${path}.id`),
    fromId,
    toId,
    kind: asRelationshipKind(record.kind, `${path}.kind`),
    tension: asText(record.tension, `${path}.tension`, WORLD_LIMITS.tension),
    debt: asText(record.debt, `${path}.debt`, WORLD_LIMITS.debt),
  };
}

function asRelationshipKind(value: unknown, path: string): RelationshipKind {
  if (
    typeof value !== "string" ||
    !RELATIONSHIP_KINDS.some((kind) => kind.value === value)
  ) {
    fail(
      path,
      '必须是 "opposed" / "dependent" / "shared-secret" / "old-acquaintance" 之一。',
    );
  }
  return value as RelationshipKind;
}

/**
 * 把任意 JSON 收窄为 WorldBible。逐项校验类型，并校验：
 * - version 必须是 1，id / createdAt / updatedAt 存在且时间可解析；
 * - 第 1 步的 oneline / firstScene 必填（草稿模式允许暂时为空）；
 * - 文本字段存字符串；tone / harshness 只接受枚举值或空字符串；
 * - characters 最多 6 个、id 唯一，字段上限生效；
 * - relationships 最多 4 条、id 唯一，两端都指向存在的人物且互不相同。
 *
 * 空字符串统一表示「留空，由模型决定」。旧草稿里的 { value, status }
 * 仍然兼容：只取 value，忽略 status。
 *
 * `allowIncomplete` 只给草稿读取用：允许必填项与人物暂时为空，
 * 但类型、唯一性、引用与上限仍然全部校验。成品读取必须使用默认的严格模式。
 */
export function parseWorldBible(
  raw: unknown,
  options: { allowIncomplete?: boolean } = {},
): WorldBible {
  const allowIncomplete = options.allowIncomplete === true;
  const root = asRecord(raw, "根对象");

  if (root.version !== 1) {
    fail("version", "必须是数字 1。");
  }
  const id = asString(root.id, "id");
  const createdAt = asTimestamp(root.createdAt, "createdAt");
  const updatedAt = asTimestamp(root.updatedAt, "updatedAt");

  const oneline = asString(root.oneline, "oneline", {
    allowEmpty: allowIncomplete,
    max: WORLD_LIMITS.oneline,
  });
  const firstScene = asString(root.firstScene, "firstScene", {
    allowEmpty: allowIncomplete,
    max: WORLD_LIMITS.firstScene,
  });

  const world = parseWorldMeta(root.world, "world", { allowIncomplete });

  const rawCharacters = asArray(root.characters, "characters");
  if (!allowIncomplete && rawCharacters.length === 0) {
    fail("characters", "至少要包含一个人物。");
  }
  if (rawCharacters.length > WORLD_LIMITS.characters) {
    fail("characters", `最多 ${WORLD_LIMITS.characters} 个。`);
  }

  const characterIds = new Set<string>();
  const characters = rawCharacters.map((rawCharacter, index) => {
    const path = `characters[${index}]`;
    const character = parseCharacter(rawCharacter, path, { allowIncomplete });
    if (characterIds.has(character.id)) {
      fail(`${path}.id`, `与其他人物重复，人物 id "${character.id}" 必须唯一。`);
    }
    characterIds.add(character.id);
    return character;
  });

  const relationships = asItemList(
    root.relationships,
    "relationships",
    WORLD_LIMITS.relationships,
    (item, itemPath) => {
      const relationship = parseRelationship(item, itemPath, characterIds);
      return relationship;
    },
  );

  const relationshipIds = new Set<string>();
  for (const [index, relationship] of relationships.items.entries()) {
    if (relationshipIds.has(relationship.id)) {
      fail(
        `relationships.items[${index}].id`,
        `与其他关系重复，关系 id "${relationship.id}" 必须唯一。`,
      );
    }
    relationshipIds.add(relationship.id);
  }

  return {
    version: 1,
    id,
    createdAt,
    updatedAt,
    oneline,
    firstScene,
    world,
    characters,
    relationships,
  };
}
