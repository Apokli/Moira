import { SESSION_LIMITS, type LedgerV2, type Mind } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import { resolveProvider, type ProviderName } from "@/lib/llm/provider";
import {
  fallbackDirector,
  runDirector,
  type DirectorInput,
} from "@/lib/llm/agents/director";
import {
  runCharacterMind,
  type CharacterInput,
} from "@/lib/llm/agents/character";
import {
  fallbackWriter,
  runWriter,
  type WriterInput,
} from "@/lib/llm/agents/writer";
import {
  buildMockDirector,
  buildMockMind,
  buildMockWriter,
} from "@/lib/llm/agents/mock";
import type {
  DirectorOutput,
  MindBeat,
  MindFailure,
  SettledPlayer,
  TurnTimings,
  WriterOutput,
} from "@/lib/llm/agents/types";
import { pickProtagonist } from "@/lib/llm/agents/shared";
import { resolvePlayerAnchor } from "@/lib/llm/agents/playerAnchor";
import { pendingOffersFor, resolveBeat } from "@/lib/llm/agents/resolve";
import { suppressEnding } from "@/lib/story-ending-policy";
import {
  buildBeatStage,
  type ResolvedBeat,
} from "@/lib/llm/agents/stageState";

export { buildStage } from "@/lib/llm/agents/stageState";
export { pendingOffersFor, resolveBeat } from "@/lib/llm/agents/resolve";

export interface TurnInputV2 {
  bible: WorldBible;
  ledger: LedgerV2;
  recent: string[][];
  input: string;
  advance?: boolean;
  /**
   * 客户端从真实 scenes 里选出的、主角最近一次明确表态。
   * 当前 input 优先；快进/空继续时才会用到它。旧调用方可以不给。
   */
  playerAnchor?: string;
  /**
   * 这一拍生效的场景指导。只是场外排法，不是玩家动作、台词或同意；
   * 旧调用方不给时沿用账本里的指导，快进时由 API 层传空。
   */
  direction?: string;
  /**
   * 托管续写：玩家没有写这一拍，也不是快进。API 层保证 input 为空；
   * 主角不新增动作/锚点，只用历史里最近一次明确表态。
   */
  auto?: boolean;
}

export interface TurnResultV2 {
  paragraphs: string[];
  ledger: LedgerV2;
  ending: string | null;
  hint: string | null;
  /** 这一拍在场人物的想法；只读抽屉用。主角不在这里。 */
  thoughts: Record<string, MindBeat>;
  provider: ProviderName;
  attempts: number;
  timings: TurnTimings;
  failures: MindFailure[];
}

function emptyMind(): Mind {
  return {
    mood: "",
    view: [],
    knows: [],
    owes: [],
    state: [],
    wanted: [],
    lastSeen: 0,
    whereabouts: "",
  };
}

