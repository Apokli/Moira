import { STORY_ENDING_ALLOWED } from "@/lib/story-ending-policy";
import { parseWorldBible, type WorldBible } from "@/lib/world";

/** 一个回合里人物的当下状态；id 必须指向 bible 里已有的人物。 */
export interface LedgerCast {
  id: string;
  at: string;
  doing: string;
  wantsNow: string;
  knows: string[];
  owes: string[];
  condition: string;
}

/** 被剧情用过的世界规则与代价。 */
export interface LedgerRule {
  rule: string;
  cost: string;
  turn: number;
}

/**
 * 账本：facts、open、rules 只增不改；knows / owes 是「此刻仍然成立」的快照，
 * 每回合整份重写；open_done 把已经收束的线头从 open 里移走。
 */
export interface Ledger {
  place: string;
  time: string;
  cast: LedgerCast[];
  facts: string[];
  rules: LedgerRule[];
  open: string[];
  /** 已完成的回合数；开场为 0。 */
  turn: number;
}

/** v2：一个人物自己的记忆。只有她自己的那一次调用能写。 */
export interface Mind {
  /** 最近一拍的处境情绪，≤40 字。 */
  mood: string;
  /** 她怎么看主角，≤3。 */
  view: string[];
  /** 她知道、会影响她行动的事，≤5。 */
  knows: string[];
  /** 她欠谁的 / 谁欠她的，≤4。 */
  owes: string[];
  /** 她自己的处境，≤3。 */
  state: string[];
  /** 她下一步想要什么，≤2。 */
  wanted: string[];
  /** 外人看得见的一句处境；导演可用来判断她在哪。 */
  whereabouts: string;
  /** 她上次被更新时的 clockMinutes，整数。 */
  lastSeen: number;
}

/** v2：场景时钟上会自己往前走的外部事件。 */
export interface ClockItem {
  when: string;
  what: string;
}

/** 玩家已经递向在场人物、但对方还没接过的物件；下一拍仍可被同一人接过。 */
export interface PendingHandoff {
  fact: string;
  object: string;
  recipient: string;
  recipientName: string;
  /** 玩家带着不止一件能对上泛称的东西；这种交接不能确认。 */
  ambiguous?: boolean;
}

/** v2 账本：只存场面、时钟和每个人自己的记忆。 */
export interface LedgerV2 {
  place: string;
  time: string;
  /** 从开场到现在的分钟数，整数、单调不减；time 仍是给人看的文字。 */
  clockMinutes: number;
  present: string[];
  /** 上一拍结束时观众已经看到的姿态和道具归属；只写可见事实。 */
  stage: string[];
  /** 已经递出、还没被接过的交接；旧存档没有这一项。 */
  pendingHandoffs?: PendingHandoff[];
  /** 上回说到，≤3 句。 */
  recap: string[];
  clock: ClockItem[];
  minds: Record<string, Mind>;
  /**
   * 玩家写给当前这一场戏的指导（「导演：」那一行）。
   * 只是给导演/人物/执笔的场外排法，不是剧情、台词或主角动作；
   * 换场或快进后清空。旧存档没有这一项。
   */
  direction?: string;
}

/** 这一拍某个人物自己已经结算的一步；旧会话没有这一项。 */
export interface BeatStep {
  action: string;
  line: string;
  boundary: boolean;
  /** 这一步主动接过玩家递来的东西时，写清接过的东西；旧会话没有这一项。 */
  receives?: string;
  /** 这一步真的用到玩家手里/刚递来的东西时，写清物件名；旧会话没有这一项。 */
  uses?: string;
}

/** 这一拍某个人物自己的想法；记忆在账本 minds 里。 */
export interface BeatThought {
  mood: string;
  want: string;
  action: string;
  line: string;
  silent: string;
  did: string;
  /** 这一拍主动接过玩家递来的东西时，写清接过的东西；旧会话没有这一项。 */
  receives?: string;
  /** 这一拍真的用到玩家手里/刚递来的东西时，写清物件名；旧会话没有这一项。 */
  uses?: string;
  /** 这一拍已结算的连续步骤；旧会话和旧输出没有这一项。 */
  steps?: BeatStep[];
  /**
   * 这一拍由托管续写里的 AI 主角产生。它说明动作/台词不是玩家原文，
   * 只用于托管场景的展示、撤回与连续性；旧会话和普通人物没有这一项。
   */
  origin?: "ai";
}

export interface SessionScene {
  id: string;
  paragraphs: string[];
  /** 玩家这一回合写下的动作；开场那场没有，旧会话也可能没有。 */
  action?: string;
  /** 这一场结束后的账本快照；旧会话可能没有。 */
  ledger?: LedgerV2;
  /** 给下一回合输入框的方向提示；旧会话可能没有。 */
  hint?: string;
  /** 这一场是「快进到下一个场景」生成的；旧会话没有这个字段。 */
  advance?: boolean;
  /**
   * 这一场是「托管续写」生成的：没有玩家动作，也不是快进。
   * 只用于展示、撤回和连续性判断；旧会话没有这个字段，也不会自动恢复托管。
   */
  auto?: boolean;
  /** 这一回合玩家新写下的场景指导；只用于撤回时还原，不进入正文。 */
  direction?: string;
  /** 这一拍在场人物的想法，只读展示用。 */
  thoughts?: Record<string, BeatThought>;
}

export interface GameSession {
  version: 2;
  bible: WorldBible;
  ledger: LedgerV2;
  /** 开场那一刻的账本快照；撤回第一回合时回到这里。 */
  initialLedger: LedgerV2;
  /** scenes[0] 是开场，后面每回合一条。 */
  scenes: SessionScene[];
  ended: boolean;
  endingReason?: string;
  createdAt: string;
  updatedAt: string;
}

