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
  pickProtagonist,
  type ChatMessage,
  type WriterCharacterLine,
} from "./prompts";
import { hasMoveSignal, repetitionRatio } from "./metrics";

const DEFAULT_BASE_URL = "https://api.deepseek.com/v1";
const DEFAULT_MODEL = "deepseek-flash";
const TIMEOUT_MS = 90_000;

export type OutcomeKind = "give" | "refuse" | "shift";

export interface BeatTask {
  id: string;
  want: string;
  how: string;
  outcome: OutcomeKind;
  result: string;
}

export interface Beat {
  /** 与 tasks 一一对应：每个出手的人都有自己的诉求。 */
  who: string[];
  tasks: BeatTask[];
  /** 旧版单任务格式（第四轮及以前的 jsonl）；新输出只写 tasks。 */
  task?: BeatTask;
  repeatKey: string;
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
  /** 输出是否兑现了 task.outcome；没有角色输出时为 false。 */
  outcomeHonored: boolean;
}

export type StageName = "director" | "character" | "writer" | "generate";

export interface StageFailure {
  stage: StageName;
  characterId?: string;
  code?: string;
  error: string;
}

export interface RunTurnInput {
  bible: WorldBible;
  ledger: Ledger;
  recent: string[][];
  input: string;
  turn: number;
  /** 前两拍的 task.want，按时间顺序，越靠后越近。 */
  previousWants?: string[];
  /** 前两拍的 repeatKey，与 previousWants 对齐。 */
  previousKeys?: string[];
  /** 前几拍的 outcome，与 previousKeys 对齐。 */
  previousOutcomes?: string[];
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
  /** 执笔没给 place/time，已用上一回合或设定推断兜底。 */
  placeUsedFallback: boolean;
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

export function tasksOf(beat: Beat | null): BeatTask[] {
  if (beat === null) {
    return [];
  }
  const tasks = Array.isArray(beat.tasks) ? beat.tasks : [];
  if (tasks.length > 0) {
    return tasks;
  }
  return beat.task === undefined ? [] : [beat.task];
}

function parseBeat(
  raw: unknown,
  presentIds: string[],
  protagonistId: string,
): Beat {
  const root = asRecord(raw);
  const beat = asRecord(root?.beat);
  if (beat === null) {
    throw new Error("没有 beat 对象");
  }
  const known = new Set(presentIds);
  const legacyTask = asRecord(beat.task);
  const rawTasks = Array.isArray(beat.tasks)
    ? beat.tasks
    : legacyTask === null
      ? []
      : [legacyTask];
  const seen = new Set<string>();
  const tasks: BeatTask[] = [];
  for (const item of rawTasks) {
    const record = asRecord(item);
    if (record === null) {
      continue;
    }
    const id = readText(record, "id");
    if (!known.has(id) || id === protagonistId || seen.has(id)) {
      continue;
    }
    const want = readText(record, "want");
    if (want === "") {
      throw new Error(`beat.tasks 里 ${id} 的 want 是空的`);
    }
    const outcome = readText(record, "outcome");
    if (outcome !== "give" && outcome !== "refuse" && outcome !== "shift") {
      throw new Error(`beat.tasks 里 ${id} 的 outcome 必须是 give / refuse / shift`);
    }
    seen.add(id);
    tasks.push({
      id,
      want,
      how: readText(record, "how"),
      outcome,
      result: readText(record, "result"),
    });
    if (tasks.length === 2) {
      break;
    }
  }
  if (tasks.length === 0) {
    throw new Error("beat.tasks 里没有合法的非主角在场人物");
  }
  const change = readText(beat, "change");
  if (change === "") {
    throw new Error("beat.change 是空的");
  }
  return {
    who: tasks.map((task) => task.id),
    tasks,
    repeatKey: readText(beat, "repeatKey"),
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

const DIRECTOR_REPEAT_RETRY =
  "系统判定：这一拍的 repeatKey 在本场已经出现过两次以上，超过「同一诉求最多两次」的上限。这一拍禁止再要同一个结果：tasks 里每一项的 want 都必须换成完全不同的事（离开、换话题、提出新要求），outcome 必须是 give 或 refuse，change 必须写成结果——沈知行已经回答、明确拒绝、或她改成条件；不许再写「逼他说清/认下来/答一句」。repeatKey 必须换新标签。如果再写同一个诉求，这一拍作废。";

const DIRECTOR_RESULT_RETRY =
  "系统判定：beat.tasks 里有 result 是空的。每一项的 result 都必须写清那个人自己这一拍具体拿到或失去什么、拒绝之后改谈什么、或换到什么新事，不能留空，也不能写「给一个交代」这类空话。";

const DIRECTOR_KEY_RETRY =
  "系统判定：beat.repeatKey 是空的。repeatKey 必须写 4–8 字，同一件事一直用同一个标签，换新诉求才换标签；没有它，本场的防重复就失效。";

const DIRECTOR_LAND_RETRY =
  "系统判定：这一拍已经是同一个诉求的第三拍，tasks 里还有 outcome=shift。同一个诉求进入第三拍之前必须落到 give 或 refuse：每一项都要写那个人真的交出一样具体的东西，或明确拒绝并说清之后改谈什么；不许再用 shift 把话题挪开。";

const DIRECTOR_TOPIC_RETRY =
  "系统判定：这一拍的 repeatKey 在本场已经给过结果（give 或 refuse），这一拍又把它捡回来。已经落地过的诉求不许再追：必须换新诉求或 shift，repeatKey 必须换新标签，change 必须是新的状态变化。";

const DIRECTOR_CHANGE_RETRY =
  "系统判定：这一拍的 change 和【本场已经落地的改变】里的某一条几乎一样，等于换词重复。change 必须写一个状态真的变了的改变：谁得到了什么、谁失去了什么、谁改了口、谁做了之前没做过的事。只换说法、换情绪、换人称不算。";

const DIRECTOR_TASKS_SAME_RETRY =
  "系统判定：beat.tasks 里两个人的 want 是同一件事换说法。两个同场人物各有自己的诉求时，两项必须不同，方向可以相反（一个人要拉，另一个人可以拆；一个人要争，另一个人可以让）；如果这一拍只有一件事，就只给一个 task，另一个人不要写进 tasks。";

const DIRECTOR_WITNESS_RETRY =
  "系统判定：beat.tasks 里有人物只想当见证、递水、在旁边看或替别人传话。这样的人不该进 tasks：每一项 want 都必须是那个人自己想要的，每一项 result 都必须是那个人自己拿到或失去的。要么给他一件自己的事，要么这一拍就别让他出手。";

function honorsOutcome(task: BeatTask, output: CharacterOutput): boolean {
  if (task.outcome === "give") {
    return output.gives.trim() !== "";
  }
  if (task.outcome === "refuse") {
    return output.refuses.trim() !== "";
  }
  return output.action.trim() !== "" || output.line.trim() !== "";
}

async function runDirector(
  input: RunTurnInput,
  presentIds: string[],
  failures: StageFailure[],
): Promise<Beat | null> {
  const previousWants = input.previousWants ?? [];
  const previousKeys = input.previousKeys ?? [];
  const previousOutcomes = input.previousOutcomes ?? [];
  let correction: string | null = null;
  let lastGood: Beat | null = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const messages = buildDirectorMessages({
        bible: input.bible,
        protagonistId: pickProtagonist(input.bible, undefined)?.id ?? "",
        ledger: input.ledger,
        recent: input.recent,
        input: input.input,
        presentIds,
        previousWants,
      });
      const attemptMessages =
        correction === null
          ? messages
          : [...messages, { role: "user" as const, content: correction }];
      const raw = await callModel(attemptMessages, 700);
      const beat = parseBeat(
        raw,
        presentIds,
        pickProtagonist(input.bible, undefined)?.id ?? "",
      );
      lastGood = beat;

      const sameKey = beat.repeatKey !== "";
      const keyUses = sameKey
        ? previousKeys.filter(
            (key) =>
              key !== "" &&
              (key === beat.repeatKey ||
                repetitionRatio(key, beat.repeatKey) >= 0.5),
          ).length
        : 0;
      const wantRatio = previousWants.reduce(
        (best, want) =>
          Math.max(
            best,
            ...beat.tasks.map((task) => repetitionRatio(task.want, want)),
          ),
        0,
      );
      const changeRatio = input.ledger.facts
        .slice(-8)
        .reduce(
          (best, fact) => Math.max(best, repetitionRatio(beat.change, fact)),
          0,
        );
      const previousKey = previousKeys[previousKeys.length - 1] ?? "";
      const previousOutcome = previousOutcomes[previousOutcomes.length - 1] ?? "";
      const sameLabel = (a: string, b: string): boolean =>
        a !== "" && b !== "" && (a === b || repetitionRatio(a, b) >= 0.5);
      const landedKeyUsed = sameKey
        ? previousKeys.some(
            (key, index) =>
              (previousOutcomes[index] === "give" ||
                previousOutcomes[index] === "refuse") &&
              sameLabel(key, beat.repeatKey),
          )
        : false;
      const followsLanded =
        (previousOutcome === "give" || previousOutcome === "refuse") &&
        sameKey &&
        sameLabel(previousKey, beat.repeatKey);

      const issues: string[] = [];
      if (beat.tasks.some((task) => task.result === "")) {
        issues.push(DIRECTOR_RESULT_RETRY);
      }
      if (beat.repeatKey === "") {
        issues.push(DIRECTOR_KEY_RETRY);
      }
      if (keyUses >= 2) {
        issues.push(DIRECTOR_REPEAT_RETRY);
      }
      if (keyUses >= 2 && beat.tasks.some((task) => task.outcome === "shift")) {
        issues.push(DIRECTOR_LAND_RETRY);
      }
      if (followsLanded || landedKeyUsed) {
        issues.push(DIRECTOR_TOPIC_RETRY);
      }
      if (changeRatio >= 0.6) {
        issues.push(DIRECTOR_CHANGE_RETRY);
      }
      if (wantRatio >= 0.6 && keyUses < 2) {
        issues.push(DIRECTOR_REPEAT_RETRY);
      }
      if (
        beat.tasks.length === 2 &&
        repetitionRatio(beat.tasks[0].want, beat.tasks[1].want) >= 0.6
      ) {
        issues.push(DIRECTOR_TASKS_SAME_RETRY);
      }
      if (
        beat.tasks.some((task) =>
          /见证|递水|旁观|看客|传话|旁白/.test(task.want),
        )
      ) {
        issues.push(DIRECTOR_WITNESS_RETRY);
      }

      if (issues.length > 0 && correction === null) {
        correction = [...new Set(issues)].join("\n\n");
        continue;
      }
      if (beat.repeatKey === "") {
        // 模型两次都漏了标签：用 want 前缀兜一个，至少让后面的防重复有得比。
        beat.repeatKey = beat.tasks[0].want.slice(0, 8);
      }
      return beat;
    } catch (error) {
      if (attempt === 3) {
        failures.push({ stage: "director", error: errorText(error) });
      }
    }
  }
  return lastGood;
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
    let retry: string | null = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const messages = buildCharacterMessages({
          character,
          protagonistName:
            pickProtagonist(input.bible, undefined)?.name ?? "主角",
          member,
          recent: input.recent,
          input: input.input,
          task,
        });
        const attemptMessages =
          retry === null
            ? messages
            : [...messages, { role: "user" as const, content: retry }];
        const raw = await callModel(attemptMessages, 600);
        output = parseCharacterOutput(raw);
        if (attempt === 1 && !honorsOutcome(task, output)) {
          retry =
            task.outcome === "give"
              ? `上一拍没有兑现 outcome=give：gives 是空的。这一拍必须真的交出一件具体的东西，并把交出的东西写进 gives；不许只写动作和台词。`
              : `上一拍没有兑现 outcome=refuse：refuses 是空的。这一拍必须明确拒绝，并把拒了什么、之后改谈什么写进 refuses。`;
          continue;
        }
        break;
      } catch (error) {
        if (attempt === 2) {
          failure = errorText(error);
          failures.push({ stage: "character", characterId: id, error: failure });
        }
      }
    }
  }
  return {
    id,
    name,
    output,
    ms: Date.now() - started,
    failure,
    outcomeHonored: output !== null && honorsOutcome(task, output),
  };
}

