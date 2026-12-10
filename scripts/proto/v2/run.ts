/**
 * v2 引擎 10 回合跑分：与 scripts/proto/three-stage/run.ts 的 A 引擎同 bible、同输入。
 * 只输出原始记录与每回合思路；不打印任何密钥。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { generateTurnV2 } from "../../../lib/llm/agents/turn";
import {
  findEchoKind,
  findRepeatedNarration,
} from "../../../lib/llm/agents/echo";
import {
  cloneLedgerV2,
  parseLedgerV2,
  type LedgerV2,
  type Mind,
} from "../../../lib/session";
import { parseWorldBible, type WorldBible } from "../../../lib/world";
import {
  installUsageRecorder,
  usageCursor,
  usageSince,
} from "../three-stage/pipeline";

interface Options {
  bible: string;
  inputs: string;
  out: string;
  turns: number;
  mindDir: string;
}

interface TurnRecordV2 {
  engine: "v2";
  turn: number;
  input: string;
  ms: number;
  stageMs: { director: number; minds: number; writer: number };
  tokens: { prompt: number; completion: number; calls: number };
  paragraphs: string[];
  hint: string | null;
  ending: string | null;
  place: string;
  time: string;
  thoughts: Record<
    string,
    {
      mood: string;
      want: string;
      action: string;
      line: string;
      silent: string;
    }
  >;
  minds: Record<string, Mind>;
  present: string[];
  stage: string[];
  recap: string[];
  clock: Array<{ when: string; what: string }>;
  failures: Array<{ id: string; reason: string }>;
  echo: "meta" | "quote" | null;
  repeat: "paragraph" | "sentence" | null;
}

const ENV_FILE = "C:/Users/banha/.secrets/moira-llm.env";

function parseArgs(argv: string[]): Options {
  const options: Options = {
    bible: "",
    inputs: "",
    out: path.join(os.tmpdir(), "moira-proto-v2"),
    turns: 10,
    mindDir: "",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const next = argv[index + 1];
    if (flag === "--bible") {
      options.bible = next ?? "";
      index += 1;
    } else if (flag === "--inputs") {
      options.inputs = next ?? "";
      index += 1;
    } else if (flag === "--out") {
      options.out = next ?? "";
      index += 1;
    } else if (flag === "--turns") {
      options.turns = Number(next);
      index += 1;
    } else if (flag === "--mind-dir") {
      options.mindDir = next ?? "";
      index += 1;
    } else {
      throw new Error(`未知参数：${flag}`);
    }
  }
  if (options.bible === "" || options.inputs === "" || options.out === "") {
    throw new Error("需要 --bible <path> --inputs <path> --out <dir>");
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

function initialLedgerV2(bible: WorldBible): LedgerV2 {
  return {
    place: "",
    time: "",
    clockMinutes: 0,
    present: bible.characters
      .map((character) => character.id)
      .slice(0, 8),
    stage: [],
    recap: [],
    clock: [],
    minds: {},
  };
}

function appendMindFiles(
  mindDir: string,
  turn: number,
  place: string,
  bible: WorldBible,
  thoughts: TurnRecordV2["thoughts"],
  minds: Record<string, Mind>,
): void {
  if (mindDir === "") {
    return;
  }
  fs.mkdirSync(mindDir, { recursive: true });
  for (const [id, mind] of Object.entries(minds)) {
    const character = bible.characters.find((item) => item.id === id);
    if (character === undefined) {
      continue;
    }
    const thought = thoughts[id];
    const lines: string[] = [
      `## 第 ${turn} 回合 · ${place.trim() === "" ? "（未写地点）" : place}`,
      `- 心情：${mind.mood || thought?.mood.trim() || "（这一拍没有留下）"}`,
      `- 想要：${thought?.want.trim() ?? "（这一拍没有留下）"}`,
      `- 在哪：${mind.whereabouts || "（空）"}`,
      `- 上次更新：第 ${mind.lastSeen} 分钟`,
      "- 记忆：",
      ...(mind.view.length === 0
        ? ["  - 她怎么看主角：（空）"]
        : mind.view.map((item) => `  - 她怎么看主角：${item}`)),
      ...mind.knows.map((item) => `  - 她知道：${item}`),
      ...mind.owes.map((item) => `  - 她欠 / 欠她：${item}`),
      ...mind.state.map((item) => `  - 处境：${item}`),
      ...mind.wanted.map((item) => `  - 想要：${item}`),
      "",
    ];
    fs.appendFileSync(path.join(mindDir, `${id}.md`), lines.join("\n"), "utf8");
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  loadEnvFile(ENV_FILE);
  installUsageRecorder();

  if ((process.env.MOIRA_LLM ?? "") !== "compat") {
    console.warn("注意：MOIRA_LLM 不是 compat，v2 会走离线 mock。");
  }

  const bible = parseWorldBible(
    JSON.parse(fs.readFileSync(options.bible, "utf8")) as unknown,
  );
  const inputsRaw = JSON.parse(
    fs.readFileSync(options.inputs, "utf8"),
  ) as unknown;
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
  const outFile = path.join(options.out, "turns-v2.jsonl");
  fs.writeFileSync(outFile, "");

  let ledger = initialLedgerV2(bible);
  const recent: string[][] = [];

  for (let index = 0; index < turns; index += 1) {
    const turn = index + 1;
    const input = inputs[index];
    const cursor = usageCursor();
    const started = Date.now();
    const result = await generateTurnV2({
      bible,
      ledger,
      recent,
      input,
    });
    const ms = Date.now() - started;
    ledger = parseLedgerV2(result.ledger, bible);

    const record: TurnRecordV2 = {
      engine: "v2",
      turn,
      input,
      ms,
      stageMs: {
        director: result.timings.director,
        minds: result.timings.minds,
        writer: result.timings.writer,
      },
      tokens: usageSince(cursor),
      paragraphs: result.paragraphs,
      hint: result.hint,
      ending: result.ending,
      place: ledger.place,
      time: ledger.time,
      thoughts: Object.fromEntries(
        Object.entries(result.thoughts).map(([id, thought]) => [
          id,
          {
            mood: thought.mood,
            want: thought.want,
            action: thought.action,
            line: thought.line,
            silent: thought.silent,
          },
        ]),
      ),
      minds: ledger.minds,
      present: ledger.present,
      stage: ledger.stage,
      recap: ledger.recap,
      clock: ledger.clock,
      failures: result.failures,
      echo: findEchoKind(input, result.paragraphs, bible),
      repeat: findRepeatedNarration(result.paragraphs, recent)?.kind ?? null,
    };

    recent.push(result.paragraphs);
    while (recent.length > 3) {
      recent.shift();
    }
    appendMindFiles(
      options.mindDir,
      turn,
      ledger.place,
      bible,
      record.thoughts,
      ledger.minds,
    );
    fs.appendFileSync(outFile, `${JSON.stringify(record)}\n`, "utf8");

    console.log(
      `[v2] turn ${turn}/${turns} ${(ms / 1000).toFixed(1)}s tokens=${record.tokens.prompt}+${record.tokens.completion} calls=${record.tokens.calls} failures=${result.failures.length} echo=${record.echo ?? "无"} repeat=${record.repeat ?? "无"}`,
    );
  }

  console.log(`写入 ${outFile}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
