import { SESSION_LIMITS, type LedgerV2 } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import type { DirectorOutput, MindBeat } from "@/lib/llm/agents/types";
import { pickProtagonist } from "@/lib/llm/agents/shared";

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
const CLAUSE_SPLIT = /[，,；;。！？!?]+/;
const LEADING_FILLER =
  /^(?:然后|接着|随后|于是|又|便|就|才|先|再|跟着|当即|立刻|马上)+/;
const SUBJECT = /^(?:我|我们|咱们|咱)(?:自己)?/;

/** 只认明确的姿态/移动词；不把「看我」这类视线动作当成换姿势。 */
const POSE_VERB =
  /起身|站起来|站起|站到|站在|站直|站回|坐起来|坐着|坐下|坐上|坐回|躺在|躺回|躺下|趴下|趴着|趴|蹲下|蹲着|蹲|跪下|跪着|跪|靠在|靠到|靠回|走到|走向|走回|跑|退回|退开|退到|上前|往前|挪到|移到|凑近|转身|回头|弯腰|直起身|回到|来到|上楼|下楼|进屋|出门|离开|停下|停住/;

/** 拿放递接这一类会改变道具归属或位置的动作；少收单字动词，避免「提前」「挂念」。 */
const PROP_VERB =
  /拿起|拎起|提着|拎着|提起|接过|接住|抱住|扛起|扛着|搬起|捡起|抓起|穿上|披上|戴上|带上|带走|收起|收进|握住|拿着|放回|放在|放到|放下|搁下|搁在|摆回|摆到|挂回|挂到|递给|还给|交回|交到|扔|丢|塞|搭在|搭到|拿|拎/;

/** 姿态句里出现这些词，后面的内容属于道具动作，不并进「玩家位置」。 */
const PROP_CUT =
  /把|将|拿起|拎起|提着|拎着|提起|接过|接住|抱住|扛起|扛着|搬起|捡起|抓起|穿上|披上|戴上|带上|带走|收起|收进|握住|拿着|放回|放在|放到|放下|搁下|搁在|摆回|摆到|挂回|挂到|递给|还给|扔|丢|塞|搭在|搭到|拿|拎/;

/** 姿态之后的目的/视线动作也不并进「玩家位置」。 */
const POSITION_TAIL_CUT = /看|望|盯|听|等|说|问|答|喊|笑|点头|摇头/;

const DONE_BLOCK =
  /没有|没|未|别|不要|不必|不用|并未|不曾|不再|不想|不打算|不准备|想|要|打算|准备|试图|试着|差点|险些|几乎/;
const BODY_OR_MIND =
  /^(?:视线|目光|眼神|话|声音|呼吸|心跳|脚步|身体|重心|注意力|手|脚|头|脸|眼睛|肩|腰|背|嘴|牙)/;
const MIND_OBJECT = /视线|目光|眼神|注意力|念头|思绪|呼吸|心跳/;

const PLACE_VERB =
  /放回|放在|放到|放下|搁下|搁在|摆回|摆到|挂回|挂到|递给|还给|交回|交到|扔|丢|塞|脱下|摘下|取下/;
const CARRY_VERB =
  /拿起|拎起|提着|拎着|提起|接过|接住|抱住|扛起|扛着|搬起|捡起|抓起|穿上|披上|戴上|带上|带走|收起|收进|握住|拿着|拿|拎/;
const WORN_ON_BODY = /(?:搭|挂|穿|戴)(?:在|到)?(?:肩|身上|手臂|手腕|脖子|颈|怀|背|头|腰)/;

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

/** 动词前的否定/愿望/未完成信号；「不得不」「忍不住」不算否定。 */
function blocked(clause: string, index: number): boolean {
  const before = clause
    .slice(0, index)
    .replace(/不得不|忍不住|不由得|禁不住/g, "");
  return DONE_BLOCK.test(before) || /(?:^|[，,；;\s])不$/.test(before);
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

function isCarried(fact: string): boolean {
  if (PLACE_VERB.test(fact)) {
    return false;
  }
  if (CARRY_VERB.test(fact) || WORN_ON_BODY.test(fact)) {
    return true;
  }
  return false;
}

export interface PlayerChange {
  kind: "carry" | "prop";
  fact: string;
}

export interface PlayerFacts {
  position: string;
  changes: PlayerChange[];
}

/** 从玩家这一句里只取已经做完、看得见的姿态和道具变化。 */
export function extractPlayerFacts(input: string): PlayerFacts {
  const text = input.replace(QUOTED, " ").trim();
  if (text === "") {
    return { position: "", changes: [] };
  }

  let position = "";
  const changes: PlayerChange[] = [];
  for (const rawClause of text.split(CLAUSE_SPLIT)) {
    let clause = rawClause.trim();
    if (clause === "") {
      continue;
    }
    clause = clause.replace(LEADING_FILLER, "").trim();
    clause = clause.replace(SUBJECT, "").trim();
    if (clause === "") {
      continue;
    }

    const poseIndex = clause.search(POSE_VERB);
    if (poseIndex >= 0 && !blocked(clause, poseIndex)) {
      let segment = clause.slice(poseIndex);
      const propCut = segment.search(PROP_CUT);
      if (propCut > 0) {
        segment = segment.slice(0, propCut);
      }
      const tailCut = segment.search(POSITION_TAIL_CUT);
      if (tailCut > 0) {
        segment = segment.slice(0, tailCut);
      }
      segment = clip(segment);
      if (segment !== "") {
        position = segment;
      }
    }

    const propIndex = clause.search(PROP_VERB);
    if (propIndex >= 0 && !blocked(clause, propIndex)) {
      const baIndex = clause.search(/把|将/);
      const fact = clip(
        baIndex >= 0 && baIndex < propIndex
          ? clause.slice(baIndex + 1)
          : clause.slice(propIndex),
      );
      if (
        fact !== "" &&
        !BODY_OR_MIND.test(fact) &&
        !MIND_OBJECT.test(fact)
      ) {
        changes.push({
          kind: isCarried(fact) ? "carry" : "prop",
          fact,
        });
      }
    }
  }

  return { position, changes };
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
  return clip(`${prefix}${facts.filter((fact) => fact !== "").join("；")}`);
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

  const previousCarried = previous
    .map((item) => stripPrefix(item, STAGE_PLAYER_CARRY))
    .filter((item) => item !== "");
  const previousPlaced = moved
    ? []
    : previous
        .map((item) => stripPrefix(item, STAGE_PLAYER_PROP))
        .filter((item) => item !== "");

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