/** lastScenes 给玩家动作加的行首标记；回合接口裁剪 recent 时靠它保住这一行。 */
export const PLAYER_ACTION_PREFIX = "【玩家这一回合的动作】";

export const SESSION_LIMITS = {
  turns: 60,
  turnParagraphs: 5,
  paragraphChars: 400,
  recentChars: 2600,
  entryChars: 80,
  facts: 120,
  open: 5,
  knows: 12,
  owes: 8,
  rules: 24,
  inputChars: 200,
  /** 场景指导沿用玩家输入上限，不另开更大的口子。 */
  directionChars: 200,
  cast: 8,
  hint: 90,
  mindEntry: 30,
  mindMood: 40,
  mindView: 3,
  mindKnows: 5,
  mindOwes: 4,
  mindState: 3,
  mindWanted: 2,
  whereabouts: 30,
  stage: 8,
  stageEntry: 90,
  pendingHandoffs: 4,
  recap: 3,
  clock: 3,
} as const;

/** 模型每回合返回的增量；mergeLedger 负责把它合进旧账本。 */
export interface LedgerCastUpdate {
  id: string;
  at?: string;
  doing?: string;
  wantsNow?: string;
  /** 此刻仍然成立的信息；给了就整份替换，旧条目不再保留。 */
  knows?: string[];
  /** 此刻仍然欠着或被欠的；给了就整份替换。 */
  owes?: string[];
  /** 旧会话/旧客户端仍可能只给增量，继续按追加合并。 */
  knows_add?: string[];
  owes_add?: string[];
  condition?: string;
}

export interface LedgerUpdate {
  place?: string;
  time?: string;
  cast?: LedgerCastUpdate[];
  facts_add?: string[];
  rules_used_add?: Array<{ rule: string; cost: string }>;
  open_add?: string[];
  open_done?: string[];
  owes_done?: string[];
}

const SESSION_KEY = "moira.session.v2";
/** v1 的旧键不再读取；读不到 v2 时顺手清掉，不做迁移、不提示。 */
const LEGACY_SESSION_KEY = "moira.session.v1";
const VALIDATION_PREFIX = "会话数据校验失败";

/** 账本快照必须是深拷贝，不能让两份会话互相改到。 */
export function cloneLedger(ledger: Ledger): Ledger {
  return JSON.parse(JSON.stringify(ledger)) as Ledger;
}

/** v2 账本快照同样深拷贝。 */
export function cloneLedgerV2(ledger: LedgerV2): LedgerV2 {
  return JSON.parse(JSON.stringify(ledger)) as LedgerV2;
}

export type SessionLoadResult =
  | { status: "ready"; session: GameSession }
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

function fail(path: string, reason: string): never {
  throw new Error(`${VALIDATION_PREFIX}：${path} ${reason}`);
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

function readString(
  value: unknown,
  path: string,
  options: { allowEmpty?: boolean; max?: number } = {},
): string {
  if (typeof value !== "string") {
    fail(path, "必须是字符串。");
  }
  const text = value.trim();
  if (options.allowEmpty !== true && text === "") {
    fail(path, "不能是空字符串。");
  }
  const max = options.max ?? SESSION_LIMITS.entryChars;
  return text.length > max ? text.slice(0, max) : text;
}

function asTimestamp(value: unknown, path: string): string {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    Number.isNaN(Date.parse(value))
  ) {
    fail(path, "必须是可解析的时间字符串。");
  }
  return value;
}

/** hint 只是输入框提示：缺失或空按缺失处理；超长按标点截断，绝不因此判失败。 */
const HINT_ENDINGS = ["。", "，", "；", "、", "——"] as const;

export function truncateHint(text: string): string {
  if (text.length <= SESSION_LIMITS.hint) {
    return text;
  }
  const head = text.slice(0, SESSION_LIMITS.hint);
  let cut = -1;
  for (const mark of HINT_ENDINGS) {
    const index = head.lastIndexOf(mark);
    if (index >= 0) {
      cut = Math.max(cut, index + mark.length);
    }
  }
  return cut > 0 ? head.slice(0, cut) : head;
}

function readHint(raw: unknown): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const text = raw.trim();
  if (text === "") {
    return undefined;
  }
  return truncateHint(text);
}

function readStringList(
  raw: unknown,
  path: string,
  maxCount: number,
  options: { keep?: "first" | "last" } = {},
): string[] {
  const items = asArray(raw, path);
  const result: string[] = [];
  const keepLast = options.keep === "last";
  const start = keepLast ? Math.max(0, items.length - maxCount) : 0;
  for (let index = start; index < items.length; index += 1) {
    if (!keepLast && result.length >= maxCount) {
      break;
    }
    const text = readString(items[index], `${path}[${index}]`);
    if (!result.includes(text)) {
      result.push(text);
    }
  }
  return result;
}

function readOptionalStringList(
  raw: unknown,
  path: string,
  maxCount: number,
): string[] | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  return readStringList(raw, path, maxCount);
}

function readCastMembers(
  raw: unknown,
  path: string,
  bible: WorldBible,
  options: { dropUnknown: boolean },
): LedgerCast[] {
  const items = asArray(raw, path);
  const knownIds = new Set(bible.characters.map((character) => character.id));
  const result: LedgerCast[] = [];

  for (const [index, item] of items.entries()) {
    if (result.length >= SESSION_LIMITS.cast) {
      break;
    }
    const memberPath = `${path}[${index}]`;
    const record = asRecord(item, memberPath);
    const id = readString(record.id, `${memberPath}.id`);
    if (!knownIds.has(id)) {
      if (options.dropUnknown) {
        continue;
      }
      fail(`${memberPath}.id`, `必须引用设定里已有的人物 id。`);
    }
    if (result.some((member) => member.id === id)) {
      continue;
    }
    result.push({
      id,
      at: readString(record.at ?? "", `${memberPath}.at`, {
        allowEmpty: true,
      }),
      doing: readString(record.doing ?? "", `${memberPath}.doing`, {
        allowEmpty: true,
      }),
      wantsNow: readString(record.wantsNow ?? "", `${memberPath}.wantsNow`, {
        allowEmpty: true,
      }),
      knows:
        record.knows === undefined
          ? []
          : readStringList(
              record.knows,
              `${memberPath}.knows`,
              SESSION_LIMITS.knows,
            ),
      owes:
        record.owes === undefined
          ? []
          : readStringList(record.owes, `${memberPath}.owes`, SESSION_LIMITS.owes),
      condition: readString(record.condition ?? "", `${memberPath}.condition`, {
        allowEmpty: true,
      }),
    });
  }

  return result;
}

