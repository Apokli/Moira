import { SESSION_LIMITS, type LedgerV2 } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import type {
  DirectorOutput,
  MindBeat,
  PlayerChange,
  PlayerFacts,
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

function sameObject(a: string, b: string): boolean {
  const left = normalize(hasObject(a));
  const right = normalize(hasObject(b));
  if (left.length < 2 || right.length < 2) {
    return false;
  }
  return left.includes(right) || right.includes(left);
}

const MAX_PLAYER_CHANGES = 6;
const FACT_PREFIX =
  /^(?:(?:我|我们|咱们|咱)(?:自己)?|然后|接着|随后|于是|便|就|才|先|再)+/;
const SOURCE_BLOCK =
  /没有|没|未|别|不要|不必|不用|并未|不曾|不再|不想|不打算|不准备|试图|试着|差点|险些|几乎|想|要|打算|准备|不/;
const CLAUSE_BREAK = /[，,；;。！？!?\n]/;
const NPC_PRONOUNS = ["她们", "他们", "它们", "她", "他", "它"];

/** source 必须是这一句里原样出现的依据；它只能证明有出处，不能证明语义。 */
function sourceSpan(input: string, raw: unknown): string {
  if (typeof raw !== "string") {
    return "";
  }
  const source = raw.replace(/\s+/g, " ").trim();
  if (source === "" || HAS_QUOTE.test(source)) {
    return "";
  }
  const visible = stripQuotes(input);
  return visible.includes(source) ? source : "";
}

function groundedFact(
  rawFact: unknown,
  source: string,
  npcNames: string[],
): string {
  const fallback = (): string => {
    // 只有单小句才能整段当事实；一段里有多个动作时说不清指的是哪个，宁可留空。
    if (CLAUSE_BREAK.test(source) || mentionsOther(source, npcNames)) {
      return "";
    }
    const fromSource = trimFact(source)
      .replace(FACT_PREFIX, "")
      .trim()
      .slice(0, SESSION_LIMITS.stageEntry);
    if (
      fromSource === "" ||
      HAS_QUOTE.test(fromSource) ||
      !visibleDid(fromSource)
    ) {
      return "";
    }
    return sourceAttributesPlayer(source, fromSource, npcNames)
      ? fromSource
      : "";
  };

  if (typeof rawFact !== "string") {
    return fallback();
  }
  const fact = trimFact(rawFact)
    .replace(FACT_PREFIX, "")
    .trim()
    .slice(0, SESSION_LIMITS.stageEntry);
  if (fact === "" || HAS_QUOTE.test(fact) || !visibleDid(fact)) {
    return fallback();
  }
  // fact 优先用模型自己抄的那一段；对不上 source 时，只在 source 没有
  // 提到别人、且整段仍能归到主角的情况下退回 source 本身。
  return source.includes(fact) &&
    sourceAttributesPlayer(source, fact, npcNames)
    ? fact
    : fallback();
}

function mentionsOther(source: string, npcNames: string[]): boolean {
  const withoutPlayer = source.replace(
    /^(?:我|我们|咱们|咱)(?:自己)?/,
    "",
  );
  return [...npcNames, ...NPC_PRONOUNS].some(
    (name) => name !== "" && withoutPlayer.includes(name),
  );
}

/** 依据片段必须把这件事归到主角，而不是别人；省略主语时留空才算。 */
function sourceAttributesPlayer(
  source: string,
  fact: string,
  npcNames: string[],
): boolean {
  const index = source.indexOf(fact);
  if (index < 0) {
    return false;
  }
  const before = source.slice(0, index);
  const cleaned = before.replace(/忍不住|不由得|禁不住/g, "");
  if (SOURCE_BLOCK.test(cleaned)) {
    return false;
  }
  if (NPC_PRONOUNS.some((pronoun) => fact.startsWith(pronoun))) {
    return false;
  }
  let lastNpc = -1;
  for (const name of [...npcNames, ...NPC_PRONOUNS]) {
    if (name === "") {
      continue;
    }
    lastNpc = Math.max(lastNpc, before.lastIndexOf(name));
  }
  const lastPlayer = Math.max(
    before.lastIndexOf("我"),
    before.lastIndexOf("我们"),
    before.lastIndexOf("咱们"),
    before.lastIndexOf("咱"),
  );
  return lastNpc <= lastPlayer;
}

export function emptyPlayerFacts(): PlayerFacts {
  return { position: "", changes: [] };
}

/**
 * 读导演顺带给出的玩家状态变化。所有条目默认属于主角；每条必须带
 * 这一句里的原文 source，且 fact 能落在那段 source 上。空、缺依据、
 * 引语里的假依据、否定/未完成、别人做的动作或对不上的条目都直接丢掉，
 * 不靠猜。source 校验只能证明有出处，不能证明语义。
 */
export function parsePlayerFacts(
  raw: unknown,
  input: string,
  bible: WorldBible,
): PlayerFacts {
  const facts = emptyPlayerFacts();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return facts;
  }
  const protagonist = pickProtagonist(bible);
  const npcNames = bible.characters
    .filter((character) => character.id !== protagonist?.id)
    .map((character) => character.name.trim())
    .filter((name) => name !== "");
  const record = raw as Record<string, unknown>;

  const positionRaw = record.position;
  if (
    typeof positionRaw === "object" &&
    positionRaw !== null &&
    !Array.isArray(positionRaw)
  ) {
    const positionRecord = positionRaw as Record<string, unknown>;
    const source = sourceSpan(input, positionRecord.source);
    const fact = groundedFact(positionRecord.fact, source, npcNames);
    if (source !== "" && fact !== "") {
      facts.position = fact;
      facts.positionSource = source;
    }
  }

  const changesRaw = record.changes;
  if (!Array.isArray(changesRaw)) {
    return facts;
  }
  for (const item of changesRaw.slice(0, MAX_PLAYER_CHANGES)) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }
    const change = item as Record<string, unknown>;
    const kind = change.kind;
    if (kind !== "carry" && kind !== "prop") {
      continue;
    }
    const source = sourceSpan(input, change.source);
    const fact = groundedFact(change.fact, source, npcNames);
    if (
      source === "" ||
      fact === "" ||
      objectHeadOf(fact).length < 2
    ) {
      continue;
    }
    facts.changes.push({ kind, fact, source });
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
function applyChanges(
  carried: string[],
  placed: string[],
  changes: PlayerChange[],
): { carried: string[]; placed: string[] } {
  const nextCarried = [...carried];
  const nextPlaced = [...placed];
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
    if (change.kind === "carry") {
      removeSame(nextPlaced, change.fact);
      put(nextCarried, change.fact);
    } else {
      removeSame(nextCarried, change.fact);
      put(nextPlaced, change.fact);
    }
  }
  return { carried: nextCarried, placed: nextPlaced };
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
}

/**
 * 这一拍结束时的可见事实：玩家最后写明的姿态和道具归属，以及每个人物
 * 这一拍真正做完、观众看得见的变化。只说话时沿用上一拍，不把对白记成动作。
 * 事实来自结算结果，不看最终正文。
 */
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

  const props = applyChanges(previousCarried, previousPlaced, facts.changes);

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
  if (props.carried.length > 0) {
    stage.push(joinFacts(STAGE_PLAYER_CARRY, props.carried));
  }
  if (props.placed.length > 0) {
    stage.push(joinFacts(STAGE_PLAYER_PROP, props.placed));
  }

  for (const id of director.present) {
    if (id === protagonist?.id) {
      continue;
    }
    if (stage.length >= SESSION_LIMITS.stage) {
      break;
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
    if (text !== "" && !stage.includes(text)) {
      stage.push(text);
    }
  }

  return stage.slice(0, SESSION_LIMITS.stage);
}
