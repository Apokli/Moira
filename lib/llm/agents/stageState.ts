import { SESSION_LIMITS, type LedgerV2 } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import type {
  DirectorOutput,
  MindBeat,
  PendingHandoff,
  PlayerChange,
  PlayerFacts,
  SettledHandoff,
  SettledPlayer,
} from "@/lib/llm/agents/types";
import { pickProtagonist } from "@/lib/llm/agents/shared";

export type { PlayerChange, PlayerFacts } from "@/lib/llm/agents/types";

/**
 * 一拍结束时可以写进 stage 的可见事实。
 *
 * 约定：
 * - 玩家位置：这一场里的姿态/位置；换场或快进后清掉。
 * - 玩家随身：玩家身上带着、手里拿着的东西；换场后仍然保留。
 * - 玩家道具：玩家放在这一场里的东西；换场或快进后清掉。
 * - 人物名：该人物这一拍结束时观众看得见的状态；换场后清掉，不跨场断言。
 *
 * 旧 v2 存档里的「玩家：」当作旧版玩家位置读，不迁移。
 */
export const STAGE_PLAYER_POSITION = "玩家位置：";
export const STAGE_PLAYER_CARRY = "玩家随身：";
export const STAGE_PLAYER_PROP = "玩家道具：";
export const STAGE_LEGACY_PLAYER = "玩家：";

const QUOTED = /「[^」]*」|“[^”]*”|『[^』]*』|‘[^’]*’/g;
/** 只判断「有没有引号」，不带 g，避免 test() 移动 lastIndex。 */
const HAS_QUOTE = /[「」“”『』‘’]/;

/** 拿放递接这一类会改变道具归属或位置的动作；少收单字动词，避免「提前」「挂念」。 */
const PROP_VERB =
  /拿起|拎起|提着|拎着|提起|接过|接住|抱住|扛起|扛着|搬起|捡起|抓起|穿上|披上|戴上|带上|带走|收起|收进|握住|拿着|放回|放在|放到|放下|搁下|搁在|摆回|摆到|挂回|挂到|递给|还给|交回|交到|扔|丢|塞|搭在|搭到|拿|拎/;

/** 引号和标点都不算事实；剪到 stage 单条上限。 */
function clip(text: string): string {
  return trimFact(text).slice(0, SESSION_LIMITS.stageEntry);
}

/** 去掉首尾标点，避免拼接时出现「。；」。 */
export function trimFact(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/^[：:，,。；;\s]+|[：:，,。；;\s]+$/g, "")
    .trim();
}