function readRules(raw: unknown, path: string, turn: number): LedgerRule[] {
  const items = asArray(raw, path);
  const result: LedgerRule[] = [];
  for (const [index, item] of items.entries()) {
    if (result.length >= SESSION_LIMITS.rules) {
      break;
    }
    const itemPath = `${path}[${index}]`;
    const record = asRecord(item, itemPath);
    const ruleTurn = record.turn;
    if (
      typeof ruleTurn !== "number" ||
      !Number.isInteger(ruleTurn) ||
      ruleTurn < 1 ||
      ruleTurn > turn
    ) {
      fail(`${itemPath}.turn`, "必须是已经发生过的回合数。");
    }
    result.push({
      rule: readString(record.rule, `${itemPath}.rule`),
      cost: readString(record.cost ?? "", `${itemPath}.cost`, {
        allowEmpty: true,
      }),
      turn: ruleTurn,
    });
  }
  return result;
}

/** 严格读取账本；未知人物的 id 判非法，供存储与请求体校验用。 */
export function parseLedger(raw: unknown, bible: WorldBible): Ledger {
  const record = asRecord(raw, "ledger");
  const turn = record.turn;
  if (
    typeof turn !== "number" ||
    !Number.isInteger(turn) ||
    turn < 0 ||
    turn > SESSION_LIMITS.turns
  ) {
    fail("ledger.turn", `必须是 0 到 ${SESSION_LIMITS.turns} 之间的整数。`);
  }

  return {
    place: readString(record.place ?? "", "ledger.place", {
      allowEmpty: true,
    }),
    time: readString(record.time ?? "", "ledger.time", { allowEmpty: true }),
    cast: readCastMembers(record.cast ?? [], "ledger.cast", bible, {
      dropUnknown: false,
    }),
    facts:
      record.facts === undefined
        ? []
        : readStringList(record.facts, "ledger.facts", SESSION_LIMITS.facts),
    rules:
      record.rules === undefined
        ? []
        : readRules(record.rules, "ledger.rules", turn),
    open:
      record.open === undefined
        ? []
        : readStringList(record.open, "ledger.open", SESSION_LIMITS.open, {
            keep: "last",
          }),
    turn,
  };
}

/** 开场账本没有 rules，turn 固定为 0；模型偶尔写出的路人 id 直接丢掉。 */
export function parseOpeningLedger(raw: unknown, bible: WorldBible): Ledger {
  const record = asRecord(raw, "ledger");
  return {
    place: readString(record.place ?? "", "ledger.place", {
      allowEmpty: true,
    }),
    time: readString(record.time ?? "", "ledger.time", { allowEmpty: true }),
    cast: readCastMembers(record.cast ?? [], "ledger.cast", bible, {
      dropUnknown: true,
    }),
    facts:
      record.facts === undefined
        ? []
        : readStringList(record.facts, "ledger.facts", SESSION_LIMITS.facts),
    rules: [],
    open:
      record.open === undefined
        ? []
        : readStringList(record.open, "ledger.open", SESSION_LIMITS.open, {
            keep: "last",
          }),
    turn: 0,
  };
}

/** 故事时钟：只收非负整数，坏值按 0 处理。 */
function readClockMinutes(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.floor(value));
}

/** 读一份人物记忆；数组逐条裁剪到 30 字，超过上限的丢掉。 */
export function parseMind(raw: unknown, path = "mind"): Mind {
  const record = asRecord(raw, path);
  const readList = (value: unknown, field: string, max: number): string[] => {
    if (value === undefined || value === null) {
      return [];
    }
    const items = asArray(value, `${path}.${field}`);
    const result: string[] = [];
    for (const item of items) {
      if (result.length >= max) {
        break;
      }
      if (typeof item !== "string") {
        continue;
      }
      const text = item.trim().slice(0, SESSION_LIMITS.mindEntry);
      if (text !== "" && !result.includes(text)) {
        result.push(text);
      }
    }
    return result;
  };
  return {
    mood:
      typeof record.mood === "string"
        ? record.mood.trim().slice(0, SESSION_LIMITS.mindMood)
        : "",
    view: readList(record.view, "view", SESSION_LIMITS.mindView),
    knows: readList(record.knows, "knows", SESSION_LIMITS.mindKnows),
    owes: readList(record.owes, "owes", SESSION_LIMITS.mindOwes),
    state: readList(record.state, "state", SESSION_LIMITS.mindState),
    wanted: readList(record.wanted, "wanted", SESSION_LIMITS.mindWanted),
    lastSeen: readClockMinutes(record.lastSeen),
    whereabouts:
      typeof record.whereabouts === "string"
        ? record.whereabouts.trim().slice(0, SESSION_LIMITS.whereabouts)
        : "",
  };
}

