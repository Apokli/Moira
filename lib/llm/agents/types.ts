import type { BeatThought, ClockItem, Mind } from "@/lib/session";
export type { BeatStep } from "@/lib/session";

export interface Cue {
  id: string;
  cue: string;
}

export interface DirectorOutput {
  present: string[];
  place: string;
  time: string;
  cue: Cue[];
  clock: ClockItem[];
  offstage: string[];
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