function normalize(text: string): string {
  return text.replace(/[\s，。！？、：；,.!?:;"'“”「」『』…—\-]/g, "");
}

function stripPrefix(text: string, prefix: string): string {
  return text.startsWith(prefix) ? text.slice(prefix.length).trim() : "";
}

function hasObject(fact: string): string {
  const text = fact.replace(/^(?:把|将)/, "");
  const match = text.match(PROP_VERB);
  if (match !== null && match.index !== undefined) {
    if (match.index === 0) {
      return clip(text.slice(match[0].length));
    }
    return clip(text.slice(0, match.index));
  }
  return "";
}

export function objectKey(fact: string): string {
  // 物件名本身（比如 handoff.object =「钥匙」）没有动词；退回整串再比。
  return normalize(hasObject(fact) || fact).replace(/的/g, "");
}

export function sameObject(a: string, b: string): boolean {
  const left = objectKey(a);
  const right = objectKey(b);
  if (left.length < 2 || right.length < 2) {
    return false;
  }
  return left === right || left.includes(right) || right.includes(left);
}

/** 交接物件名的粗判头：只用于「人物的动作提到这件东西」的冲突判断。 */
export function objectHeadOfObject(object: string): string {
  const text = normalize(object).replace(/[0-9a-z０-９]/g, "");
  return text.length >= 2 ? text.slice(-2) : "";
}

const MAX_PLAYER_CHANGES = 6;
const FACT_PREFIX =
  /^(?:(?:我|我们|咱们|咱)(?:自己)?|然后|接着|随后|于是|便|就|才|先|再)+/;
const CLAUSE_BOUNDARY = /[，,；;。！？!?\n]/;
const SENTENCE_BOUNDARY = /[。！？!?\n]/;
const PLAYER_MARK = /我|我们|咱们|咱/;

/**
 * source 必须是玩家输入里一个完整的小句或整句：从开头/标点起，到标点/结尾止。
 * 省略主语的 source 必须覆盖整句，保证导演引用的是能判断 referent 的上下文，
 * 而不是「坐下」「站起来」这种从中间抠出来的片段。
 */
function completeClause(input: string, raw: unknown): string {
  if (typeof raw !== "string") {
    return "";
  }
  const visible = stripQuotes(input);
  const source = trimFact(raw);
  if (source === "" || HAS_QUOTE.test(source)) {
    return "";
  }
  const start = visible.indexOf(source);
  if (start < 0 || visible.indexOf(source, start + 1) >= 0) {
    return "";
  }
  const end = start + source.length;
  const before = start === 0 ? "" : visible.charAt(start - 1);
  const after = end >= visible.length ? "" : visible.charAt(end);
  if (
    before !== "" &&
    !CLAUSE_BOUNDARY.test(before) &&
    !/\s/.test(before)
  ) {
    return "";
  }
  if (
    after !== "" &&
    !CLAUSE_BOUNDARY.test(after) &&
    !/\s/.test(after)
  ) {
    return "";
  }

  if (!PLAYER_MARK.test(source)) {
    let sentenceStart = start;
    while (
      sentenceStart > 0 &&
      !SENTENCE_BOUNDARY.test(visible.charAt(sentenceStart - 1))
    ) {
      sentenceStart -= 1;
    }
    let sentenceEnd = end;
    while (
      sentenceEnd < visible.length &&
      !SENTENCE_BOUNDARY.test(visible.charAt(sentenceEnd))
    ) {
      sentenceEnd += 1;
    }
    if (trimFact(visible.slice(sentenceStart, sentenceEnd)) !== source) {
      return "";
    }
  }
  return source;
}

/** fact 必须是 source 里的原字；对不上就留空，不用 source 代替模型解释。 */
function groundedFact(rawFact: unknown, source: string): string {
  if (typeof rawFact !== "string") {
    return "";
  }
  const fact = trimFact(rawFact)
    .replace(FACT_PREFIX, "")
    .trim()
    .slice(0, SESSION_LIMITS.stageEntry);
  if (fact === "" || HAS_QUOTE.test(fact)) {
    return "";
  }
  if (normalize(fact).length < 2 || !source.includes(fact)) {
    return "";
  }
  return fact;
}

export function emptyPlayerFacts(): PlayerFacts {
  return { position: "", changes: [], handoffs: [], withdrawals: [] };
}

/**
 * 读导演给出的玩家状态变化。每条都必须说明 actor / happened / kind，
 * 并引用玩家输入里完整的小句；缺项、引语、片段、对不上的 fact 一律丢掉，
 * 沿用上一拍。这里只校验证据格式，导演自己解释错仍可能发生。
 */
export function parsePlayerFacts(raw: unknown, input: string): PlayerFacts {
  const facts = emptyPlayerFacts();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return facts;
  }
  const record = raw as Record<string, unknown>;

  const positionRaw = record.position;
  if (
    typeof positionRaw === "object" &&
    positionRaw !== null &&
    !Array.isArray(positionRaw)
  ) {
    const positionRecord = positionRaw as Record<string, unknown>;
    const kind = positionRecord.kind;
    const source = completeClause(input, positionRecord.source);
    const fact = source === "" ? "" : groundedFact(positionRecord.fact, source);
    if (
      (kind === "pose" || kind === "move") &&
      positionRecord.actor === "player" &&
      positionRecord.happened === true &&
      source !== "" &&
      fact !== ""
    ) {
      facts.position = fact;
      facts.positionSource = source;
    }
  }

  const changesRaw = record.changes;
  if (Array.isArray(changesRaw)) {
    for (const item of changesRaw.slice(0, MAX_PLAYER_CHANGES)) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        continue;
      }
      const change = item as Record<string, unknown>;
      const kind = change.kind;
      if (kind !== "carry" && kind !== "prop") {
        continue;
      }
      const source = completeClause(input, change.source);
      const fact = source === "" ? "" : groundedFact(change.fact, source);
      if (
        change.actor !== "player" ||
        change.happened !== true ||
        source === "" ||
        fact === "" ||
        objectHeadOf(fact).length < 2
      ) {
        continue;
      }
      facts.changes.push({ kind, fact, source });
    }
  }

  // 递给别人是交接，不是玩家自己拿起/放下；只收能被原文和物件名同时支撑的条目。
  const handoffsRaw = record.handoffs;
  if (Array.isArray(handoffsRaw)) {
    for (const item of handoffsRaw.slice(0, MAX_PLAYER_CHANGES)) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        continue;
      }
      const handoff = item as Record<string, unknown>;
      const source = completeClause(input, handoff.source);
      const fact = source === "" ? "" : groundedFact(handoff.fact, source);
      const object =
        typeof handoff.object === "string" ? trimFact(handoff.object) : "";
      const recipient =
        typeof handoff.recipient === "string"
          ? handoff.recipient.trim()
          : "";
      if (
        handoff.actor !== "player" ||
        handoff.happened !== true ||
        source === "" ||
        fact === "" ||
        object === "" ||
        normalize(object).length < 2 ||
        !source.includes(object) ||
        recipient === ""
      ) {
        continue;
      }
      if (
        facts.handoffs!.some(
          (entry) =>
            normalizeForMatch(entry.fact) === normalizeForMatch(fact) &&
            normalizeForMatch(entry.object) === normalizeForMatch(object) &&
            entry.recipient === recipient,
        )
      ) {
        continue;
      }
      facts.handoffs!.push({ fact, source, object, recipient });
    }
  }
  // 导演若把同一个递出动作同时写进 changes，按交接处理，不当成玩家拿起/放下。
  if (facts.handoffs!.length > 0) {
    facts.changes = facts.changes.filter(
      (change) =>
        !facts.handoffs!.some(
          (handoff) =>
            normalizeForMatch(change.fact) === normalizeForMatch(handoff.fact),
        ),
    );
  }

  // 收回还没被接过的递出：只认原文和物件名都支撑的条目，不猜动词。
  const withdrawalsRaw = record.withdrawals;
  if (Array.isArray(withdrawalsRaw)) {
    for (const item of withdrawalsRaw.slice(0, MAX_PLAYER_CHANGES)) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        continue;
      }
      const withdrawal = item as Record<string, unknown>;
      const source = completeClause(input, withdrawal.source);
      const fact = source === "" ? "" : groundedFact(withdrawal.fact, source);
      const object =
        typeof withdrawal.object === "string"
          ? trimFact(withdrawal.object)
          : "";
      if (
        withdrawal.actor !== "player" ||
        withdrawal.happened !== true ||
        source === "" ||
        fact === "" ||
        object === "" ||
        normalize(object).length < 2 ||
        !source.includes(object)
      ) {
        continue;
      }
      if (
        facts.withdrawals!.some(
          (entry) =>
            normalizeForMatch(entry.fact) === normalizeForMatch(fact) &&
            normalizeForMatch(entry.object) === normalizeForMatch(object),
        )
      ) {
        continue;
      }
      facts.withdrawals!.push({ fact, source, object });
    }
  }
  // 撤回只清待接交接，不等于玩家重新拿到东西；同一句写进 changes 的动作不落地。
  if (facts.withdrawals!.length > 0) {
    facts.changes = facts.changes.filter(
      (change) =>
        !facts.withdrawals!.some(
          (withdrawal) =>
            normalizeForMatch(change.fact) ===
              normalizeForMatch(withdrawal.fact) ||
            (change.source !== undefined &&
              change.source === withdrawal.source),
        ),
    );
  }
  return facts;
}

