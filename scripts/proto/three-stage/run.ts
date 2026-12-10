import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { generateTurn } from "../../../lib/llm/turn";
import type { Ledger, LedgerUpdate } from "../../../lib/session";
import { parseWorldBible, type WorldBible } from "../../../lib/world";
import { measureTurn, repetitionRatio, type TurnMetrics } from "./metrics";
import {
  installUsageRecorder,
  runTurn,
  tasksOf,
  usageCursor,
  usageSince,
  type Beat,
  type CharacterOutput,
  type StageFailure,
} from "./pipeline";

type Engine = "a" | "b";

interface CharacterRecord {
  id: string;
  name: string;
  ms: number;
  output: CharacterOutput | null;
  failure?: string;
}

interface TurnRecord {
  engine: Engine;
  turn: number;
  input: string;
  ms: number;
  stageMs: Record<string, number>;
  tokens: { prompt: number; completion: number; calls: number };
  paragraphs: string[];
  hint: string | null;
  ending: string | null;
  beat: Beat | null;
  characters: CharacterRecord[];
  ledger: Ledger;
  update: LedgerUpdate | null;
  factsAdded: string[];
  gives: string[];
  metrics: TurnMetrics;
  failures: StageFailure[];
  violations: TurnViolation[];
  /** 这一拍的 outcome；A 引擎为 null。 */
  outcomeKind: string | null;
  /** 连续 outcome=refuse 的当前长度；非 refuse 归零。 */
  refuseStreak: number;
  /** 角色输出是否兑现 outcome；A 引擎为 null。 */
  outcomeHonored: boolean | null;
}

interface TurnViolation {
  code: "place-empty" | "player-move-ignored" | "director-repeat";
  detail: string;
}

interface Options {
  engine: Engine;
  bible: string;
  inputs: string;
  out: string;
  turns: number;
  summaryOnly: boolean;
}

const ENV_FILE = "C:/Users/banha/.secrets/moira-llm.env";

function usage(message: string): never {
  console.error(message);
  process.exit(2);
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    engine: "a",
    bible: "",
    inputs: "",
    out: path.join(os.tmpdir(), "moira-proto-out"),
    turns: 10,
    summaryOnly: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const next = argv[index + 1];
    if (flag === "--engine") {
      if (next !== "a" && next !== "b") {
        usage("--engine 只能是 a 或 b");
      }
      options.engine = next;
      index += 1;
    } else if (flag === "--bible") {
      options.bible = next ?? "";
      index += 1;
    } else if (flag === "--inputs") {
      options.inputs = next ?? "";
      index += 1;
    } else if (flag === "--out") {
      options.out = next ?? "";
      index += 1;
    } else if (flag === "--turns") {
      const turns = Number(next);
      if (!Number.isInteger(turns) || turns <= 0) {
        usage("--turns 必须是正整数");
      }
      options.turns = turns;
      index += 1;
    } else if (flag === "--summary-only") {
      options.summaryOnly = true;
    } else {
      usage(`未知参数：${flag}`);
    }
  }
  if (!options.summaryOnly && options.bible === "") {
    usage("缺少 --bible <path>");
  }
  if (!options.summaryOnly && options.inputs === "") {
    usage("缺少 --inputs <path>");
  }
  return options;
}

/** 只把 key 从仓库外的私有文件读进进程环境变量；不覆盖外部已设的值。 */
function loadEnvFile(file: string): void {
  if (!fs.existsSync(file)) {
    return;
  }
  for (const rawLine of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    const normalized = line.startsWith("export ") ? line.slice(7) : line;
    const equals = normalized.indexOf("=");
    if (equals <= 0) {
      continue;
    }
    const key = normalized.slice(0, equals).trim();
    const value = normalized.slice(equals + 1).trim();
    if (key === "" || process.env[key] !== undefined) {
      continue;
    }
    process.env[key] = value;
  }
}

function initialLedger(bible: WorldBible): Ledger {
  return {
    place: "",
    time: "",
    cast: bible.characters.map((character) => ({
      id: character.id,
      at: "",
      doing: "",
      wantsNow: "",
      knows: [],
      owes: [],
      condition: "",
    })),
    facts: [],
    rules: [],
    open: [],
    turn: 0,
  };
}