/** 读取 v2 账本；未知人物 id 丢弃，人物记忆按上限裁剪。 */
export function parseLedgerV2(raw: unknown, bible: WorldBible): LedgerV2 {
  const record = asRecord(raw, "ledger");
  const knownIds = new Set(bible.characters.map((character) => character.id));

  const present: string[] = [];
  const rawPresent =
    record.present === undefined ? [] : asArray(record.present, "ledger.present");
  for (const item of rawPresent) {
    if (present.length >= SESSION_LIMITS.cast) {
      break;
    }
    if (typeof item !== "string") {
      continue;
    }
    const id = item.trim();
    const resolved = knownIds.has(id)
      ? id
      : bible.characters.find((character) => character.name.trim() === id)?.id;
    if (resolved !== undefined && !present.includes(resolved)) {
      present.push(resolved);
    }
  }

  const recap =
    record.recap === undefined
      ? []
      : readStringList(record.recap, "ledger.recap", SESSION_LIMITS.recap);

  // 旧 v2 存档没有 stage；缺省为空，不做迁移。
  const stage: string[] = [];
  if (record.stage !== undefined && record.stage !== null) {
    for (const item of asArray(record.stage, "ledger.stage")) {
      if (stage.length >= SESSION_LIMITS.stage) {
        break;
      }
      if (typeof item !== "string") {
        continue;
      }
      const text = item
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, SESSION_LIMITS.stageEntry);
      if (text !== "" && !stage.includes(text)) {
        stage.push(text);
      }
    }
  }

  // 旧 v2 存档没有待接交接；坏条目直接丢掉，不拖垮整份账本。
  const pendingHandoffs: PendingHandoff[] = [];
  if (
    record.pendingHandoffs !== undefined &&
    record.pendingHandoffs !== null &&
    Array.isArray(record.pendingHandoffs)
  ) {
    for (const item of record.pendingHandoffs) {
      if (pendingHandoffs.length >= SESSION_LIMITS.pendingHandoffs) {
        break;
      }
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        continue;
      }
      const entry = item as Record<string, unknown>;
      const fact =
        typeof entry.fact === "string"
          ? entry.fact.trim().slice(0, SESSION_LIMITS.stageEntry)
          : "";
      const object =
        typeof entry.object === "string"
          ? entry.object.trim().slice(0, SESSION_LIMITS.stageEntry)
          : "";
      const rawRecipient =
        typeof entry.recipient === "string" ? entry.recipient.trim() : "";
      if (fact === "" || object === "" || rawRecipient === "") {
        continue;
      }
      const recipient = knownIds.has(rawRecipient)
        ? rawRecipient
        : bible.characters.find(
            (character) => character.name.trim() === rawRecipient,
          )?.id;
      if (recipient === undefined) {
        continue;
      }
      const character = bible.characters.find(
        (candidate) => candidate.id === recipient,
      );
      if (character === undefined) {
        continue;
      }
      if (
        pendingHandoffs.some(
          (existing) =>
            existing.recipient === recipient &&
            existing.fact === fact &&
            existing.object === object,
        )
      ) {
        continue;
      }
      pendingHandoffs.push({
        fact,
        object,
        recipient,
        recipientName: character.name,
        ...(entry.ambiguous === true ? { ambiguous: true } : {}),
      });
    }
  }

  const clock: ClockItem[] = [];
  const rawClock =
    record.clock === undefined ? [] : asArray(record.clock, "ledger.clock");
  for (const [index, item] of rawClock.entries()) {
    if (clock.length >= SESSION_LIMITS.clock) {
      break;
    }
    const itemPath = `ledger.clock[${index}]`;
    const itemRecord = asRecord(item, itemPath);
    const when = readString(itemRecord.when ?? "", `${itemPath}.when`, {
      allowEmpty: true,
    });
    const what = readString(itemRecord.what ?? "", `${itemPath}.what`, {
      allowEmpty: true,
    });
    if (when !== "" || what !== "") {
      clock.push({ when, what });
    }
  }

  const minds: Record<string, Mind> = {};
  if (record.minds !== undefined && record.minds !== null) {
    const rawMinds = asRecord(record.minds, "ledger.minds");
    for (const [id, value] of Object.entries(rawMinds)) {
      if (!knownIds.has(id)) {
        continue;
      }
      try {
        minds[id] = parseMind(value, `ledger.minds.${id}`);
      } catch {
        // 某个人物的记忆坏了不拖垮整份账本。
      }
    }
  }

  // 旧 v2 存档没有 direction；坏值/超长按缺失或上限处理，不拖垮整份账本。
  const direction =
    typeof record.direction === "string"
      ? record.direction.trim().slice(0, SESSION_LIMITS.directionChars)
      : "";

  return {
    place: readString(record.place ?? "", "ledger.place", {
      allowEmpty: true,
    }),
    time: readString(record.time ?? "", "ledger.time", { allowEmpty: true }),
    clockMinutes: readClockMinutes(record.clockMinutes),
    present,
    stage,
    pendingHandoffs,
    recap,
    clock,
    minds,
    ...(direction === "" ? {} : { direction }),
  };
}

/** v2 开场账本：旧开场提示词给的 cast 直接转成 present，记忆从空开始。 */
export function parseOpeningLedgerV2(raw: unknown, bible: WorldBible): LedgerV2 {
  const legacy = parseOpeningLedger(raw, bible);
  return {
    place: legacy.place,
    time: legacy.time,
    clockMinutes: 0,
    present:
      legacy.cast.length === 0
        ? bible.characters
            .map((character) => character.id)
            .slice(0, SESSION_LIMITS.cast)
        : legacy.cast.map((member) => member.id),
    stage: [],
    pendingHandoffs: [],
    recap: [],
    clock: [],
    minds: {},
  };
}

/**
 * 连续 3 回合没推进的线头：v1 旧账本专用，保留给回退引擎。
 * v2 不再有 open。
 */
