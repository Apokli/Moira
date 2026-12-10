import {
  MissingHintError,
  mergeLedger,
  parseTurnOutput,
  type Ledger,
  type LedgerUpdate,
} from "../../../lib/session";
import type { WorldBible } from "../../../lib/world";
import {
  buildCharacterMessages,
  buildDirectorMessages,
  buildWriterMessages,
  type ChatMessage,
  type WriterCharacterLine,
} from "./prompts";

const DEFAULT_BASE_URL = "https://api.deepseek.com/v1";
const DEFAULT_MODEL = "deepseek-flash";
const TIMEOUT_MS = 90_000;

export interface BeatTask {
  id: string;
  want: string;
  how: string;
}

export interface Beat {
  who: string[];
  task: BeatTask;
  change: string;
  hook: string;
  scene: "继续" | "收尾";
}

export interface CharacterOutput {
  action: string;
  line: string;
  silent: string;
  gives: string;
  refuses: string;
}

export interface CharacterRun {
  id: string;
  name: string;
  output: CharacterOutput | null;
  ms: number;
  failure?: string;
}

export type StageName = "director" | "character" | "writer" | "generate";

export interface StageFailure {
  stage: StageName;
  characterId?: string;
  error: string;
}

export interface RunTurnInput {
  bible: WorldBible;
  ledger: Ledger;
  recent: string[][];
  input: string;
  turn: number;
}

export interface RunTurnResult {
  paragraphs: string[];
  ledger: Ledger;
  update: LedgerUpdate;
  ending: string | null;
  hint: string | null;
  beat: Beat | null;
  characters: CharacterRun[];
  stageMs: Partial<Record<"director" | "characters" | "writer", number>>;
  failures: StageFailure[];
}

/* ------------------------------------------------------------------ */
/* 上游调用：只从进程环境变量读 key，和 lib/llm/compat.ts 用同一套配置。 */
/* ------------------------------------------------------------------ */

function stripCodeFence(content: string): string {
  let text = content.trim();
  if (text.startsWith("```")) {
    text = text.slice(3);
    text = text.replace(/^[a-zA-Z0-9_-]*[ \t]*\r?\n/, "");
  }
  if (text.endsWith("```")) {
    text = text.slice(0, -3);
  }
  return text.trim();
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 300);
}

async function callModel(
  messages: ChatMessage[],
  maxTokens: number,
): Promise<unknown> {
  const apiKey = process.env.MOIRA_LLM_API_KEY?.trim() ?? "";
  if (apiKey === "") {
    throw new Error("未配置 MOIRA_LLM_API_KEY");
  }
  const baseUrl = (
    process.env.MOIRA_LLM_BASE_URL?.trim() || DEFAULT_BASE_URL
  ).replace(/\/+$/, "");
  const model = process.env.MOIRA_LLM_MODEL?.trim() || DEFAULT_MODEL;
  const thinking =
    process.env.MOIRA_LLM_THINKING?.trim() === "enabled" ? "enabled" : "disabled";

  const requestBody: Record<string, unknown> = {
    model,
    messages,
    max_tokens: maxTokens,
    response_format: { type: "json_object" },
    thinking: { type: thinking },
  };
  if (thinking === "disabled") {
    requestBody.temperature = 1.0;
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`上游返回 ${response.status}`);
  }
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new Error("上游没有给出正文");
  }
  try {
    return JSON.parse(stripCodeFence(content)) as unknown;
  } catch {
    throw new Error("上游返回的不是合法 JSON");
  }
}

/* ------------------------------------------------------------------ */
/* token 采集：包一层 fetch，兼容 generateTurn 内部的重试。            */
/* ------------------------------------------------------------------ */

export interface UsageRecord {
  promptTokens: number;
  completionTokens: number;
}

const usageRecords: UsageRecord[] = [];
let recorderInstalled = false;