function addedFacts(before: Ledger, after: Ledger): string[] {
  return after.facts.slice(before.facts.length);
}

function fmtSeconds(ms: number): string {
  return (ms / 1000).toFixed(1);
}

function readRecords(file: string): TurnRecord[] {
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as TurnRecord);
}

function metricRow(record: TurnRecord): string {
  const metrics = record.metrics;
  const advancing = [
    metrics.advancement.facts ? "事实" : "",
    metrics.advancement.moved ? "地点/时间" : "",
    metrics.advancement.condition ? "状态" : "",
    metrics.advancement.gives ? "给出" : "",
  ]
    .filter((item) => item !== "")
    .join("+");
  const maybe = metrics as Partial<TurnMetrics>;
  const placeMissing =
    maybe.placeMissing === undefined ? "—" : maybe.placeMissing ? "是" : "否";
  const move =
    maybe.playerMoveSignal === undefined
      ? "—"
      : !maybe.playerMoveSignal
        ? "无移动"
        : maybe.playerMoveHonored
          ? "照办"
          : "违规";
  const repeat =
    maybe.directorRepeat === undefined
      ? "—"
      : maybe.directorRepeat
        ? `是(${(maybe.directorRepeatRatio ?? 0).toFixed(2)})`
        : `否(${(maybe.directorRepeatRatio ?? 0).toFixed(2)})`;
  const who =
    record.engine === "b" && record.characters.length > 0
      ? record.characters.map((item) => item.name).join("、")
      : "—";
  const taskNames =
    record.engine === "b" && record.beat !== null
      ? tasksOf(record.beat).map(
          (task) =>
            record.characters.find((item) => item.id === task.id)?.name ??
            task.id,
        )
      : [];
  const tasks =
    taskNames.length === 0
      ? "—"
      : `${taskNames.length}（${taskNames.join("+")}）`;
  const changeRepeat =
    maybe.beatChangeRepeat === undefined
      ? "—"
      : maybe.beatChangeRepeat
        ? `是(${(maybe.beatChangeRepeatRatio ?? 0).toFixed(2)})`
        : `否(${(maybe.beatChangeRepeatRatio ?? 0).toFixed(2)})`;
  return [
    record.turn,
    fmtSeconds(record.ms),
    record.tokens.prompt,
    record.tokens.completion,
    `${metrics.echoMeta}/${metrics.echoQuote}`,
    metrics.bookkeeping,
    metrics.nudge,
    `${metrics.advancement.count}/4${advancing === "" ? "" : `（${advancing}）`}`,
    placeMissing,
    move,
    repeat,
    who,
    tasks,
    record.beat?.repeatKey ?? "—",
    record.outcomeKind ?? "—",
    changeRepeat,
    metrics.chars,
    metrics.paragraphs,
  ].join(" | ");
}

function tableHeader(): string {
  return "回合 | 耗时s | prompt | completion | 复读meta/quote | 记账腔 | 催场 | 推进信号 | placeMissing | 玩家移动 | 导演重复 | 出手者 | tasks | 诉求key | outcome | change重复 | 字数 | 段数";
}

function tableBody(records: TurnRecord[]): string[] {
  return [
    tableHeader(),
    "--- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---",
    ...records.map((record) => `| ${metricRow(record)} |`),
  ];
}

function sampleTurns(records: TurnRecord[]): number[] {
  const wanted = [4, 7, 10].filter((turn) =>
    records.some((record) => record.turn === turn),
  );
  return wanted.length > 0 ? wanted : records.slice(-1).map((r) => r.turn);
}

function paragraphsOf(record: TurnRecord | undefined): string {
  if (record === undefined) {
    return "（缺）";
  }
  return record.paragraphs
    .map((paragraph) =>
      paragraph
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join("\n>\n"),
    )
    .join("\n>\n");
}