function factOf(stage: string[], prefix: string): string | undefined {
  return stage
    .find((item) => item.startsWith(prefix))
    ?.slice(prefix.length)
    .trim();
}

export function relocation(input: {
  ledger: LedgerV2;
  advance?: boolean;
}, director: DirectorOutput): boolean {
  if (input.advance === true) {
    return true;
  }
  const before = input.ledger.place.trim();
  const after = director.place.trim();
  return before !== "" && after !== "" && before !== after;
}

/** 新变化按这一句里的先后覆盖旧事实；同一件东西换手时只留最后的位置。 */
function resolveChanges(
  carried: string[],
  placed: string[],
  changes: PlayerChange[],
): { carried: string[]; placed: string[]; applied: PlayerChange[] } {
  const nextCarried = [...carried];
  const nextPlaced = [...placed];
  const applied: PlayerChange[] = [];
  const put = (list: string[], fact: string): void => {
    const index = list.findIndex((item) => sameObject(item, fact));
    if (index >= 0) {
      list[index] = fact;
    } else {
      list.push(fact);
    }
  };
  const removeSame = (list: string[], fact: string): void => {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      if (sameObject(list[index] ?? "", fact)) {
        list.splice(index, 1);
      }
    }
  };

  for (const change of changes) {
    // 泛指「哑铃」同时对上 12 公斤和 30 公斤时，不猜是哪一件：
    // 不移动任何一件，也不写入这次放下的位置。
    const matches = [...nextCarried, ...nextPlaced].filter((item) =>
      sameObject(item, change.fact),
    ).length;
    if (matches > 1) {
      continue;
    }
    if (change.kind === "carry") {
      removeSame(nextPlaced, change.fact);
      put(nextCarried, change.fact);
    } else {
      removeSame(nextCarried, change.fact);
      put(nextPlaced, change.fact);
    }
    applied.push(change);
  }
  return { carried: nextCarried, placed: nextPlaced, applied };
}