export function parseLedgerUpdate(
  raw: unknown,
  bible: WorldBible,
): LedgerUpdate {
  const record = asRecord(raw, "update");
  const update: LedgerUpdate = {};

  if (record.place !== undefined) {
    update.place = readString(record.place, "update.place", {
      allowEmpty: true,
    });
  }
  if (record.time !== undefined) {
    update.time = readString(record.time, "update.time", {
      allowEmpty: true,
    });
  }

  if (record.cast !== undefined) {
    const items = asArray(record.cast, "update.cast");
    const knownIds = new Set(bible.characters.map((character) => character.id));
    const cast: LedgerCastUpdate[] = [];
    for (const [index, item] of items.entries()) {
      if (cast.length >= SESSION_LIMITS.cast) {
        break;
      }
      const memberPath = `update.cast[${index}]`;
      const memberRecord = asRecord(item, memberPath);
      const id = readString(memberRecord.id, `${memberPath}.id`);
      // 模型有时会拿人物名字当 id；先按名字精确匹配救回来，仍匹配不上才丢弃。
      const resolvedId = knownIds.has(id)
        ? id
        : bible.characters.find((character) => character.name.trim() === id)?.id;
      if (resolvedId === undefined) {
        continue;
      }
      const member: LedgerCastUpdate = { id: resolvedId };
      if (memberRecord.at !== undefined) {
        member.at = readString(memberRecord.at, `${memberPath}.at`, {
          allowEmpty: true,
        });
      }
      if (memberRecord.doing !== undefined) {
        member.doing = readString(memberRecord.doing, `${memberPath}.doing`, {
          allowEmpty: true,
        });
      }
      if (memberRecord.wantsNow !== undefined) {
        member.wantsNow = readString(
          memberRecord.wantsNow,
          `${memberPath}.wantsNow`,
          { allowEmpty: true },
        );
      }
      if (memberRecord.condition !== undefined) {
        member.condition = readString(
          memberRecord.condition,
          `${memberPath}.condition`,
          { allowEmpty: true },
        );
      }
      const knows = readOptionalStringList(
        memberRecord.knows,
        `${memberPath}.knows`,
        SESSION_LIMITS.knows,
      );
      if (knows !== undefined) {
        member.knows = knows;
      }
      const owes = readOptionalStringList(
        memberRecord.owes,
        `${memberPath}.owes`,
        SESSION_LIMITS.owes,
      );
      if (owes !== undefined) {
        member.owes = owes;
      }
      const knowsAdd = readOptionalStringList(
        memberRecord.knows_add,
        `${memberPath}.knows_add`,
        SESSION_LIMITS.knows,
      );
      if (knowsAdd !== undefined) {
        member.knows_add = knowsAdd;
      }
      const owesAdd = readOptionalStringList(
        memberRecord.owes_add,
        `${memberPath}.owes_add`,
        SESSION_LIMITS.owes,
      );
      if (owesAdd !== undefined) {
        member.owes_add = owesAdd;
      }
      cast.push(member);
    }
    update.cast = cast;
  }

  const factsAdd = readOptionalStringList(
    record.facts_add,
    "update.facts_add",
    SESSION_LIMITS.facts,
  );
  if (factsAdd !== undefined) {
    update.facts_add = factsAdd;
  }

  const openAdd = readOptionalStringList(
    record.open_add,
    "update.open_add",
    SESSION_LIMITS.open,
  );
  if (openAdd !== undefined) {
    update.open_add = openAdd;
  }

  const openDone = readOptionalStringList(
    record.open_done,
    "update.open_done",
    SESSION_LIMITS.open,
  );
  if (openDone !== undefined) {
    update.open_done = openDone;
  }

  const owesDone = readOptionalStringList(
    record.owes_done,
    "update.owes_done",
    SESSION_LIMITS.owes,
  );
  if (owesDone !== undefined) {
    update.owes_done = owesDone;
  }

  if (record.rules_used_add !== undefined) {
    const items = asArray(record.rules_used_add, "update.rules_used_add");
    const rules: Array<{ rule: string; cost: string }> = [];
    for (const [index, item] of items.entries()) {
      if (rules.length >= SESSION_LIMITS.rules) {
        break;
      }
      const itemPath = `update.rules_used_add[${index}]`;
      const itemRecord = asRecord(item, itemPath);
      rules.push({
        rule: readString(itemRecord.rule, `${itemPath}.rule`),
        cost: readString(itemRecord.cost ?? "", `${itemPath}.cost`, {
          allowEmpty: true,
        }),
      });
    }
    update.rules_used_add = rules;
  }

  return update;
}

/** 模型写的段落：空段丢弃，1–4 段，每段不超过 400 字。 */
export function parseParagraphs(raw: unknown): string[] {
  const items = asArray(raw, "paragraphs");
  const paragraphs: string[] = [];
  for (const [index, item] of items.entries()) {
    if (typeof item !== "string") {
      fail(`paragraphs[${index}]`, "必须是字符串。");
    }
    const text = item.trim();
    if (text === "") {
      continue;
    }
    if (text.length > SESSION_LIMITS.paragraphChars) {
      fail(
        `paragraphs[${index}]`,
        `不能超过 ${SESSION_LIMITS.paragraphChars} 字。`,
      );
    }
    paragraphs.push(text);
  }
  if (paragraphs.length === 0) {
    fail("paragraphs", "至少要有一段。");
  }
  if (paragraphs.length > SESSION_LIMITS.turnParagraphs) {
    fail("paragraphs", `最多 ${SESSION_LIMITS.turnParagraphs} 段。`);
  }
  return paragraphs;
}

export interface TurnOutput {
  paragraphs: string[];
  update: LedgerUpdate;
  ending: string | null;
  hint: string | null;
}

/** 回合正文与账本已经合法、只缺 hint 时抛这个：调用方可以保留这一版内容。 */
export class MissingHintError extends Error {
  readonly paragraphs: string[];
  readonly update: LedgerUpdate;
  readonly ending: string | null;

