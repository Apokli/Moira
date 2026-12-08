import {
  WORLD_LIMITS,
  type Character,
  type FieldStatus,
  type WorldBible,
} from "@/lib/world";

/** 建议只能落在这些具体字段上；不接受「整体重写」。 */
export type AdviceTarget =
  | { kind: "oneline" }
  | { kind: "firstScene" }
  | { kind: "worldName" }
  | { kind: "worldRule"; index: number }
  | {
      kind: "character";
      characterId: string;
      field:
        | "identity"
        | "wants"
        | "fears"
        | "knows"
        | "savesEffort"
        | "body";
    }
  | {
      kind: "relationship";
      relationshipId: string;
      field: "tension" | "debt";
    };

export type CharacterAdviceField =
  | "identity"
  | "wants"
  | "fears"
  | "knows"
  | "savesEffort"
  | "body";

export type RelationshipAdviceField = "tension" | "debt";

export interface Advice {
  /** 用于 React key；解析时按 target 字符串 + 序号生成。 */
  id: string;
  target: AdviceTarget;
  /** 玩家原句片段；「未定」字段为空字符串。 */
  quote: string;
  /** 一句话，为什么这么改。 */
  why: string;
  /** 可直接替换进去的文字。 */
  proposal: string;
}

export interface ResolvedAdviceField {
  wire: string;
  label: string;
  value: string;
  status: FieldStatus;
}

const CHARACTER_FIELDS: ReadonlyArray<{
  field: CharacterAdviceField;
  label: string;
  limit: number;
}> = [
  { field: "identity", label: "谁、多大、干什么", limit: WORLD_LIMITS.identity },
  { field: "wants", label: "想要什么", limit: WORLD_LIMITS.wants },
  { field: "fears", label: "害怕什么", limit: WORLD_LIMITS.fears },
  { field: "knows", label: "知道什么", limit: WORLD_LIMITS.knows },
  { field: "savesEffort", label: "怎么省力", limit: WORLD_LIMITS.savesEffort },
  { field: "body", label: "外形或身体的一句话", limit: WORLD_LIMITS.body },
];

const CHARACTER_FIELD_LABELS: Record<CharacterAdviceField, string> =
  Object.fromEntries(
    CHARACTER_FIELDS.map(({ field, label }) => [field, label]),
  ) as Record<CharacterAdviceField, string>;

const RELATIONSHIP_FIELD_LABELS: Record<RelationshipAdviceField, string> = {
  tension: "一句张力",
  debt: "谁欠谁",
};

const CHARACTER_FIELD_SET = new Set<string>(
  CHARACTER_FIELDS.map(({ field }) => field),
);

/** 把 target 写成线上紧凑字符串，模型只负责照抄。 */
export function formatAdviceTarget(target: AdviceTarget): string {
  switch (target.kind) {
    case "oneline":
      return "oneline";
    case "firstScene":
      return "firstScene";
    case "worldName":
      return "world.name";
    case "worldRule":
      return `world.rules[${target.index}]`;
    case "character":
      return `character:${target.characterId}:${target.field}`;
    case "relationship":
      return `relationship:${target.relationshipId}:${target.field}`;
  }
}

/** 解析线上 target 字符串；任何不认识的写法都返回 null，由调用方丢弃。 */
export function parseAdviceTarget(raw: string): AdviceTarget | null {
  const text = raw.trim();
  if (text === "oneline") {
    return { kind: "oneline" };
  }
  if (text === "firstScene") {
    return { kind: "firstScene" };
  }
  if (text === "world.name") {
    return { kind: "worldName" };
  }

  const rule = /^world\.rules\[(\d+)\]$/.exec(text);
  if (rule) {
    return { kind: "worldRule", index: Number(rule[1]) };
  }

  const character = /^character:(.+):([A-Za-z]+)$/.exec(text);
  if (character && CHARACTER_FIELD_SET.has(character[2])) {
    return {
      kind: "character",
      characterId: character[1],
      field: character[2] as CharacterAdviceField,
    };
  }

  const relationship = /^relationship:(.+):(tension|debt)$/.exec(text);
  if (relationship) {
    return {
      kind: "relationship",
      relationshipId: relationship[1],
      field: relationship[2] as RelationshipAdviceField,
    };
  }

  return null;
}

/** 该字段的写入上限；与 WORLD_LIMITS 同源，不另设一套数字。 */
export function adviceLimitFor(target: AdviceTarget): number {
  switch (target.kind) {
    case "oneline":
      return WORLD_LIMITS.oneline;
    case "firstScene":
      return WORLD_LIMITS.firstScene;
    case "worldName":
      return WORLD_LIMITS.worldName;
    case "worldRule":
      return WORLD_LIMITS.rule;
    case "character":
      return WORLD_LIMITS[target.field];
    case "relationship":
      return WORLD_LIMITS[target.field];
  }
}

function displayName(character: Character, index: number): string {
  const name = character.name.trim();
  if (name !== "") {
    return name;
  }
  return index === 0 ? "主角" : `人物 ${index + 1}`;
}

/**
 * 把 target 落到当前 bible 上。字段不存在（人物/关系已删除、规则下标越界）
 * 时返回 null；调用方据此丢弃建议或忽略写入。
 */