function joinFacts(prefix: string, facts: string[]): string {
  // 逐件放；放不下就整件留给下一次，绝不从中间截断成半件东西。
  const kept: string[] = [];
  for (const fact of facts.filter((item) => item !== "")) {
    const next = [...kept, fact].join("；");
    if (
      kept.length === 0 ||
      `${prefix}${next}`.length <= SESSION_LIMITS.stageEntry
    ) {
      kept.push(fact);
    }
  }
  return clip(`${prefix}${kept.join("；")}`);
}

/** 旧 stage 把多件东西存在同一条里；按分隔符拆开，逐件更新。 */
function splitFacts(text: string): string[] {
  return text
    .split("；")
    .map((item) => trimFact(item))
    .filter((item) => item !== "");
}

/** 只写这一拍真正做完、看得见的动作；愿望、引语、否定都不算。 */
export function visibleDid(did: string): boolean {
  const text = did.trim();
  if (text === "" || HAS_QUOTE.test(text)) {
    return false;
  }
  if (/^(?:想|要|打算|准备|试图|试着|差点|险些|几乎)/.test(text)) {
    return false;
  }
  return !/^(?:没有|没|未|不|别)/.test(text);
}

/** 去掉引语和多余空白，只留下可以用作 state 的叙述。 */
export function stripQuotes(text: string): string {
  return text.replace(QUOTED, " ").replace(/\s+/g, " ").trim();
}

/** 判重用：忽略标点、空白和引号。 */
export function normalizeForMatch(text: string): string {
  return normalize(text);
}

/** 玩家这个动作的对象，取末两字做「同一件东西」的粗判。 */
export function objectHeadOf(fact: string): string {
  const object = normalize(hasObject(fact)).replace(/[0-9a-z０-９]/g, "");
  return object.length >= 2 ? object.slice(-2) : "";
}

const STATE_TAIL =
  /^(?:在|还|仍|依旧|已经|正|是|的|了|着|被|由|跟|和|与|或|都|也|就|才|一边|并且|而且)/;
const NEGATIVE_TAIL = /^(?:没有|没|未|不|别)/;
const LOCATIVE_TAIL = /^[上下里中前后旁边面处]$/;
/** 把/将/用/拿 后面的物件是动作对象；只认这几种结构，不按动词表扩。 */
const OBJECT_MARKER_TAIL = /(?:把|将|用|拿)$/;
const CLAUSE_SPLIT = /[，,；;。！？!?\n]/;

/**
 * 人物这一步是不是要靠手里那件东西才能成立。按小句分别看，只认物件出现在
 * 「把/将/用/拿 + 物件」或「物件 + 动作」这类结构里；只是看着、提到、位置状态、
 * 否定都不算。没有这些结构时交给人物输出里的 uses / receives 明确声明。
 */
export function dependsOnHeld(action: string, object: string): boolean {
  const original = trimFact(action);
  if (original === "") {
    return false;
  }
  const keys = [objectKey(object)];
  const short = objectHeadOf(object) || objectHeadOfObject(object);
  if (short !== "" && !keys.includes(short)) {
    keys.push(short);
  }
  for (const clause of original
    .split(CLAUSE_SPLIT)
    .map((part) => part.trim())
    .filter((part) => part !== "")) {
    for (const key of keys) {
      if (key.length < 2) {
        continue;
      }
      let from = 0;
      while (from <= clause.length) {
        const index = clause.indexOf(key, from);
        if (index < 0) {
          break;
        }
        const before = clause.slice(0, index).trim();
        const after = clause.slice(index + key.length).trim();
        if (after !== "") {
          if (
            !LOCATIVE_TAIL.test(after) &&
            !STATE_TAIL.test(after) &&
            !NEGATIVE_TAIL.test(after) &&
            (before === "" || OBJECT_MARKER_TAIL.test(before))
          ) {
            return true;
          }
        } else if (OBJECT_MARKER_TAIL.test(before)) {
          return true;
        }
        from = index + key.length;
      }
    }
  }
  return false;
}

