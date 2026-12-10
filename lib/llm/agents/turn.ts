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
  TurnTimings,
  WriterOutput,
} from "@/lib/llm/agents/types";
import { pickProtagonist } from "@/lib/llm/agents/shared";

export interface TurnInputV2 {
  bible: WorldBible;
  ledger: LedgerV2;
  recent: string[][];
  input: string;
  advance?: boolean;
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
  };
}

function toWriterInput(
  input: TurnInputV2,
  director: DirectorOutput,
  thoughts: Record<string, MindBeat>,
): WriterInput {
  return {
    bible: input.bible,
    ledger: input.ledger,
    recent: input.recent,
    input: input.input,
    advance: input.advance ?? false,
    director,
    thoughts,
    present: director.present,
  };
}

const QUOTED_PLAYER = /「[^」]*」|“[^”]*”|『[^』]*』|‘[^’]*’/g;
/** 玩家写了身体动作、移动，才更新「位置」；只说话就沿用上一拍。 */
const PLAYER_POSE_SIGNAL =
  /我[^。！？!?]{0,18}(?:起身|站起来|站起|站到|站在|站直|站回|坐着|坐下|坐上|坐回|躺在|躺回|趴|蹲下|蹲|跪|靠在|靠到|靠回|走到|走向|走回|跑|退回|退开|退到|上前|往前|挪到|移到|凑近|转身|回头|弯腰|直起身|回到|来到|上楼|下楼|进屋|出门|离开|换了个姿势)/;
/** 玩家写了拿放递接，才更新「道具」；没有写就不改道具归属。 */
const PLAYER_PROP_SIGNAL =
  /我[^。！？!?]{0,18}(?:伸手|抬手|抬起|举起|拿|拎|提起|提着|放回|放在|放下|搁下|摆回|挂回|递给|还给|接过|接住|抱住|扛起|搬起|捡起|抓起|推开|拉住|扶住|松手|穿上|脱下|搭|挂)/;

function clipStage(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SESSION_LIMITS.stageEntry);
}

/**
 * 这一拍结束时的可见事实：玩家最后写明的姿态和道具归属，以及每个人物
 * 这一拍真正做完、观众看得见的变化。只说话时沿用上一拍，不把对白记成动作。
 */
export function buildStage(
  input: TurnInputV2,
  director: DirectorOutput,
  thoughts: Record<string, MindBeat>,
): string[] {
  const protagonist = pickProtagonist(input.bible);
  const previous = input.ledger.stage;
  const factOf = (prefix: string): string | undefined =>
    previous.find((item) => item.startsWith(prefix));

  const stage: string[] = [];
  const narration = input.input.replace(QUOTED_PLAYER, "").trim();
  const cleaned = clipStage(
    narration
      .replace(/[说问答道喊][：:，,]?\s*$/, "")
      .replace(/[\s：:，,。！？!?]+$/, "")
      .trim(),
  );
  const poseChanged = cleaned !== "" && PLAYER_POSE_SIGNAL.test(narration);
  const propChanged = cleaned !== "" && PLAYER_PROP_SIGNAL.test(narration);
  const position = poseChanged
    ? `玩家位置：${cleaned}`
    : factOf("玩家位置：") ?? factOf("玩家：");
  const props = propChanged
    ? `玩家道具：${cleaned}`
    : factOf("玩家道具：");
  if (position !== undefined) {
    stage.push(position);
  }
  if (props !== undefined && props !== position) {
    stage.push(props);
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
    const thought = thoughts[id];
    const where = thought?.memory.whereabouts.trim() ?? "";
    const did = thought?.did.trim() || thought?.action.trim() || "";
    let fact = "";
    if (where !== "" && did !== "" && !where.includes(did) && !did.includes(where)) {
      fact = `${where}；${did}`;
    } else {
      fact = did || where;
    }
    const carried = factOf(`${character.name}：`);
    const text = clipStage(fact !== "" ? `${character.name}：${fact}` : carried ?? "");
    if (text !== "" && !stage.includes(text)) {
      stage.push(text);
    }
  }

  return stage.slice(0, SESSION_LIMITS.stage);
}

function buildNextLedger(
  input: TurnInputV2,
  director: DirectorOutput,
  writer: WriterOutput,
  thoughts: Record<string, MindBeat>,
): LedgerV2 {
  const minds: Record<string, Mind> = { ...input.ledger.minds };
  for (const [id, thought] of Object.entries(thoughts)) {
    minds[id] = thought.memory;
  }
  return {
    place: director.place.trim() === "" ? input.ledger.place : director.place,
    time: director.time.trim() === "" ? input.ledger.time : director.time,
    clockMinutes: input.ledger.clockMinutes,
    present: director.present,
    stage: buildStage(input, director, thoughts),
    recap: buildRecap(writer.paragraphs),
    clock: director.clock.slice(0, 3),
    minds,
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
    const thoughts: Record<string, MindBeat> = {};
    const mindIds = director.present.filter(
      (id) => id !== protagonist?.id,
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
      };
      thoughts[id] = buildMockMind(characterInput);
    }
    const writer = buildMockWriter(
      toWriterInput(input, director, thoughts),
    );
    const ledger = buildNextLedger(input, director, writer, thoughts);
    return {
      paragraphs: writer.paragraphs,
      ledger,
      ending: writer.ending,
      hint: writer.hint,
      thoughts,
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

  const mindsStart = Date.now();
  const mindIds = director.present.filter((id) => id !== protagonist?.id);
  const thoughts: Record<string, MindBeat> = {};
  const settled = await Promise.allSettled(
    mindIds.map(async (id) => {
      const character = input.bible.characters.find((item) => item.id === id);
      if (character === undefined) {
        throw new Error(`unknown-character:${id}`);
      }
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
      };
      const result = await runCharacterMind(characterInput);
      return { id, value: result.value, attempts: result.attempts };
    }),
  );

  for (const [index, outcome] of settled.entries()) {
    const id = mindIds[index];
    if (id === undefined) {
      continue;
    }
    if (outcome.status === "fulfilled") {
      const { value, attempts: used } = outcome.value;
      thoughts[id] = value;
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

  const writerStart = Date.now();
  const writerInput = toWriterInput(input, director, thoughts);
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
    ledger: buildNextLedger(input, director, writer, thoughts),
    ending: writer.ending,
    hint: writer.hint,
    thoughts,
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