  constructor(output: Omit<TurnOutput, "hint">) {
    super("会话数据校验失败：缺少 hint，每一回合都必须给出给玩家的方向提示。");
    this.name = "MissingHintError";
    this.paragraphs = output.paragraphs;
    this.update = output.update;
    this.ending = output.ending;
  }
}

/** 校验 /api/turn 的模型输出。 */
export function parseTurnOutput(raw: unknown, bible: WorldBible): TurnOutput {
  const record = asRecord(raw, "回合输出");
  const scene = asRecord(record.scene, "scene");
  const paragraphs = parseParagraphs(scene.paragraphs);
  const update =
    record.update === undefined
      ? {}
      : parseLedgerUpdate(record.update, bible);

  let ending: string | null = null;
  if (
    record.ending !== undefined &&
    record.ending !== null &&
    record.ending !== false
  ) {
    const endingRecord = asRecord(record.ending, "ending");
    const reason = endingRecord.reason;
    if (typeof reason === "string" && reason.trim() !== "") {
      ending = reason.trim().slice(0, SESSION_LIMITS.paragraphChars);
    }
  }

  const hint = readHint(record.hint);
  if (hint === undefined) {
    throw new MissingHintError({ paragraphs, update, ending });
  }

  return { paragraphs, update, ending, hint };
}

/** 校验 /api/generate 的开场输出；账本按 v2 读取。 */
export function parseOpeningOutput(
  raw: unknown,
  bible: WorldBible,
): { paragraphs: string[]; ledger: LedgerV2; hint: string | null } {
  const record = asRecord(raw, "开场输出");
  return {
    paragraphs: parseParagraphs(record.paragraphs),
    ledger: parseOpeningLedgerV2(record.ledger, bible),
    hint: readHint(record.hint) ?? null,
  };
}

/** 某一拍某个人物的想法；坏条目按缺失处理，不拖垮整份会话。 */
function parseThought(raw: unknown, path: string): BeatThought | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  try {
    const record = asRecord(raw, path);
    const field = (key: string): string => {
      const value = record[key];
      return typeof value === "string"
        ? value.trim().slice(0, SESSION_LIMITS.paragraphChars)
        : "";
    };
    const thought: BeatThought = {
      mood: field("mood"),
      want: field("want"),
      action: field("action"),
      line: field("line"),
      silent: field("silent"),
      did: field("did"),
    };
    if (record.origin === "ai") {
      thought.origin = "ai";
    }
    const receives =
      typeof record.receives === "string"
        ? record.receives.trim().slice(0, SESSION_LIMITS.mindEntry)
        : "";
    if (receives !== "") {
      thought.receives = receives;
    }
    const uses =
      typeof record.uses === "string"
        ? record.uses.trim().slice(0, SESSION_LIMITS.mindEntry)
        : "";
    if (uses !== "") {
      thought.uses = uses;
    }
    const rawSteps = record.steps;
    if (Array.isArray(rawSteps)) {
      const steps: BeatStep[] = [];
      for (const item of rawSteps.slice(0, 4)) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) {
          continue;
        }
        const step = item as Record<string, unknown>;
        const action =
          typeof step.action === "string"
            ? step.action.trim().slice(0, 300)
            : "";
        const line =
          typeof step.line === "string"
            ? step.line.trim().slice(0, 300)
            : "";
        if (action === "" && line === "") {
          continue;
        }
        const receives =
          typeof step.receives === "string"
            ? step.receives.trim().slice(0, SESSION_LIMITS.mindEntry)
            : "";
        const uses =
          typeof step.uses === "string"
            ? step.uses.trim().slice(0, SESSION_LIMITS.mindEntry)
            : "";
        steps.push({
          action,
          line,
          boundary: step.boundary === true,
          ...(receives === "" ? {} : { receives }),
          ...(uses === "" ? {} : { uses }),
        });
      }
      if (steps.length > 0) {
        thought.steps = steps;
      }
    }
    return thought;
  } catch {
    return null;
  }
}

/**
 * 严格读取 v2 会话；scenes[0] 是开场，后面每回合一条。
 * version 不是 2 一律判非法，由 loadSession 删掉旧键。
 */