/** 旧 stage 里已确认的持有人事实；跨普通动作保留，直到被新的拿放/交接替代。 */
const OWNER_FACT = /^([^：]+)：(?:接过|手里拿着)(.+)$/;

function ownerFacts(
  stage: string[],
): Array<{ name: string; object: string }> {
  const owners: Array<{ name: string; object: string }> = [];
  for (const entry of stage) {
    const match = entry.match(OWNER_FACT);
    if (match === null) {
      continue;
    }
    const name = trimFact(match[1] ?? "");
    const object = trimFact(match[2] ?? "");
    if (name === "" || object === "") {
      continue;
    }
    if (
      owners.some(
        (owner) =>
          owner.name === name && sameObject(owner.object, object),
      )
    ) {
      continue;
    }
    owners.push({ name, object });
  }
  return owners;
}

/**
 * 上一拍 stage 对某件东西的归属证据：
 * - player：明确在玩家身上，或玩家这一句自己拿起来的；
 * - ambiguous：玩家这边有多件能对上，不能替玩家挑一件；
 * - elsewhere：已知在别处/别人手里，或已经被放下；
 * - unknown：stage 里没有这件东西的事实，只能由已记录的递出本身作证。
 */
export type ObjectCustody = "player" | "ambiguous" | "elsewhere" | "unknown";

function carriedItemsOf(stage: string[]): string[] {
  return stage.flatMap((item) =>
    splitFacts(stripPrefix(item, STAGE_PLAYER_CARRY)),
  );
}

function placedItemsOf(stage: string[]): string[] {
  return stage.flatMap((item) =>
    splitFacts(stripPrefix(item, STAGE_PLAYER_PROP)),
  );
}

/** 这条事实是不是在说「谁拿着/在用这件东西」，而不是仅仅看见或提到。 */
function custodyMention(fact: string, object: string): boolean {
  const keys = [objectKey(object), objectHeadOfObject(object)];
  return fact
    .split(CLAUSE_SPLIT)
    .map((part) => trimFact(part))
    .filter((part) => part !== "")
    .some((clause) => {
      const text = normalize(clause);
      const mentions = keys.some(
        (key) => key.length >= 2 && text.includes(key),
      );
      return (
        mentions && (dependsOnHeld(clause, object) || PROP_VERB.test(clause))
      );
    });
}

/**
 * 从 stage 读某件东西的归属。没有 stage 事实不等于东西不存在：一次被原文
 * 支撑的递出本身就能证明玩家当时带着它，所以返回 unknown 交给调用方。
 */
export function objectCustody(
  stage: string[],
  object: string,
): ObjectCustody {
  const name = trimFact(object);
  if (name === "") {
    return "unknown";
  }
  const carried = carriedItemsOf(stage).filter((item) =>
    sameObject(item, name),
  );
  const placed = placedItemsOf(stage).filter((item) =>
    sameObject(item, name),
  );
  // 有精确同名件时只看它，避免「钥匙」把「钥匙扣」也算成另一件待选的东西；
  // 没有精确同名件时才按泛称统计，多件对得上就不替玩家挑。
  const key = objectKey(name);
  const exactCarried = carried.filter((item) => objectKey(item) === key);
  const exactPlaced = placed.filter((item) => objectKey(item) === key);
  const carriedKeys = new Set(
    (exactCarried.length > 0 ? exactCarried : carried).map(objectKey),
  );
  const placedKeys = new Set(
    (exactPlaced.length > 0 ? exactPlaced : placed).map(objectKey),
  );
  if (
    carriedKeys.size > 1 ||
    (carriedKeys.size === 1 && placedKeys.size > 0)
  ) {
    return "ambiguous";
  }
  if (carriedKeys.size === 1) {
    return "player";
  }
  if (placedKeys.size > 0) {
    return "elsewhere";
  }
  if (ownerFacts(stage).some((owner) => sameObject(owner.object, name))) {
    return "elsewhere";
  }
  for (const entry of stage) {
    const index = entry.indexOf("：");
    if (index < 0) {
      continue;
    }
    const fact = trimFact(entry.slice(index + 1));
    if (fact === "") {
      continue;
    }
    if (
      entry.startsWith(STAGE_PLAYER_POSITION) ||
      entry.startsWith(STAGE_LEGACY_PLAYER)
    ) {
      if (custodyMention(fact, name)) {
        return "player";
      }
      continue;
    }
    if (custodyMention(fact, name)) {
      return "elsewhere";
    }
  }
  return "unknown";
}