export function resolveAdviceTarget(
  target: AdviceTarget,
  bible: WorldBible,
): ResolvedAdviceField | null {
  switch (target.kind) {
    case "oneline":
      return {
        wire: formatAdviceTarget(target),
        label: "一句话设定",
        value: bible.oneline,
        status: bible.oneline.trim() === "" ? "unset" : "set",
      };
    case "firstScene":
      return {
        wire: formatAdviceTarget(target),
        label: "第一个场景",
        value: bible.firstScene,
        status: bible.firstScene.trim() === "" ? "unset" : "set",
      };
    case "worldName":
      return {
        wire: formatAdviceTarget(target),
        label: "世界 · 名字",
        value: bible.world.name.value,
        status: bible.world.name.status,
      };
    case "worldRule": {
      if (target.index === bible.world.rules.items.length) {
        if (bible.world.rules.items.length >= WORLD_LIMITS.rules) {
          return null;
        }
        return {
          wire: formatAdviceTarget(target),
          label: "世界 · 规则（新增）",
          value: "",
          status: "unset",
        };
      }
      const rule = bible.world.rules.items[target.index];
      if (rule === undefined) {
        return null;
      }
      return {
        wire: formatAdviceTarget(target),
        label: `世界 · 规则 ${target.index + 1}`,
        value: rule,
        status: rule.trim() === "" ? bible.world.rules.status : "set",
      };
    }
    case "character": {
      const index = bible.characters.findIndex(
        (character) => character.id === target.characterId,
      );
      if (index < 0) {
        return null;
      }
      const character = bible.characters[index];
      return {
        wire: formatAdviceTarget(target),
        label: `${displayName(character, index)} · ${CHARACTER_FIELD_LABELS[target.field]}`,
        value: character[target.field].value,
        status: character[target.field].status,
      };
    }
    case "relationship": {
      const relationship = bible.relationships.items.find(
        (item) => item.id === target.relationshipId,
      );
      if (!relationship) {
        return null;
      }
      const fromIndex = bible.characters.findIndex(
        (character) => character.id === relationship.fromId,
      );
      const toIndex = bible.characters.findIndex(
        (character) => character.id === relationship.toId,
      );
      const from = fromIndex >= 0 ? displayName(bible.characters[fromIndex], fromIndex) : "甲";
      const to = toIndex >= 0 ? displayName(bible.characters[toIndex], toIndex) : "乙";
      return {
        wire: formatAdviceTarget(target),
        label: `${from} × ${to} · ${RELATIONSHIP_FIELD_LABELS[target.field]}`,
        value: relationship[target.field].value,
        status: relationship[target.field].status,
      };
    }
  }
}

/** 按当前 bible 列出所有实际存在的 target，交给模型照抄。 */
export function listAdviceTargets(bible: WorldBible): AdviceTarget[] {
  const targets: AdviceTarget[] = [
    { kind: "oneline" },
    { kind: "firstScene" },
    { kind: "worldName" },
  ];

  bible.world.rules.items.forEach((_rule, index) => {
    targets.push({ kind: "worldRule", index });
  });
  if (bible.world.rules.items.length < WORLD_LIMITS.rules) {
    targets.push({ kind: "worldRule", index: bible.world.rules.items.length });
  }

  bible.characters.forEach((character) => {
    for (const { field } of CHARACTER_FIELDS) {
      targets.push({
        kind: "character",
        characterId: character.id,
        field,
      });
    }
  });

  bible.relationships.items.forEach((relationship) => {
    targets.push({
      kind: "relationship",
      relationshipId: relationship.id,
      field: "tension",
    });
    targets.push({
      kind: "relationship",
      relationshipId: relationship.id,
      field: "debt",
    });
  });

  return targets;
}

/**
 * 引用必须来自玩家的原句：字段未填时强制为空；
 * 模型把原句改写了就退回该字段当前内容；超过 120 字截断。
 */
function normalizeQuote(rawQuote: unknown, field: ResolvedAdviceField): string {
  if (field.value.trim() === "") {
    return "";
  }
  const quote = typeof rawQuote === "string" ? rawQuote.trim() : "";
  if (quote !== "" && field.value.includes(quote)) {
    return quote.slice(0, 120);
  }
  return field.value.trim().slice(0, 120);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function fail(reason: string): never {
  throw new Error(`故事数据校验失败：${reason}`);
}

/**
 * 逐条校验模型输出。任何一条有问题只丢弃这一条，不整体失败；
 * 全部被丢弃时抛出「故事数据校验失败」，交给重试逻辑。
 */
export function parseAdvice(raw: unknown, bible: WorldBible): Advice[] {
  const root = asRecord(raw);
  if (!root || !Array.isArray(root.suggestions)) {
    fail("建议必须是包含 suggestions 数组的 JSON 对象。");
  }

  const suggestions = root.suggestions as unknown[];
  const advice: Advice[] = [];

  suggestions.forEach((item, index) => {
    if (advice.length >= 5) {
      return;
    }
    const record = asRecord(item);
    if (!record) {
      return;
    }
    if (typeof record.target !== "string") {
      return;
    }

    const target = parseAdviceTarget(record.target);
    if (!target) {
      return;
    }
    const field = resolveAdviceTarget(target, bible);
    if (!field) {
      return;
    }

    if (typeof record.proposal !== "string") {
      return;
    }
    const proposal = record.proposal.trim();
    if (proposal === "" || proposal.length > adviceLimitFor(target)) {
      return;
    }
    // 世界名字会直接显示在播放页书名下方：只要像句子/解释/规则就丢弃。
    if (
      target.kind === "worldName" &&
      (proposal.length > 12 || /[。！？；：]/.test(proposal))
    ) {
      return;
    }

    const why =
      typeof record.why === "string" ? record.why.trim().slice(0, 60) : "";

    advice.push({
      id: `${formatAdviceTarget(target)}#${index}`,
      target,
      quote: normalizeQuote(record.quote, field),
      why,
      proposal,
    });
  });

  if (advice.length === 0) {
    fail(`没有一条建议通过校验（共收到 ${suggestions.length} 条）。`);
  }

  return advice;
}