export function installUsageRecorder(): void {
  if (recorderInstalled) {
    return;
  }
  recorderInstalled = true;
  const original = globalThis.fetch;
  const wrapped = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const response = await original(input, init);
    const url = typeof input === "string" ? input : String(input);
    if (url.includes("/chat/completions")) {
      try {
        const payload = (await response.clone().json()) as {
          usage?: {
            prompt_tokens?: unknown;
            completion_tokens?: unknown;
          };
        };
        const promptTokens = payload.usage?.prompt_tokens;
        const completionTokens = payload.usage?.completion_tokens;
        usageRecords.push({
          promptTokens:
            typeof promptTokens === "number" ? promptTokens : 0,
          completionTokens:
            typeof completionTokens === "number" ? completionTokens : 0,
        });
      } catch {
        usageRecords.push({ promptTokens: 0, completionTokens: 0 });
      }
    }
    return response;
  };
  (globalThis as { fetch: typeof fetch }).fetch = wrapped;
}

export function usageCursor(): number {
  return usageRecords.length;
}

export function usageSince(cursor: number): {
  prompt: number;
  completion: number;
  calls: number;
} {
  const slice = usageRecords.slice(cursor);
  return {
    prompt: slice.reduce((sum, item) => sum + item.promptTokens, 0),
    completion: slice.reduce((sum, item) => sum + item.completionTokens, 0),
    calls: slice.length,
  };
}

/* ------------------------------------------------------------------ */
/* 解析：导演、角色、执笔三段都只认契约里的键。                       */
/* ------------------------------------------------------------------ */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readText(record: Record<string, unknown> | null, key: string): string {
  const value = record?.[key];
  return typeof value === "string" ? value.trim() : "";
}

function parseBeat(raw: unknown, presentIds: string[]): Beat {
  const root = asRecord(raw);
  const beat = asRecord(root?.beat);
  if (beat === null) {
    throw new Error("没有 beat 对象");
  }
  const known = new Set(presentIds);
  const rawWho = Array.isArray(beat.who) ? beat.who : [];
  const who = [
    ...new Set(
      rawWho.filter(
        (item): item is string => typeof item === "string" && known.has(item),
      ),
    ),
  ].slice(0, 2);
  if (who.length === 0) {
    throw new Error("beat.who 里没有合法的在场人物 id");
  }
  const task = asRecord(beat.task);
  const taskId = readText(task, "id");
  const want = readText(task, "want");
  if (want === "") {
    throw new Error("beat.task.want 是空的");
  }
  const change = readText(beat, "change");
  if (change === "") {
    throw new Error("beat.change 是空的");
  }
  return {
    who,
    task: {
      id: who.includes(taskId) ? taskId : who[0],
      want,
      how: readText(task, "how"),
    },
    change,
    hook: readText(beat, "hook"),
    scene: readText(beat, "scene") === "收尾" ? "收尾" : "继续",
  };
}

function parseCharacterOutput(raw: unknown): CharacterOutput {
  const record = asRecord(raw);
  if (record === null) {
    throw new Error("没有角色输出对象");
  }
  const output: CharacterOutput = {
    action: readText(record, "action"),
    line: readText(record, "line"),
    silent: readText(record, "silent"),
    gives: readText(record, "gives"),
    refuses: readText(record, "refuses"),
  };
  if (
    output.action === "" &&
    output.line === "" &&
    output.gives === "" &&
    output.refuses === ""
  ) {
    throw new Error("角色没有给出任何动作或台词");
  }
  return output;
}

/* ------------------------------------------------------------------ */
/* B 引擎：导演 → 角色 agent → 执笔。                                 */
/* ------------------------------------------------------------------ */

async function runDirector(
  input: RunTurnInput,
  presentIds: string[],
  failures: StageFailure[],
): Promise<Beat | null> {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const raw = await callModel(
        buildDirectorMessages({
          bible: input.bible,
          ledger: input.ledger,
          recent: input.recent,
          input: input.input,
          presentIds,
        }),
        700,
      );
      return parseBeat(raw, presentIds);
    } catch (error) {
      if (attempt === 2) {
        failures.push({ stage: "director", error: errorText(error) });
      }
    }
  }
  return null;
}