export interface DroppedBeatAction {
  id: string;
  action: string;
  reason: "not-visible" | "player-conflict" | "pending-boundary";
}

/**
 * 一拍在交给执笔之前的结算结果。它是这一拍已确认的公开结果：
 * - player：玩家这一句明确做成的姿态/道具变化；
 * - thoughts：只留下已确认的公开 action / line，私密字段原样保留；
 * - moved：换场或快进，场景内状态要清掉。
 */
export interface ResolvedBeat {
  moved: boolean;
  player: PlayerFacts;
  thoughts: Record<string, MindBeat>;
  dropped: DroppedBeatAction[];
  /** 玩家这一拍的递出/接收结果；confirmed 才真正易手。 */
  handoffs: SettledHandoff[];
  /** 可以带到下一拍的未确认交接；换场、收回、物件不在手里时清掉。 */
  pending: PendingHandoff[];
}

export interface BeatStage {
  /** 这一拍结束时的可见事实，用于下一拍账本。 */
  stage: string[];
  /** 真正落进 stage 的玩家变化；歧义项不在这里。 */
  player: SettledPlayer;
}

/**
 * 这一拍结束时的可见事实：玩家最后写明的姿态和道具归属，以及每个人物
 * 这一拍真正做完、观众看得见的变化。只说话时沿用上一拍，不把对白记成动作。
 * 事实来自结算结果，不看最终正文。
 */