const WRITER_PLACE_RETRY =
  "上一次的 update 缺 place 或 time。这一次必须写出非空的 place 和 time：玩家这一回合明确移动了，就把 place 写成移动后的新位置；没有移动就原样沿用【账本现有地点与时间】里的值。第一回合用【第一个场景】里的具体地点和一个具体时间。";

const PLACE_HINTS = [
  "教学楼走廊",
  "走廊",
  "教室",
  "宿舍",
  "食堂",
  "楼梯间",
  "楼梯",
  "门口",
  "操场",
  "办公室",
  "房间",
  "大厅",
  "院子",
  "街道",
];

function fallbackPlaceTime(input: RunTurnInput): {
  place: string;
  time: string;
} {
  const place =
    input.ledger.place.trim() ||
    PLACE_HINTS.find((hint) => input.bible.firstScene.includes(hint)) ||
    "第一个场景";
  const time = input.ledger.time.trim() || "第一场开场";
  return { place, time };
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
  placeUsedFallback: boolean;
}> {
  const protagonist = pickProtagonist(input.bible, undefined);
  const messages = buildWriterMessages({
    bible: input.bible,
    protagonistId: protagonist?.id ?? "",
    playerMoved: hasMoveSignal(input.input),
    ledger: input.ledger,
    recent: input.recent,
    input: input.input,
    beat,
    characters,
    currentParagraphs: [],
  });

  let lastError: unknown = null;
  let placeUsedFallback = false;
  const suggested = fallbackPlaceTime(input);
  const placeRetry = `${WRITER_PLACE_RETRY}这一次 place 至少写到「${suggested.place}」，time 至少写到「${suggested.time}」；缺任何一个都算无效输出。`;
  const moveSignal = hasMoveSignal(input.input);
  const unchanged = (update: LedgerUpdate): boolean =>
    (update.place ?? "").trim() === input.ledger.place.trim() &&
    (update.time ?? "").trim() === input.ledger.time.trim();
  const moveRetry = (place: string): string =>
    `玩家这一回合明确移动了（「${input.input}」），但 update 的 place 还是「${place}」，等于没照办。这一次必须把 place 写成移动后的新位置：在「${place}」后面接上具体位置（例如「${place}·靠近楼梯口的一段」），或者直接写下一个地点；time 只能往前推，不能原样照抄。`;

  let retryContent = placeRetry;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const attemptMessages =
      attempt === 1
        ? messages
        : [...messages, { role: "user" as const, content: retryContent }];
    try {
      const raw = await callModel(attemptMessages, 3000);
      let parsed: {
        paragraphs: string[];
        update: LedgerUpdate;
        ending: string | null;
        hint: string | null;
      };
      let missingHint = false;
      try {
        parsed = parseTurnOutput(raw, input.bible);
      } catch (error) {
        if (!(error instanceof MissingHintError)) {
          throw error;
        }
        missingHint = true;
        parsed = {
          paragraphs: error.paragraphs,
          update: error.update,
          ending: error.ending,
          hint: "",
        };
      }

      const hasPlace = (parsed.update.place ?? "").trim() !== "";
      const hasTime = (parsed.update.time ?? "").trim() !== "";
      if ((!hasPlace || !hasTime) && attempt < 3) {
        retryContent = placeRetry;
        lastError = new Error("place/time 为空");
        continue;
      }
      if (moveSignal && unchanged(parsed.update) && attempt < 3) {
        retryContent = moveRetry(parsed.update.place ?? input.ledger.place);
        lastError = new Error("玩家移动了但 place/time 没变");
        continue;
      }

      let update = parsed.update;
      if (!hasPlace || !hasTime) {
        const fallback = fallbackPlaceTime(input);
        update = {
          ...update,
          place: hasPlace ? update.place : fallback.place,
          time: hasTime ? update.time : fallback.time,
        };
        placeUsedFallback = true;
      }
      if (missingHint) {
        failures.push({ stage: "writer", error: "缺少 hint，已用空串兜底" });
      }
      return {
        paragraphs: parsed.paragraphs,
        update,
        ending: parsed.ending,
        hint: parsed.hint,
        placeUsedFallback,
      };
    } catch (error) {
      lastError = error;
      retryContent = `上一次返回不是合法 JSON（${errorText(error)}）。只输出一个 JSON 对象，键为 scene / update / hint，不要 Markdown 代码块，不要解释。${WRITER_PLACE_RETRY}`;
      if (attempt === 3) {
        failures.push({ stage: "writer", error: errorText(error) });
      }
    }
  }

  const fallback = fallbackPlaceTime(input);
  return {
    paragraphs: [`（本回合执笔失败，未生成正文：${errorText(lastError)}）`],
    update: { place: fallback.place, time: fallback.time },
    ending: null,
    hint: "",
    placeUsedFallback: true,
  };
}

/** 跑一整回合 B：导演定节拍 → 角色回应 → 执笔成文并写账本。 */
export async function runTurn(input: RunTurnInput): Promise<RunTurnResult> {
  const failures: StageFailure[] = [];
  const protagonistId = pickProtagonist(input.bible, undefined)?.id ?? "";
  const presentIds = input.ledger.cast
    .map((member) => member.id)
    .filter((id) => id !== protagonistId);

  const directorStarted = Date.now();
  const beat = await runDirector(input, presentIds, failures);
  const directorMs = Date.now() - directorStarted;

  const characters: CharacterRun[] = [];
  const charactersStarted = Date.now();
  if (beat !== null) {
    for (const task of beat.tasks) {
      characters.push(await runCharacter(input, task.id, task, failures));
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
    placeUsedFallback: written.placeUsedFallback,
  };
}
