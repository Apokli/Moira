import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { generateTurn } from "../../../lib/llm/turn";
import type { Ledger, LedgerUpdate } from "../../../lib/session";
import { parseWorldBible, type WorldBible } from "../../../lib/world";
import { measureTurn, type TurnMetrics } from "./metrics";
import {
  installUsageRecorder,
  runTurn,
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
  return [
    record.turn,
    fmtSeconds(record.ms),
    record.tokens.prompt,
    record.tokens.completion,
    `${metrics.echoMeta}/${metrics.echoQuote}`,
    metrics.bookkeeping,
    metrics.nudge,
    `${metrics.advancement.count}/4${advancing === "" ? "" : `（${advancing}）`}`,
    metrics.chars,
    metrics.paragraphs,
  ].join(" | ");
}

function tableHeader(): string {
  return "回合 | 耗时s | prompt | completion | 复读meta/quote | 记账腔 | 催场 | 推进信号 | 字数 | 段数";
}

function tableBody(records: TurnRecord[]): string[] {
  return [
    tableHeader(),
    "--- | --- | --- | --- | --- | --- | --- | --- | --- | ---",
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

  const all = [...a, ...b];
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
        };
      }
    } else {
      const result = await runTurn({ bible, ledger: before, recent, input, turn });
      const ms = Date.now() - started;
      ledger = result.ledger;
      const gives = result.characters
        .map((item) => item.output?.gives ?? "")
        .filter((item) => item !== "");
      const dialogueLines = result.characters
        .map((item) => item.output?.line ?? "")
        .filter((item) => item !== "");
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
        metrics: measureTurn({
          paragraphs: result.paragraphs,
          playerInput: input,
          dialogueLines,
          before,
          after: ledger,
          gives,
        }),
        failures: result.failures,
      };
    }

    recent.push(record.paragraphs);
    while (recent.length > 3) {
      recent.shift();
    }
    fs.appendFileSync(outFile, `${JSON.stringify(record)}\n`, "utf8");

    console.log(
      `[${options.engine}] turn ${turn}/${turns} ${(
        record.ms / 1000
      ).toFixed(1)}s tokens=${record.tokens.prompt}+${record.tokens.completion} failures=${record.failures.length}`,
    );
  }

  buildSummary(options.out);
  console.log(`写入 ${outFile} 与 ${path.join(options.out, "summary.md")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
