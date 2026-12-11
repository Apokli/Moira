import type {
  BeatThought,
  ClockItem,
  Mind,
  PendingHandoff,
} from "@/lib/session";
export type { BeatStep } from "@/lib/session";
export type { PendingHandoff } from "@/lib/session";

export interface Cue {
  id: string;
  cue: string;
}

/** 玩家这一句明确造成的道具位置/归属变化；source 是原文里的依据。 */
export interface PlayerChange {
  kind: "carry" | "prop";
  fact: string;
  source?: string;
}

/** 玩家把东西递向一个在场人物；这一步还没被对方接过。 */
export interface PlayerHandoff {
  /** 玩家递出动作的原文依据。 */
  fact: string;
  source?: string;
  /** 递出的东西（source 里的原字）。 */
  object: string;
  /** 打算交给的在场人物 id 或名字；结算时再校验。 */
  recipient: string;
}

/** 玩家把已经递出、还没被接过的物件收回；只清待接交接，不改归属。 */
export interface PlayerWithdrawal {
  /** 收回动作的原文依据。 */
  fact: string;
  source?: string;
  /** 收回的东西（source 里的原字）。 */
  object: string;
}

/** 只收已经发生、看得见的玩家状态变化；没有把握时全空。 */
export interface PlayerFacts {
  position: string;
  positionSource?: string;
  changes: PlayerChange[];
  /** 玩家这一句把东西递向某个在场人物；此时归属还没变。 */
  handoffs?: PlayerHandoff[];
  /** 玩家这一句把还没被接过的递出收回。 */
  withdrawals?: PlayerWithdrawal[];
  /** 托管续写里由 AI 主角产生的状态；不是玩家这一句的原文。 */
  origin?: "ai";
}

/** 这一拍的交接结果；confirmed 才真正易手。 */
export interface SettledHandoff extends PendingHandoff {
  confirmed: boolean;
}

/** 真正写进 stage 的玩家变化；歧义或没落地的道具变化不在 changes 里。 */
export interface SettledPlayer {
  position: string;
  changes: PlayerChange[];
  /** 这一拍的递出/接收结果；没人接过时 confirmed 为 false。 */
  handoffs?: SettledHandoff[];
  /**
   * 这些变化来自托管续写里的 AI 主角，而不是玩家这一句原文。
   * 执笔必须照已结算动作写，但不能把它们当成玩家新的表态。
   */
  origin?: "ai";
}

export interface DirectorOutput {
  present: string[];
  place: string;
  time: string;
  cue: Cue[];
  clock: ClockItem[];
  offstage: string[];
  /** 导演顺带从这一句里抽出的玩家状态变化；旧输出和失败时没有这一项。 */
  player?: PlayerFacts;
}

export interface MindBeat extends BeatThought {
  memory: Mind;
}

export interface WriterOutput {
  paragraphs: string[];
  hint: string;
  ending: string | null;
}

export interface MindFailure {
  id: string;
  reason: string;
}

export interface TurnTimings {
  director: number;
  minds: number;
  writer: number;
  total: number;
}