export function parseSession(raw: unknown): GameSession {
  const record = asRecord(raw, "会话");
  if (record.version !== 2) {
    fail("version", "必须是数字 2。");
  }

  const bible = parseWorldBible(record.bible);
  const ledger = parseLedgerV2(record.ledger, bible);

  const rawScenes = asArray(record.scenes, "scenes");
  if (rawScenes.length === 0) {
    fail("scenes", "至少要有一场开场。");
  }
  // v2 没有总回合/总场数上限；长存档照常逐场校验，不能被旧上限判坏后删掉。
  const knownIds = new Set(bible.characters.map((character) => character.id));
  const scenes = rawScenes.map((item, index) => {
    const path = `scenes[${index}]`;
    const sceneRecord = asRecord(item, path);
    const scene: SessionScene = {
      id: readString(sceneRecord.id, `${path}.id`),
      paragraphs: parseParagraphs(sceneRecord.paragraphs),
    };
    if (sceneRecord.action !== undefined && sceneRecord.action !== null) {
      scene.action = readString(sceneRecord.action, `${path}.action`, {
        allowEmpty: true,
        max: SESSION_LIMITS.inputChars,
      });
    }
    // 场景指导只用于撤回时还原输入；旧场景没有这一项。
    if (
      typeof sceneRecord.direction === "string" &&
      sceneRecord.direction.trim() !== ""
    ) {
      scene.direction = sceneRecord.direction
        .trim()
        .slice(0, SESSION_LIMITS.directionChars);
    }
    const hint = readHint(sceneRecord.hint);
    if (hint !== undefined) {
      scene.hint = hint;
    }
    if (sceneRecord.advance === true) {
      scene.advance = true;
    }
    if (sceneRecord.auto === true) {
      scene.auto = true;
    }
    if (sceneRecord.ledger !== undefined && sceneRecord.ledger !== null) {
      try {
        scene.ledger = parseLedgerV2(sceneRecord.ledger, bible);
      } catch {
        // 坏快照按缺失处理，不拖垮整份会话。
      }
    }
    if (
      sceneRecord.thoughts !== undefined &&
      sceneRecord.thoughts !== null &&
      typeof sceneRecord.thoughts === "object" &&
      !Array.isArray(sceneRecord.thoughts)
    ) {
      const thoughts: Record<string, BeatThought> = {};
      for (const [id, value] of Object.entries(
        sceneRecord.thoughts as Record<string, unknown>,
      )) {
        if (!knownIds.has(id)) {
          continue;
        }
        const thought = parseThought(value, `${path}.thoughts.${id}`);
        if (thought !== null) {
          thoughts[id] = thought;
        }
      }
      if (Object.keys(thoughts).length > 0) {
        scene.thoughts = thoughts;
      }
    }
    return scene;
  });

  // 没有初始快照就用第一场的快照；都没有时退回当前账本（唯一确定的状态）。
  let initialLedger: LedgerV2 | undefined;
  if (record.initialLedger !== undefined && record.initialLedger !== null) {
    try {
      initialLedger = parseLedgerV2(record.initialLedger, bible);
    } catch {
      initialLedger = undefined;
    }
  }
  if (initialLedger === undefined) {
    initialLedger =
      scenes[0]?.ledger !== undefined
        ? cloneLedgerV2(scenes[0].ledger)
        : cloneLedgerV2(ledger);
  }

  const lastScene = scenes[scenes.length - 1];
  if (lastScene !== undefined && lastScene.ledger === undefined) {
    lastScene.ledger = cloneLedgerV2(ledger);
  }

  if (typeof record.ended !== "boolean") {
    fail("ended", "必须是布尔值。");
  }

  const result: GameSession = {
    version: 2,
    bible,
    ledger,
    initialLedger,
    scenes,
    // 临时策略：旧存档（含 ended:true）照常通过校验，只在载入时忽略结束标记；
    // 场景、账本、世界与键名都不变，下一回合正常保存。
    ended: STORY_ENDING_ALLOWED ? record.ended : false,
    createdAt: asTimestamp(record.createdAt, "createdAt"),
    updatedAt: asTimestamp(record.updatedAt, "updatedAt"),
  };

  if (
    STORY_ENDING_ALLOWED &&
    record.endingReason !== undefined &&
    record.endingReason !== null
  ) {
    result.endingReason = readString(record.endingReason, "endingReason", {
      allowEmpty: true,
      max: SESSION_LIMITS.paragraphChars,
    });
  }

  return result;
}

/** 账本条目比较用：全半角归一、去空白与标点，避免同一件事因写法不同重复入库。 */
export function normalizeLedgerText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\s\u3000]+/g, "")
    .replace(/\p{P}/gu, "");
}

/** 入库前统一裁剪、去空、按规范化文本去重。 */
function appendLedgerItem(
  target: string[],
  item: unknown,
  limit: number,
): void {
  if (typeof item !== "string" || target.length >= limit) {
    return;
  }
  const text = item.trim().slice(0, SESSION_LIMITS.entryChars);
  const key = normalizeLedgerText(text);
  if (key === "" || target.some((existing) => normalizeLedgerText(existing) === key)) {
    return;
  }
  target.push(text);
}

/** 整份替换时用：规范化去重后截断到上限。 */
function replaceLedgerList(items: string[], limit: number): string[] {
  const result: string[] = [];
  for (const item of items) {
    appendLedgerItem(result, item, limit);
  }
  return result;
}

/** 按规范化文本移出一条；匹配不到就什么都不做。 */
function removeLedgerItem(target: string[], item: unknown): void {
  if (typeof item !== "string") {
    return;
  }
  const key = normalizeLedgerText(item);
  if (key === "") {
    return;
  }
  const index = target.findIndex(
    (existing) => normalizeLedgerText(existing) === key,
  );
  if (index >= 0) {
    target.splice(index, 1);
  }
}

