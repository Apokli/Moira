export type Tone = "cold" | "warm" | "danger" | "absurd" | "restrained";

export type RelationshipKind =
  | "opposed"
  | "dependent"
  | "shared-secret"
  | "old-acquaintance";

export interface WorldMeta {
  name: string;
  premise: string;
  tone: Tone;
  rules: string[];
}

export interface Character {
  id: string;
  name: string;
  position: string;
  wants: string;
  fears: string;
  secret: string;
  body: string;
}

export interface Relationship {
  id: string;
  fromId: string;
  toId: string;
  kind: RelationshipKind;
  tension: string;
}

export interface WorldBible {
  version: 1;
  id: string;
  createdAt: string;
  updatedAt: string;
  world: WorldMeta;
  characters: Character[];
  relationships: Relationship[];
}

/** 向导的四个步骤。 */
export type StepNumber = 1 | 2 | 3 | 4;

/** 所有上限集中在这里，表单与解析器共用，避免两处各写一份。 */
export const WORLD_LIMITS = {
  worldName: 40,
  premise: 200,
  rules: 3,
  rule: 80,
  characters: 6,
  characterName: 20,
  position: 40,
  wants: 120,
  fears: 120,
  secret: 120,
  body: 120,
  relationships: 4,
  tension: 120,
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

/** 校验失败时抛出带中文说明的 Error，风格与 lib/story.ts 的 parseStory 一致。 */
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

function asTone(value: unknown, path: string): Tone {
  if (
    typeof value !== "string" ||
    !TONES.some((tone) => tone.value === value)
  ) {
    fail(
      path,
      '必须是 "cold" / "warm" / "danger" / "absurd" / "restrained" 之一。',
    );
  }
  return value as Tone;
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
  const name = asString(record.name, `${path}.name`, {
    allowEmpty: options.allowIncomplete,
    max: WORLD_LIMITS.worldName,
  });
  const premise = asString(record.premise, `${path}.premise`, {
    allowEmpty: options.allowIncomplete,
    max: WORLD_LIMITS.premise,
  });
  const tone = asTone(record.tone, `${path}.tone`);

  const rawRules = asArray(record.rules, `${path}.rules`);
  if (rawRules.length > WORLD_LIMITS.rules) {
    fail(`${path}.rules`, `最多 ${WORLD_LIMITS.rules} 条。`);
  }
  const rules = rawRules.map((rule, index) =>
    asString(rule, `${path}.rules[${index}]`, {
      allowEmpty: options.allowIncomplete,
      max: WORLD_LIMITS.rule,
    }),
  );

  return { name, premise, tone, rules };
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
    position: asString(record.position, `${path}.position`, {
      allowEmpty: true,
      max: WORLD_LIMITS.position,
    }),
    wants: asString(record.wants, `${path}.wants`, {
      allowEmpty: true,
      max: WORLD_LIMITS.wants,
    }),
    fears: asString(record.fears, `${path}.fears`, {
      allowEmpty: true,
      max: WORLD_LIMITS.fears,
    }),
    secret: asString(record.secret, `${path}.secret`, {
      allowEmpty: true,
      max: WORLD_LIMITS.secret,
    }),
    body: asString(record.body, `${path}.body`, {
      allowEmpty: true,
      max: WORLD_LIMITS.body,
    }),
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
    tension: asString(record.tension, `${path}.tension`, {
      allowEmpty: true,
      max: WORLD_LIMITS.tension,
    }),
  };
}

/**
 * 把任意 JSON 收窄为 WorldBible。逐项校验类型，并校验：
 * - version 必须是 1，id / createdAt / updatedAt 存在且时间可解析；
 * - world 的 name / premise 有长度上限，tone 只能是五种基调之一，rules 最多 3 条；
 * - characters 最多 6 个、id 唯一，名字等字段有长度上限；
 * - relationships 最多 4 条、id 唯一，fromId / toId 指向存在的人物且互不相同；
 * - 每条规则的字符数不超过上限。
 *
 * `allowIncomplete` 只给草稿读取用：允许名字、前提和规则暂时为空，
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

  const rawRelationships = asArray(root.relationships, "relationships");
  if (rawRelationships.length > WORLD_LIMITS.relationships) {
    fail("relationships", `最多 ${WORLD_LIMITS.relationships} 条。`);
  }

  const relationshipIds = new Set<string>();
  const relationships = rawRelationships.map((rawRelationship, index) => {
    const path = `relationships[${index}]`;
    const relationship = parseRelationship(rawRelationship, path, characterIds);
    if (relationshipIds.has(relationship.id)) {
      fail(
        `${path}.id`,
        `与其他关系重复，关系 id "${relationship.id}" 必须唯一。`,
      );
    }
    relationshipIds.add(relationship.id);
    return relationship;
  });

  return {
    version: 1,
    id,
    createdAt,
    updatedAt,
    world,
    characters,
    relationships,
  };
}
