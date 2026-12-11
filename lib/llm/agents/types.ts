import type { BeatThought, ClockItem, Mind } from "@/lib/session";
export type { BeatStep } from "@/lib/session";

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

/** 只收已经发生、看得见的玩家状态变化；没有把握时全空。 */
export interface PlayerFacts {
  position: string;
  positionSource?: string;
  changes: PlayerChange[];
}

/** 真正写进 stage 的玩家变化；歧义或没落地的道具变化不在 changes 里。 */
export interface SettledPlayer {
  position: string;
  changes: PlayerChange[];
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