/** 基于旧账本合并本回合的更新；facts/open/rules 追加，knows/owes 可整份替换。 */
export function mergeLedger(
  ledger: Ledger,
  update: LedgerUpdate,
  bible: WorldBible,
): Ledger {
  const knownIds = new Set(bible.characters.map((character) => character.id));
  const nextTurn = ledger.turn + 1;

  const facts = [...ledger.facts];
  for (const item of update.facts_add ?? []) {
    appendLedgerItem(facts, item, SESSION_LIMITS.facts);
  }

  const open: string[] = [];
  const openAdd = update.open_add ?? [];
  // 先允许旧线头与新增一起进来（去重），再统一裁到最新 5 条，避免新线头被上限挡掉。
  const openLimit = ledger.open.length + openAdd.length;
  for (const item of [...ledger.open, ...openAdd]) {
    appendLedgerItem(open, item, openLimit);
  }
  for (const item of update.open_done ?? []) {
    removeLedgerItem(open, item);
  }
  while (open.length > SESSION_LIMITS.open) {
    open.shift();
  }

  const rules = [...ledger.rules];
  for (const item of update.rules_used_add ?? []) {
    if (rules.length >= SESSION_LIMITS.rules) {
      break;
    }
    const rule = item.rule.trim().slice(0, SESSION_LIMITS.entryChars);
    if (rule === "") {
      continue;
    }
    rules.push({
      rule,
      cost: item.cost.trim().slice(0, SESSION_LIMITS.entryChars),
      turn: nextTurn,
    });
  }

  const cast = ledger.cast.map((member) => ({
    ...member,
    knows: [...member.knows],
    owes: [...member.owes],
  }));
  /** 这一回合整份重写了 owes 的人；update 级别的 owes_done 不再回删它们。 */
  const replacedOwes = new Set<string>();
  for (const change of update.cast ?? []) {
    if (!knownIds.has(change.id)) {
      continue;
    }
    let member = cast.find((candidate) => candidate.id === change.id);
    if (!member) {
      if (cast.length >= SESSION_LIMITS.cast) {
        continue;
      }
      member = {
        id: change.id,
        at: "",
        doing: "",
        wantsNow: "",
        knows: [],
        owes: [],
        condition: "",
      };
      cast.push(member);
    }
    if (change.at !== undefined) {
      member.at = change.at.trim().slice(0, SESSION_LIMITS.entryChars);
    }
    if (change.doing !== undefined) {
      member.doing = change.doing.trim().slice(0, SESSION_LIMITS.entryChars);
    }
    if (change.wantsNow !== undefined) {
      member.wantsNow = change.wantsNow
        .trim()
        .slice(0, SESSION_LIMITS.entryChars);
    }
    if (change.condition !== undefined) {
      member.condition = change.condition
        .trim()
        .slice(0, SESSION_LIMITS.entryChars);
    }
    // 给了整份 knows / owes 就以它为准；否则按旧的增量语义追加，兼容旧会话。
    if (change.knows !== undefined) {
      member.knows = replaceLedgerList(change.knows, SESSION_LIMITS.knows);
    } else {
      for (const item of change.knows_add ?? []) {
        appendLedgerItem(member.knows, item, SESSION_LIMITS.knows);
      }
    }
    if (change.owes !== undefined) {
      member.owes = replaceLedgerList(change.owes, SESSION_LIMITS.owes);
      replacedOwes.add(member.id);
    } else {
      for (const item of change.owes_add ?? []) {
        appendLedgerItem(member.owes, item, SESSION_LIMITS.owes);
      }
    }
  }
  for (const item of update.owes_done ?? []) {
    for (const member of cast) {
      if (replacedOwes.has(member.id)) {
        continue;
      }
      removeLedgerItem(member.owes, item);
    }
  }

  return {
    place:
      update.place !== undefined && update.place.trim() !== ""
        ? update.place.trim().slice(0, SESSION_LIMITS.entryChars)
        : ledger.place,
    time:
      update.time !== undefined && update.time.trim() !== ""
        ? update.time.trim().slice(0, SESSION_LIMITS.entryChars)
        : ledger.time,
    cast,
    facts,
    rules,
    open,
    turn: nextTurn,
  };
}

/**
 * v1 的旧线头过期判断；v2 不再有 open，保留函数签名给回退引擎。
 */
export function expireStaleOpen(
  ledger: Ledger,
  _scenes: SessionScene[],
): Ledger {
  return ledger;
}

/**
 * 给请求用的最近几场；返回「场景 → 段落数组」。
 * 有 action 的场景把「【玩家这一回合的动作】…」放在第一行，让下一回合仍看得到玩家做过什么。
 * 总字符超过 SESSION_LIMITS.recentChars 时从最早的场景开始丢；
 * 只剩一场时保留末尾 SESSION_LIMITS.recentChars 字。
 */
export function lastScenes(session: GameSession, count = 3): string[][] {
  const limit = Math.max(0, Math.floor(count));
  const picked = session.scenes.slice(-limit).map((scene) => {
    const action = scene.action?.trim() ?? "";
    return [
      ...(action === "" ? [] : [`${PLAYER_ACTION_PREFIX}${action}`]),
      ...scene.paragraphs,
    ];
  });

  const charsOf = (scene: string[]): number =>
    scene.reduce((sum, paragraph) => sum + paragraph.length, 0);

  let total = picked.reduce((sum, scene) => sum + charsOf(scene), 0);
  while (picked.length > 1 && total > SESSION_LIMITS.recentChars) {
    total -= charsOf(picked[0]);
    picked.shift();
  }

  if (picked.length === 1 && total > SESSION_LIMITS.recentChars) {
    const joined = picked[0].join("\n");
    return [[joined.slice(-SESSION_LIMITS.recentChars)]];
  }

  return picked;
}

export function emptyLedger(): Ledger {
  return {
    place: "",
    time: "",
    cast: [],
    facts: [],
    rules: [],
    open: [],
    turn: 0,
  };
}

export function emptyLedgerV2(): LedgerV2 {
  return {
    place: "",
    time: "",
    clockMinutes: 0,
    present: [],
    stage: [],
    pendingHandoffs: [],
    recap: [],
    clock: [],
    minds: {},
  };
}

function removeKey(): void {
  try {
    const storage = getStorage();
    if (!storage) {
      return;
    }
    storage.removeItem(SESSION_KEY);
    storage.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // 存储不可用时没有可清的内容。
  }
}

/**
 * 读会话；缺失、损坏、版本不是 2 都静默清掉，回到空态。
 * 不做迁移、不弹提示。
 */
export function loadSession(): SessionLoadResult {
  try {
    const storage = getStorage();
    if (!storage) {
      return { status: "missing" };
    }
    const rawText = storage.getItem(SESSION_KEY);
    if (rawText === null) {
      storage.removeItem(LEGACY_SESSION_KEY);
      return { status: "missing" };
    }
    const raw: unknown = JSON.parse(rawText);
    return { status: "ready", session: parseSession(raw) };
  } catch {
    removeKey();
    return { status: "missing" };
  }
}

/** 写会话；隐私模式或配额不足时返回 false，不抛异常。 */
export function saveSession(session: GameSession): boolean {
  try {
    const storage = getStorage();
    if (!storage) {
      return false;
    }
    storage.setItem(SESSION_KEY, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

/** 清掉会话，播放页回到空态。 */
export function clearSession(): void {
  try {
    const storage = getStorage();
    if (!storage) {
      return;
    }
    storage.removeItem(SESSION_KEY);
  } catch {
    // 存储不可用时没有可清空的内容。
  }
}