async function runCharacter(
  input: RunTurnInput,
  id: string,
  task: BeatTask,
  failures: StageFailure[],
): Promise<CharacterRun> {
  const character = input.bible.characters.find((item) => item.id === id);
  const name = character?.name ?? id;
  const started = Date.now();
  let output: CharacterOutput | null = null;
  let failure: string | undefined;
  if (character === undefined) {
    failure = "账本里的人物不在设定里";
  } else {
    const member = input.ledger.cast.find((item) => item.id === id);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const raw = await callModel(
          buildCharacterMessages({
            character,
            member,
            recent: input.recent,
            input: input.input,
            task,
          }),
          600,
        );
        output = parseCharacterOutput(raw);
        break;
      } catch (error) {
        if (attempt === 2) {
          failure = errorText(error);
          failures.push({ stage: "character", characterId: id, error: failure });
        }
      }
    }
  }
  return { id, name, output, ms: Date.now() - started, failure };
}

async function runWriter(
  input: RunTurnInput,
  beat: Beat | null,
  characters: WriterCharacterLine[],
  failures: StageFailure[],
): Promise<{
  paragraphs: string[];
  update: LedgerUpdate;
  ending: string | null;
  hint: string | null;
}> {
  const messages = buildWriterMessages({
    ledger: input.ledger,
    recent: input.recent,
    input: input.input,
    beat,
    characters,
    currentParagraphs: [],
  });

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const raw = await callModel(messages, 2200);
      try {
        const parsed = parseTurnOutput(raw, input.bible);
        return {
          paragraphs: parsed.paragraphs,
          update: parsed.update,
          ending: parsed.ending,
          hint: parsed.hint,
        };
      } catch (error) {
        if (error instanceof MissingHintError) {
          failures.push({ stage: "writer", error: "缺少 hint，已用空串兜底" });
          return {
            paragraphs: error.paragraphs,
            update: error.update,
            ending: error.ending,
            hint: "",
          };
        }
        throw error;
      }
    } catch (error) {
      lastError = error;
      if (attempt === 2) {
        failures.push({ stage: "writer", error: errorText(error) });
      }
    }
  }
  return {
    paragraphs: [`（本回合执笔失败，未生成正文：${errorText(lastError)}）`],
    update: {},
    ending: null,
    hint: "",
  };
}

/** 跑一整回合 B：导演定节拍 → 角色回应 → 执笔成文并写账本。 */
export async function runTurn(input: RunTurnInput): Promise<RunTurnResult> {
  const failures: StageFailure[] = [];
  const presentIds = input.ledger.cast.map((member) => member.id);

  const directorStarted = Date.now();
  const beat = await runDirector(input, presentIds, failures);
  const directorMs = Date.now() - directorStarted;

  const characters: CharacterRun[] = [];
  const charactersStarted = Date.now();
  if (beat !== null) {
    for (const id of beat.who) {
      characters.push(await runCharacter(input, id, beat.task, failures));
    }
  }
  const charactersMs = Date.now() - charactersStarted;

  const writerCharacters: WriterCharacterLine[] = characters
    .filter(
      (item): item is CharacterRun & { output: CharacterOutput } =>
        item.output !== null,
    )
    .map((item) => ({ id: item.id, name: item.name, output: item.output }));

  const writerStarted = Date.now();
  const written = await runWriter(input, beat, writerCharacters, failures);
  const writerMs = Date.now() - writerStarted;

  return {
    paragraphs: written.paragraphs,
    ledger: mergeLedger(input.ledger, written.update, input.bible),
    update: written.update,
    ending: written.ending,
    hint: written.hint,
    beat,
    characters,
    stageMs: {
      director: directorMs,
      characters: charactersMs,
      writer: writerMs,
    },
    failures,
  };
}