/** 上回说到：这一场最后三句，每句最多 60 字。 */
export function buildRecap(paragraphs: string[]): string[] {
  const sentences = paragraphs
    .join("")
    .split(/(?<=[。！？!?])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");
  return sentences.slice(-3).map((sentence) => sentence.slice(0, 60));
}

function toDirectorInput(input: TurnInputV2): DirectorInput {
  return {
    bible: input.bible,
    ledger: input.ledger,
    recent: input.recent,
    input: input.input,
    advance: input.advance ?? false,
    auto: input.auto === true,
    direction: effectiveDirection(input),
    playerAnchor: resolvePlayerAnchor(
      input.input,
      input.advance ?? false,
      input.playerAnchor,
    ),
  };
}

/** 快进一律清空；未显式给出方向时沿用账本里的这一场指导。 */
function effectiveDirection(input: TurnInputV2): string {
  if (input.advance === true) {
    return "";
  }
  if (input.direction !== undefined) {
    return input.direction.trim();
  }
  return (input.ledger.direction ?? "").trim();
}

function toWriterInput(
  input: TurnInputV2,
  director: DirectorOutput,
  thoughts: Record<string, MindBeat>,
  stage: string[] | undefined,
  player: SettledPlayer,
  settledStage: boolean,
): WriterInput {
  return {
    bible: input.bible,
    ledger:
      stage === undefined ? input.ledger : { ...input.ledger, stage },
    recent: input.recent,
    input: input.input,
    advance: input.advance ?? false,
    director,
    thoughts,
    present: director.present,
    player,
    settledStage,
    playerAnchor: resolvePlayerAnchor(
      input.input,
      input.advance ?? false,
      input.playerAnchor,
    ),
    direction: effectiveDirection(input),
    auto: input.auto === true,
  };
}

export function buildWriterInput(
  input: TurnInputV2,
  director: DirectorOutput,
  resolution: ResolvedBeat,
): { input: WriterInput; stage: string[] } {
  const beat = buildBeatStage(input, director, resolution);
  return {
    stage: beat.stage,
    input: toWriterInput(
      input,
      director,
      resolution.thoughts,
      resolution.moved ? beat.stage : undefined,
      beat.player,
      resolution.moved,
    ),
  };
}

export function buildNextLedger(
  input: TurnInputV2,
  director: DirectorOutput,
  writer: WriterOutput,
  resolution: ResolvedBeat,
  stage: string[],
): LedgerV2 {
  const minds: Record<string, Mind> = { ...input.ledger.minds };
  for (const [id, thought] of Object.entries(resolution.thoughts)) {
    minds[id] = thought.memory;
  }
  const direction = resolution.moved
    ? ""
    : effectiveDirection(input).trim().slice(0, SESSION_LIMITS.directionChars);
  return {
    place: director.place.trim() === "" ? input.ledger.place : director.place,
    time: director.time.trim() === "" ? input.ledger.time : director.time,
    clockMinutes: input.ledger.clockMinutes,
    present: director.present,
    stage,
    pendingHandoffs: resolution.pending,
    recap: buildRecap(writer.paragraphs),
    clock: director.clock.slice(0, 3),
    minds,
    // 指导只属于当前这一场：真正换场/快进后清空，场景内挪位置仍保留。
    ...(direction === "" ? {} : { direction }),
  };
}

/**
 * v2 回合：导演 1 次 → 人物并行 N 次 → 执笔 1 次。
 * 单个人物失败不拖垮整拍：用她上一拍的 memory + 空 action 继续。
 */
export async function generateTurnV2(
  input: TurnInputV2,
): Promise<TurnResultV2> {
  const provider = resolveProvider();
  const startedAt = Date.now();
  const failures: MindFailure[] = [];
  const protagonist = pickProtagonist(input.bible);

  if (provider === "mock") {
    const director = buildMockDirector(toDirectorInput(input));
    const pendingOffers = pendingOffersFor(input, director);
    const thoughts: Record<string, MindBeat> = {};
    const mindIds = director.present.filter(
      (id) => input.auto === true || id !== protagonist?.id,
    );
    for (const id of mindIds) {
      const character = input.bible.characters.find((item) => item.id === id);
      if (character === undefined) {
        continue;
      }
      const characterInput: CharacterInput = {
        bible: input.bible,
        ledger: input.ledger,
        recent: input.recent,
        input: input.input,
        character,
        protagonist,
        cue:
          director.cue.find((entry) => entry.id === id)?.cue ?? "",
        clock: director.clock,
        place: director.place,
        time: director.time,
        pendingOffers,
        direction: effectiveDirection(input),
        auto: input.auto === true,
        autoProtagonist: input.auto === true && id === protagonist?.id,
        playerAnchor: resolvePlayerAnchor(
          input.input,
          input.advance ?? false,
          input.playerAnchor,
        ),
      };
      const thought = buildMockMind(characterInput);
      thoughts[id] =
        characterInput.autoProtagonist === true
          ? { ...thought, origin: "ai" }
          : thought;
    }
    const resolution = resolveBeat(input, director, thoughts);
    const writerBundle = buildWriterInput(input, director, resolution);
    const writer = buildMockWriter(writerBundle.input);
    const ledger = buildNextLedger(
      input,
      director,
      writer,
      resolution,
      writerBundle.stage,
    );
    return {
      paragraphs: writer.paragraphs,
      ledger,
      ending: suppressEnding(writer.ending),
      hint: writer.hint,
      thoughts: resolution.thoughts,
      provider,
      attempts: 3,
      timings: {
        director: 0,
        minds: 0,
        writer: 0,
        total: Date.now() - startedAt,
      },
      failures,
    };
  }

  let attempts = 0;
  const directorStart = Date.now();
  let director: DirectorOutput;
  try {
    const result = await runDirector(toDirectorInput(input));
    director = result.output;
    attempts += result.attempts;
  } catch (error) {
    director = fallbackDirector(toDirectorInput(input));
    console.info(
      `[api/turn] v2-director-fallback reason=${
        error instanceof Error && error.message.includes("JSON")
          ? "invalid-json"
          : "stage-failed"
      }`,
    );
  }
  const directorMs = Date.now() - directorStart;

  const pendingOffers = pendingOffersFor(input, director);
  const mindsStart = Date.now();
  const mindIds = director.present.filter(
    (id) => input.auto === true || id !== protagonist?.id,
  );
  const thoughts: Record<string, MindBeat> = {};
  const settled = await Promise.allSettled(
    mindIds.map(async (id) => {
      const character = input.bible.characters.find((item) => item.id === id);
      if (character === undefined) {
        throw new Error(`unknown-character:${id}`);
      }
      const autoProtagonist = input.auto === true && id === protagonist?.id;
      const characterInput: CharacterInput = {
        bible: input.bible,
        ledger: input.ledger,
        recent: input.recent,
        input: input.input,
        character,
        protagonist,
        cue: director.cue.find((entry) => entry.id === id)?.cue ?? "",
        clock: director.clock,
        place: director.place,
        time: director.time,
        pendingOffers,
        direction: effectiveDirection(input),
        auto: input.auto === true,
        autoProtagonist,
        playerAnchor: resolvePlayerAnchor(
          input.input,
          input.advance ?? false,
          input.playerAnchor,
        ),
      };
      const result = await runCharacterMind(characterInput);
      return {
        id,
        autoProtagonist,
        value: result.value,
        attempts: result.attempts,
      };
    }),
  );

  for (const [index, outcome] of settled.entries()) {
    const id = mindIds[index];
    if (id === undefined) {
      continue;
    }
    if (outcome.status === "fulfilled") {
      const { value, attempts: used, autoProtagonist } = outcome.value;
      thoughts[id] = autoProtagonist ? { ...value, origin: "ai" } : value;
      attempts += used;
      continue;
    }
    const previous = input.ledger.minds[id];
    const name =
      input.bible.characters.find((item) => item.id === id)?.name ?? id;
    thoughts[id] = {
      mood: "她这一拍没有接上。",
      want: previous?.wanted[0] ?? "",
      action: "",
      line: "",
      silent: "",
      did: "",
      memory: previous === undefined ? emptyMind() : previous,
    };
    failures.push({ id, reason: "mind-failed" });
    console.info(`[api/turn] v2-mind-fallback id=${id} name=${name}`);
    attempts += 1;
  }
  const mindsMs = Date.now() - mindsStart;

  const resolution = resolveBeat(input, director, thoughts);
  if (resolution.dropped.length > 0) {
    console.info(
      `[api/turn] v2-resolve dropped=${resolution.dropped
        .map((entry) => `${entry.id}:${entry.reason}`)
        .join(",")}`,
    );
  }

  const writerStart = Date.now();
  const writerBundle = buildWriterInput(input, director, resolution);
  const writerInput = writerBundle.input;
  let writer: WriterOutput;
  try {
    const result = await runWriter(writerInput);
    writer = result.value;
    attempts += result.attempts;
  } catch (error) {
    writer = fallbackWriter(writerInput);
    console.info(
      `[api/turn] v2-writer-fallback reason=${
        error instanceof Error && error.message.includes("复读")
          ? "echo"
          : "stage-failed"
      }`,
    );
    attempts += 2;
  }
  const writerMs = Date.now() - writerStart;

  return {
    paragraphs: writer.paragraphs,
    ledger: buildNextLedger(
      input,
      director,
      writer,
      resolution,
      writerBundle.stage,
    ),
    ending: suppressEnding(writer.ending),
    hint: writer.hint,
    thoughts: resolution.thoughts,
    provider,
    attempts,
    timings: {
      director: directorMs,
      minds: mindsMs,
      writer: writerMs,
      total: Date.now() - startedAt,
    },
    failures,
  };
}