export function buildBeatStage(
  input: {
    bible: WorldBible;
    ledger: LedgerV2;
    input: string;
    advance?: boolean;
  },
  director: DirectorOutput,
  resolution: ResolvedBeat,
): BeatStage {
  const protagonist = pickProtagonist(input.bible);
  const previous = input.ledger.stage;
  const moved = resolution.moved;
  const facts = resolution.player;

  const previousCarried = previous.flatMap((item) =>
    splitFacts(stripPrefix(item, STAGE_PLAYER_CARRY)),
  );
  const previousPlaced = moved
    ? []
    : previous.flatMap((item) =>
        splitFacts(stripPrefix(item, STAGE_PLAYER_PROP)),
      );

  const props = resolveChanges(previousCarried, previousPlaced, facts.changes);

  // 只有对方已经接过的交接才从玩家手里移走；只是递出时归属不变。
  const handoffs = resolution.handoffs ?? [];
  const confirmed = handoffs.filter((handoff) => handoff.confirmed);
  const carried = [...props.carried];
  const placed = [...props.placed];
  const removeObject = (lists: string[][], object: string): void => {
    // 先找同名件；没有同名件时只在模糊匹配唯一时才移，避免把
    // 「钥匙扣」和「钥匙」一起从玩家身上划掉。
    const all = lists.flat();
    const exact = all.filter((item) => objectKey(item) === objectKey(object));
    const fuzzy =
      exact.length > 0
        ? []
        : all.filter((item) => sameObject(item, object));
    const chosen = new Set(
      exact.length > 0 ? exact : fuzzy.length === 1 ? fuzzy : [],
    );
    if (chosen.size === 0) {
      return;
    }
    for (const list of lists) {
      for (let index = list.length - 1; index >= 0; index -= 1) {
        if (chosen.has(list[index] ?? "")) {
          list.splice(index, 1);
        }
      }
    }
  };
  for (const handoff of confirmed) {
    removeObject([carried, placed], handoff.object);
  }
  const applied = props.applied.filter(
    (change) =>
      !confirmed.some((handoff) => sameObject(change.fact, handoff.object)),
  );

  const stage: string[] = [];
  const previousPosition = moved
    ? ""
    : (factOf(previous, STAGE_PLAYER_POSITION) ??
      factOf(previous, STAGE_LEGACY_PLAYER) ??
      "");
  const position = facts.position || previousPosition;
  if (position !== "") {
    stage.push(`${STAGE_PLAYER_POSITION}${clip(position)}`);
  }
  if (carried.length > 0) {
    stage.push(joinFacts(STAGE_PLAYER_CARRY, carried));
  }
  if (placed.length > 0) {
    stage.push(joinFacts(STAGE_PLAYER_PROP, placed));
  }

  const currentCharacters: string[] = [];
  for (const id of director.present) {
    if (id === protagonist?.id) {
      continue;
    }
    const character = input.bible.characters.find((item) => item.id === id);
    if (character === undefined) {
      continue;
    }
    const thought = resolution.thoughts[id];
    const where = trimFact(thought?.memory.whereabouts ?? "");
    const stepActions = (thought?.steps ?? [])
      .map((step) => trimFact(step.action))
      .filter((action) => action !== "");
    const did = trimFact(
      stepActions.length > 0
        ? stepActions.join("；")
        : thought?.did.trim() || thought?.action.trim() || "",
    );
    // 有已结算动作时，动作本身就是这一拍看得见的变化；where 只在她没做动作时
    // 当作结束状态。避免把动作前的姿势和动作后的结果拼成互相矛盾的一条事实。
    let fact = did !== "" ? did : where;
    if (fact === "" && !moved) {
      fact = factOf(previous, `${character.name}：`) ?? "";
    }
    const text = clip(
      fact !== "" ? `${character.name}：${fact}` : "",
    );
    if (text !== "" && !currentCharacters.includes(text)) {
      currentCharacters.push(text);
    }
  }

  // 已确认的持有人是独立于人物这一拍动作的事实：她只是退到墙边，不该把
  // 钥匙从 stage 里抹掉。只有同一件东西又被拿起/放下/递给、玩家已拿走，
  // 或本拍已有新的确认交接时，旧持有人事实才退位。
  if (!moved) {
    for (const owner of ownerFacts(previous)) {
      if (stage.length >= SESSION_LIMITS.stage) {
        break;
      }
      const holder = input.bible.characters.find(
        (item) => item.name === owner.name,
      );
      if (holder === undefined || !director.present.includes(holder.id)) {
        continue;
      }
      if (
        [...carried, ...placed].some((item) =>
          sameObject(item, owner.object),
        ) ||
        confirmed.some((handoff) => sameObject(handoff.object, owner.object))
      ) {
        continue;
      }
      const superseded = currentCharacters.some((entry) => {
        const index = entry.indexOf("：");
        if (index < 0) {
          return false;
        }
        const fact = trimFact(entry.slice(index + 1));
        return objectHeadOf(fact) !== "" && sameObject(fact, owner.object);
      });
      if (superseded) {
        continue;
      }
      const text = clip(`${owner.name}：接过${owner.object}`);
      if (text !== "" && !stage.includes(text)) {
        stage.push(text);
      }
    }
  }

  for (const text of currentCharacters) {
    if (stage.length >= SESSION_LIMITS.stage) {
      break;
    }
    if (!stage.includes(text)) {
      stage.push(text);
    }
  }

  // 确认接收后，至少给下一拍留一条看得见的持有人事实；人物的动作里已经
  // 写了同一件东西就不重复。
  for (const handoff of confirmed) {
    if (stage.length >= SESSION_LIMITS.stage) {
      break;
    }
    const name = handoff.recipientName;
    const covered = stage.some(
      (entry) =>
        entry.startsWith(`${name}：`) &&
        sameObject(entry.slice(name.length + 1), handoff.object),
    );
    if (covered) {
      continue;
    }
    const text = clip(`${name}：接过${handoff.object}`);
    if (text !== "" && !stage.includes(text)) {
      stage.push(text);
    }
  }

  return {
    stage: stage.slice(0, SESSION_LIMITS.stage),
    player: {
      position: facts.position,
      changes: applied,
      handoffs,
      ...(facts.origin === "ai" ? { origin: "ai" as const } : {}),
    },
  };
}

export function buildStage(
  input: {
    bible: WorldBible;
    ledger: LedgerV2;
    input: string;
    advance?: boolean;
  },
  director: DirectorOutput,
  resolution: ResolvedBeat,
): string[] {
  return buildBeatStage(input, director, resolution).stage;
}