function buildSummary(outDir: string): void {
  const a = readRecords(path.join(outDir, "turns-a.jsonl"));
  const b = readRecords(path.join(outDir, "turns-b.jsonl"));
  const lines: string[] = ["# 三段式原型对比（单次调用 A vs 导演+角色+执笔 B）", ""];

  if (a.length === 0 || b.length === 0) {
    lines.push(
      `> 目前只跑了一边：A=${a.length} 回合，B=${b.length} 回合。两边都跑完后重跑任意一边即可刷新完整对比。`,
      "",
    );
  }

  for (const [name, records] of [
    ["A 单次调用（generateTurn）", a],
    ["B 三段式", b],
  ] as const) {
    if (records.length === 0) {
      continue;
    }
    lines.push(`## ${name}：每回合耗时、token 与检出`, "");
    lines.push(...tableBody(records), "");
  }

  for (const [name, records] of [
    ["A 单次调用", a],
    ["B 三段式", b],
  ] as const) {
    if (records.length === 0) {
      continue;
    }
    lines.push(`## ${name}：第 4、7、10 回合正文原文`, "");
    for (const turn of sampleTurns(records)) {
      const record = records.find((item) => item.turn === turn);
      lines.push(`### 第 ${turn} 回合`, "", paragraphsOf(record), "");
    }
  }

  const beatSamples = b.filter((record) => record.beat !== null).slice(0, 3);
  if (beatSamples.length > 0) {
    lines.push("## B 引擎：导演 beat 与角色原始 JSON（样例）", "");
    for (const record of beatSamples) {
      lines.push(`### 第 ${record.turn} 回合`, "");
      lines.push("导演 beat：", "", "```json", JSON.stringify(record.beat, null, 2), "```", "");
      lines.push("角色原始输出：", "", "```json");
      lines.push(
        JSON.stringify(
          record.characters.map((item) => ({
            id: item.id,
            name: item.name,
            output: item.output,
            failure: item.failure,
          })),
          null,
          2,
        ),
      );
      lines.push("```", "");
    }
  }

  if (b.length > 0) {
    const maxRefuse = b.reduce(
      (best, record) => Math.max(best, record.refuseStreak ?? 0),
      0,
    );
    lines.push(
      "## B 引擎：outcome 序列与本场落地的改变",
      "",
      `- outcome 序列：${b
        .map((record) => `T${record.turn}=${record.outcomeKind ?? "—"}`)
        .join(" → ")}`,
      `- 连续 refuse 最长：${maxRefuse} 拍（两项任务都 refuse 才算一拍 refuse）`,
      "",
      "| 回合 | 主人 | repeatKey | outcome | result | 本回合新增 facts |",
      "--- | --- | --- | --- | --- | ---",
      ...b.flatMap((record) =>
        tasksOf(record.beat).map(
          (task, index) =>
            `| ${[
              index === 0 ? record.turn : "",
              record.characters.find((item) => item.id === task.id)?.name ??
                task.id,
              index === 0 ? (record.beat?.repeatKey ?? "—") : "",
              task.outcome,
              task.result.replace(/\|/g, "\\|") || "—",
              index === 0
                ? (record.factsAdded ?? []).join("；").replace(/\|/g, "\\|") ||
                  "—"
                : "",
            ].join(" | ")} |`,
        ),
      ),
      "",
    );
  }

  if (b.length > 0) {
    const counts = new Map<string, number>();
    const nameOf = (record: TurnRecord, id: string): string =>
      record.characters.find((item) => item.id === id)?.name ?? id;
    for (const record of b) {
      for (const id of record.beat?.who ?? []) {
        const name = nameOf(record, id);
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    const twoWho = b.filter(
      (record) => (record.beat?.who ?? []).length === 2,
    );
    lines.push(
      "## B 引擎：出手者",
      "",
      `- beat.who 序列：${b
        .map(
          (record) =>
            `T${record.turn}=${
              (record.beat?.who ?? []).length === 0
                ? "—"
                : (record.beat?.who ?? [])
                    .map((id) => nameOf(record, id))
                    .join("、")
            }`,
        )
        .join(" → ")}`,
      `- 每个出手者被选次数：${[...counts.entries()]
        .map(([name, count]) => `${name}=${count}`)
        .join("，")}`,
      `- who 长度为 2 的回合：${twoWho.length}（${
        twoWho.length === 0
          ? "无"
          : twoWho.map((record) => `T${record.turn}`).join("、")
      }）`,
      "",
    );
  }

  const all = [...a, ...b];
  if (all.length > 0) {
    const violations = all.flatMap((record) =>
      (record.violations ?? []).map((violation) => ({
        ...violation,
        engine: record.engine,
        turn: record.turn,
      })),
    );
    lines.push("## 违规与兜底", "");
    for (const code of [
      "place-empty",
      "player-move-ignored",
      "director-repeat",
    ] as const) {
      const hits = violations.filter((item) => item.code === code);
      lines.push(
        `- ${code}：${
          hits.length === 0
            ? "无"
            : hits
                .map((item) => `${item.engine.toUpperCase()} T${item.turn}（${item.detail}）`)
                .join("；")
        }`,
      );
    }
    const changeRepeats = b.filter(
      (record) => record.metrics.beatChangeRepeat,
    );
    lines.push(
      `- beat-change-repeat（指标，不算阶段失败）：${
        changeRepeats.length === 0
          ? "无"
          : changeRepeats
              .map(
                (record) =>
                  `T${record.turn}（重合度 ${record.metrics.beatChangeRepeatRatio.toFixed(2)}）`,
              )
              .join("；")
      }`,
    );
    lines.push("");
  }

  if (all.length > 0) {
    const failures = all.flatMap((record) => record.failures);
    const stageCounts = new Map<string, number>();
    for (const failure of failures) {
      stageCounts.set(failure.stage, (stageCounts.get(failure.stage) ?? 0) + 1);
    }
    const totalPrompt = all.reduce((sum, record) => sum + record.tokens.prompt, 0);
    const totalCompletion = all.reduce(
      (sum, record) => sum + record.tokens.completion,
      0,
    );
    const avgA =
      a.length === 0
        ? "—"
        : (a.reduce((sum, record) => sum + record.ms, 0) / a.length / 1000).toFixed(1);
    const avgB =
      b.length === 0
        ? "—"
        : (b.reduce((sum, record) => sum + record.ms, 0) / b.length / 1000).toFixed(1);

    lines.push("## 事实陈述", "");
    lines.push(`- 总回合：A=${a.length}，B=${b.length}。`);
    lines.push(`- 总 token：prompt=${totalPrompt}，completion=${totalCompletion}，合计=${totalPrompt + totalCompletion}。`);
    lines.push(`- 平均每回合：A=${avgA}s，B=${avgB}s。`);
    lines.push(
      `- 阶段失败：${failures.length} 次${
        stageCounts.size === 0
          ? ""
          : `（${[...stageCounts.entries()].map(([stage, count]) => `${stage}=${count}`).join("，")}）`
      }。`,
    );
    lines.push(
      "- 引擎 A 走现有 generateTurn，token 由 fetch 包装器从上游 usage 采集，包含内部重试；引擎 A 没有角色 gives 字段，所以「给出」这一项恒为否。",
    );
    const outcomeCounts = new Map<string, number>();
    for (const record of b) {
      const kind = record.outcomeKind ?? "—";
      outcomeCounts.set(kind, (outcomeCounts.get(kind) ?? 0) + 1);
    }
    if (b.length > 0) {
      lines.push(
        `- B 的 outcome：${[...outcomeCounts.entries()]
          .map(([kind, count]) => `${kind}=${count}`)
          .join("，")}；角色兑现 outcome：${
          b.filter((record) => record.outcomeHonored === true).length
        }/${b.filter((record) => record.outcomeHonored !== null).length} 回合。`,
      );
      lines.push(
        `- B 的 beatChangeRepeat 命中：${
          b.filter((record) => record.metrics.beatChangeRepeat).length
        } 回合；directorRepeat 命中：${
          b.filter((record) => record.metrics.directorRepeat).length
        } 回合。`,
      );
    }
    lines.push("");
  }

  fs.writeFileSync(path.join(outDir, "summary.md"), lines.join("\n"), "utf8");
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  loadEnvFile(ENV_FILE);
  installUsageRecorder();

  if (options.summaryOnly) {
    buildSummary(options.out);
    console.log(`刷新 ${path.join(options.out, "summary.md")}`);
    return;
  }

  if ((process.env.MOIRA_LLM ?? "") !== "compat") {
    console.warn("注意：MOIRA_LLM 不是 compat，A 引擎会走离线 mock。");
  }

  const bible = parseWorldBible(
    JSON.parse(fs.readFileSync(options.bible, "utf8")) as unknown,
  );
  const inputsRaw = JSON.parse(fs.readFileSync(options.inputs, "utf8")) as unknown;
  if (!Array.isArray(inputsRaw)) {
    throw new Error("--inputs 必须是字符串数组");
  }
  const inputs = inputsRaw.map((item) => {
    if (typeof item !== "string" || item.trim() === "") {
      throw new Error("--inputs 里每一回合都必须是非空字符串");
    }
    return item.trim();
  });
  const turns = Math.min(options.turns, inputs.length);
  fs.mkdirSync(options.out, { recursive: true });
  const outFile = path.join(options.out, `turns-${options.engine}.jsonl`);
  fs.writeFileSync(outFile, "");

  let ledger = initialLedger(bible);
  const recent: string[][] = [];
  const previousWants: string[] = [];
  const previousKeys: string[] = [];
  const previousOutcomes: string[] = [];
  let refuseStreak = 0;

  for (let index = 0; index < turns; index += 1) {
    const turn = index + 1;
    const input = inputs[index];
    const before = ledger;
    const cursor = usageCursor();
    const started = Date.now();
    const failures: StageFailure[] = [];
    let record: TurnRecord;

    if (options.engine === "a") {
      try {
        const result = await generateTurn({
          bible,
          ledger: before,
          recent,
          input,
        });
        const ms = Date.now() - started;
        ledger = result.ledger;
        const factsAdded = addedFacts(before, ledger);
        record = {
          engine: "a",
          turn,
          input,
          ms,
          stageMs: { generate: ms },
          tokens: usageSince(cursor),
          paragraphs: result.paragraphs,
          hint: result.hint,
          ending: result.ending,
          beat: null,
          characters: [],
          ledger,
          update: null,
          factsAdded,
          gives: [],
          metrics: measureTurn({
            paragraphs: result.paragraphs,
            playerInput: input,
            before,
            after: ledger,
            gives: [],
          }),
          failures,
          violations: [],
          outcomeKind: null,
          refuseStreak: 0,
          outcomeHonored: null,
        };
      } catch (error) {
        const ms = Date.now() - started;
        failures.push({
          stage: "generate",
          error: error instanceof Error ? error.message.slice(0, 300) : String(error),
        });
        record = {
          engine: "a",
          turn,
          input,
          ms,
          stageMs: { generate: ms },
          tokens: usageSince(cursor),
          paragraphs: ["（A 引擎本回合失败，未生成正文。）"],
          hint: null,
          ending: null,
          beat: null,
          characters: [],
          ledger,
          update: null,
          factsAdded: [],
          gives: [],
          metrics: measureTurn({
            paragraphs: ["（A 引擎本回合失败，未生成正文。）"],
            playerInput: input,
            before,
            after: ledger,
            gives: [],
          }),
          failures,
          violations: [],
          outcomeKind: null,
          refuseStreak: 0,
          outcomeHonored: null,
        };
      }
    } else {
      const result = await runTurn({
        bible,
        ledger: before,
        recent,
        input,
        turn,
        previousWants: [...previousWants],
        previousKeys: [...previousKeys],
        previousOutcomes: [...previousOutcomes],
      });
      const ms = Date.now() - started;
      ledger = result.ledger;
      const gives = result.characters
        .map((item) => item.output?.gives ?? "")
        .filter((item) => item !== "");
      const dialogueLines = result.characters
        .map((item) => item.output?.line ?? "")
        .filter((item) => item !== "");
      const metrics = measureTurn({
        paragraphs: result.paragraphs,
        playerInput: input,
        dialogueLines,
        before,
        after: ledger,
        gives,
        currentWants: tasksOf(result.beat).map((task) => task.want),
        previousWants: [...previousWants],
        change: result.beat?.change,
        landedFacts: before.facts.slice(-8),
        outcomeKind:
          result.beat === null
            ? ""
            : tasksOf(result.beat)
                .map((task) => task.outcome)
                .join("/"),
      });
      const violations: TurnViolation[] = [];
      if (result.placeUsedFallback) {
        violations.push({
          code: "place-empty",
          detail: "执笔没有给出非空 place/time，已用上一回合或第一个场景兜底",
        });
      }
      if (metrics.playerMoveSignal && !metrics.playerMoveHonored) {
        violations.push({
          code: "player-move-ignored",
          detail: `玩家写了「${input}」，但 place/time 没有变化`,
        });
      }
      if (metrics.directorRepeat) {
        violations.push({
          code: "director-repeat",
          detail: `与之前用过的 task.want 重合度 ${metrics.directorRepeatRatio}`,
        });
      }
      const beatKey = result.beat?.repeatKey ?? "";
      const keyUses =
        beatKey === ""
          ? 0
          : previousKeys.filter(
              (key) =>
                key !== "" &&
                (key === beatKey || repetitionRatio(key, beatKey) >= 0.5),
            ).length;
      if (
        keyUses >= 2 &&
        !violations.some((item) => item.code === "director-repeat")
      ) {
        violations.push({
          code: "director-repeat",
          detail: `repeatKey「${beatKey}」在本场已出现 ${keyUses + 1} 拍`,
        });
      }
      record = {
        engine: "b",
        turn,
        input,
        ms,
        stageMs: Object.fromEntries(
          Object.entries(result.stageMs).map(([key, value]) => [key, value ?? 0]),
        ),
        tokens: usageSince(cursor),
        paragraphs: result.paragraphs,
        hint: result.hint,
        ending: result.ending,
        beat: result.beat,
        characters: result.characters.map((item) => ({
          id: item.id,
          name: item.name,
          ms: item.ms,
          output: item.output,
          failure: item.failure,
        })),
        ledger,
        update: result.update,
        factsAdded: addedFacts(before, ledger),
        gives,
        metrics,
        failures: result.failures,
        violations,
        outcomeKind:
          result.beat === null
            ? null
            : tasksOf(result.beat)
                .map((task) => task.outcome)
                .join("/"),
        refuseStreak: 0,
        outcomeHonored:
          result.characters.length === 0
            ? null
            : result.characters.every((item) => item.outcomeHonored),
      };
    }

    const beatTasks = tasksOf(record.beat);
    if (beatTasks.length > 0 && beatTasks.every((task) => task.outcome === "refuse")) {
      record.refuseStreak = refuseStreak + 1;
      refuseStreak = record.refuseStreak;
    } else {
      refuseStreak = 0;
    }

    recent.push(record.paragraphs);
    while (recent.length > 3) {
      recent.shift();
    }
    if (options.engine === "b" && record.beat !== null) {
      for (const task of tasksOf(record.beat)) {
        previousWants.push(task.want);
      }
      previousKeys.push(record.beat.repeatKey);
      const kinds = [
        ...new Set(tasksOf(record.beat).map((task) => task.outcome)),
      ];
      previousOutcomes.push(
        kinds.length === 1 && kinds[0] !== undefined ? kinds[0] : "mixed",
      );
    }
    fs.appendFileSync(outFile, `${JSON.stringify(record)}\n`, "utf8");

    console.log(
      `[${options.engine}] turn ${turn}/${turns} ${(
        record.ms / 1000
      ).toFixed(1)}s tokens=${record.tokens.prompt}+${record.tokens.completion} failures=${record.failures.length} violations=${record.violations.length}`,
    );
  }

  buildSummary(options.out);
  console.log(`写入 ${outFile} 与 ${path.join(options.out, "summary.md")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
