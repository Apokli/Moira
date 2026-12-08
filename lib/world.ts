export type FieldStatus = "unset" | "delegate" | "set";

/** 可选文本字段：空值 + 未定 与 空值 + 交给你 是两件不同的事。 */
export interface OptionalText {
  value: string;
  status: FieldStatus;
}

/** 可选枚举字段，value 为空表示留空。 */
export interface OptionalChoice<T extends string> {
  value: T | "";
  status: FieldStatus;
}

/** 可选列表字段（规则、关系）。 */
export interface OptionalList<T> {
  items: T[];
  status: FieldStatus;
}

export type Tone = "cold" | "warm" | "danger" | "absurd" | "restrained";

export type Harshness = "fair-villains" | "relationships" | "real-cost";

export type RelationshipKind =
  | "opposed"
  | "dependent"
  | "shared-secret"
  | "old-acquaintance";

export interface WorldMeta {
  name: OptionalText;
  tone: OptionalChoice<Tone>;
  harshness: OptionalChoice<Harshness>;
  rules: OptionalList<string>;
}

export interface Character {
  id: string;
  name: string;
  identity: OptionalText;
  wants: OptionalText;
  fears: OptionalText;
  knows: OptionalText;
  savesEffort: OptionalText;
  body: OptionalText;
}

export interface Relationship {
  id: string;
  fromId: string;
  toId: string;
  kind: RelationshipKind;
  tension: OptionalText;
  debt: OptionalText;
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
  relationships: OptionalList<Relationship>;
}

/** 向导的五个步骤：起点 → 世界 → 人物 → 关系 → 确认。 */
export type StepNumber = 1 | 2 | 3 | 4 | 5;

export const WORLD_LIMITS = {
  oneline: 200,
  firstScene: 300,
  worldName: 40,
  rules: 3,
  rule: 80,
  characters: 6,
  characterName: 20,
  identity: 60,
  wants: 120,
  fears: 120,
  knows: 120,
  savesEffort: 120,
  body: 120,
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

export const STATUS_LABELS: Record<FieldStatus, string> = {
  unset: "未定",
  delegate: "交给你",
  set: "已指定",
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

function asFieldStatus(value: unknown, path: string): FieldStatus {
  if (value !== "unset" && value !== "delegate" && value !== "set") {
    fail(path, '必须是 "unset" / "delegate" / "set" 之一。');
  }
  return value;
}

function asTimestamp(value: unknown, path: string): string {
  const text = asString(value, path);
  if (Number.isNaN(Date.parse(text))) {
    fail(path, "必须是合法的 ISO 时间字符串。");
  }
  return text;
}

/**
 * 三态与内容必须一致：status=set 表示有内容，其他状态表示空。
 * 这保证「空 + 未定」与「空 + 交给你」不会被读成同一件事。
 */
function asOptionalText(
  raw: unknown,
  path: string,
  max: number,
): OptionalText {
  const record = asRecord(raw, path);
  const value = asString(record.value, `${path}.value`, {
    allowEmpty: true,
    max,
  });
  const status = asFieldStatus(record.status, `${path}.status`);

  if (status === "set" && value.trim() === "") {
    fail(path, "status 为 set 时 value 不能为空。");
  }
  if (status !== "set" && value !== "") {
    fail(path, "status 不是 set 时 value 必须为空。");
  }
  return { value, status };
}

function asOptionalChoice<T extends string>(
  raw: unknown,
  path: string,
  allowed: readonly T[],
): OptionalChoice<T> {
  const record = asRecord(raw, path);
  const value = asString(record.value, `${path}.value`, { allowEmpty: true });
  const status = asFieldStatus(record.status, `${path}.status`);

  if (status === "set") {
    if (value === "" || !allowed.includes(value as T)) {
      fail(`${path}.value`, `status 为 set 时必须是 ${allowed.join(" / ")} 之一。`);
    }
  } else if (value !== "") {
    fail(path, "status 不是 set 时 value 必须为空。");
  }
  return { value: value as T | "", status };
}

function asOptionalList<T>(
  raw: unknown,
  path: string,
  max: number,
  parseItem: (item: unknown, itemPath: string) => T,
): OptionalList<T> {
  const record = asRecord(raw, path);
  const rawItems = asArray(record.items, `${path}.items`);
  if (rawItems.length > max) {
    fail(`${path}.items`, `最多 ${max} 条。`);
  }
  const items = rawItems.map((item, index) =>
    parseItem(item, `${path}.items[${index}]`),
  );
  const status = asFieldStatus(record.status, `${path}.status`);

  if (status === "set" && items.length === 0) {
    fail(path, "status 为 set 时 items 不能为空。");
  }
  if (status !== "set" && items.length > 0) {
    fail(path, "status 不是 set 时 items 必须为空。");
  }
  return { items, status };
}

function parseWorldMeta(
  raw: unknown,
  path: string,
  options: { allowIncomplete: boolean },
): WorldMeta {
  const record = asRecord(raw, path);
  return {
    name: asOptionalText(record.name, `${path}.name`, WORLD_LIMITS.worldName),
    tone: asOptionalChoice(
      record.tone,
      `${path}.tone`,
      TONES.map((tone) => tone.value),
    ),
    harshness: asOptionalChoice(
      record.harshness,
      `${path}.harshness`,
      HARSHNESS_LEVELS.map((level) => level.value),
    ),
    rules: asOptionalList(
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
    identity: asOptionalText(record.identity, `${path}.identity`, WORLD_LIMITS.identity),
    wants: asOptionalText(record.wants, `${path}.wants`, WORLD_LIMITS.wants),
    fears: asOptionalText(record.fears, `${path}.fears`, WORLD_LIMITS.fears),
    knows: asOptionalText(record.knows, `${path}.knows`, WORLD_LIMITS.knows),
    savesEffort: asOptionalText(
      record.savesEffort,
      `${path}.savesEffort`,
      WORLD_LIMITS.savesEffort,
    ),
    body: asOptionalText(record.body, `${path}.body`, WORLD_LIMITS.body),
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
    tension: asOptionalText(
      record.tension,
      `${path}.tension`,
      WORLD_LIMITS.tension,
    ),
    debt: asOptionalText(record.debt, `${path}.debt`, WORLD_LIMITS.debt),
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
 * - world 的每个可选字段都带三态；tone / harshness 只接受枚举值；
 * - characters 最多 6 个、id 唯一，字段上限生效；
 * - relationships 最多 4 条、id 唯一，两端都指向存在的人物且互不相同；
 * - 可选字段的 status 与内容一致：set 才有值，空值只能是 unset 或 delegate。
 *
 * `allowIncomplete` 只给草稿读取用：允许必填项与人物暂时为空，
 * 但类型、三态、唯一性、引用与上限仍然全部校验。成品读取必须使用默认的严格模式。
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

  const relationships = asOptionalList(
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
