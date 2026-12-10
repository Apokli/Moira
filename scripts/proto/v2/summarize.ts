/**
 * 把 A（单次调用）与 B（v2 三段式）的原始记录拼成一页对比，写到 proto-out-v2/summary.md。
 * 只读 jsonl，不发起任何模型调用。
 */
import fs from "node:fs";
import path from "node:path";

import type { Mind } from "../../../lib/session";
import { repetitionRatio } from "../three-stage/metrics";

interface ARecord {
  turn: number;
  input: string;
  ms: number;
  tokens: { prompt: number; completion: number; calls: number };
  paragraphs: string[];
  hint: string | null;
}

interface BRecord {
  turn: number;
  input: string;
  ms: number;
  stageMs: { director: number; minds: number; writer: number };
  tokens: { prompt: number; completion: number; calls: number };
  paragraphs: string[];
  hint: string | null;
  place?: string;
  time?: string;
  thoughts: Record<string, { mood: string; want: string }>;
  minds: Record<string, Mind>;
  failures: Array<{ id: string; reason: string }>;
  echo: "meta" | "quote" | null;
}

interface Options {
  dir: string;
  bible: string;
}

function readJsonl<T>(file: string): T[] {
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as T);
}

function seconds(ms: number): string {
  return (ms / 1000).toFixed(1);
}

function average(values: number[]): string {
  if (values.length === 0) {
    return "—";
  }
  return (
    values.reduce((sum, value) => sum + value, 0) /
    values.length /
    1000
  ).toFixed(1);
}

function quote(paragraphs: string[]): string {
  if (paragraphs.length === 0) {
    return "> （缺）";
  }
  return paragraphs
    .map((paragraph) => `> ${paragraph.replace(/\n/g, "\n> ")}`)
    .join("\n>\n");
}

function main(): void {
  const argv = process.argv.slice(2);
  const dir = argv[argv.indexOf("--dir") + 1] ?? "";
  const biblePath = argv[argv.indexOf("--bible") + 1] ?? "";
  if (dir === "") {
    throw new Error("需要 --dir <proto-out 目录>");
  }
  const a = readJsonl<ARecord>(path.join(dir, "a", "turns-a.jsonl"));
  const b = readJsonl<BRecord>(path.join(dir, "b", "turns-v2.jsonl"));

  const names = new Map<string, string>();
  if (biblePath !== "") {
    const bible = JSON.parse(fs.readFileSync(biblePath, "utf8")) as {
      characters?: Array<{ id?: unknown; name?: unknown }>;
    };
    for (const character of bible.characters ?? []) {
      if (
        typeof character.id === "string" &&
        typeof character.name === "string"
      ) {
        names.set(character.id, character.name);
      }
    }
  }
  const nameOf = (id: string): string => names.get(id) ?? id;

  const lines: string[] = [
    "# v2 与当前单次调用引擎：10 回合并排",
    "",
    "同一份人物设定（3 人）与同一组玩家输入，A 为线上 `generateTurn`（单次调用），B 为 v2 三段式（导演 1 次 → 人物并行 N 次 → 执笔 1 次）。",
    "",
  ];

  const aMs = a.map((record) => record.ms);
  const bMs = b.map((record) => record.ms);
  const aTokens = a.reduce(
    (sum, record) => ({
      prompt: sum.prompt + record.tokens.prompt,
      completion: sum.completion + record.tokens.completion,
    }),
    { prompt: 0, completion: 0 },
  );
  const bTokens = b.reduce(
    (sum, record) => ({
      prompt: sum.prompt + record.tokens.prompt,
      completion: sum.completion + record.tokens.completion,
    }),
    { prompt: 0, completion: 0 },
  );

  lines.push(
    "## 总览",
    "",
    "| 指标 | A 单次调用 | B v2 三段式 |",
    "--- | --- | --- |",
    `| 回合数 | ${a.length} | ${b.length} |`,
    `| 平均耗时 | ${average(aMs)}s | ${average(bMs)}s |`,
    `| 最慢回合 | ${aMs.length === 0 ? "—" : seconds(Math.max(...aMs)) + "s"} | ${
      bMs.length === 0 ? "—" : seconds(Math.max(...bMs)) + "s"
    } |`,
    `| prompt token 合计 | ${aTokens.prompt} | ${bTokens.prompt} |`,
    `| completion token 合计 | ${aTokens.completion} | ${bTokens.completion} |`,
    `| 平均每回合 token | ${
      a.length === 0
        ? "—"
        : Math.round((aTokens.prompt + aTokens.completion) / a.length)
    } | ${
      b.length === 0
        ? "—"
        : Math.round((bTokens.prompt + bTokens.completion) / b.length)
    } |`,
    `| 阶段失败 | — | ${b.reduce((sum, record) => sum + record.failures.length, 0)} |`,
    `| 复读变体 | — | ${b.filter((record) => record.echo !== null).length} |`,
    "",
    "B 的平均分段耗时：",
    "",
    `- 导演：${
      b.length === 0
        ? "—"
        : (b.reduce((sum, record) => sum + record.stageMs.director, 0) /
            b.length /
            1000
          ).toFixed(1)
    }s；人物并行：${
      b.length === 0
        ? "—"
        : (b.reduce((sum, record) => sum + record.stageMs.minds, 0) /
            b.length /
            1000
          ).toFixed(1)
    }s；执笔：${
      b.length === 0
        ? "—"
        : (b.reduce((sum, record) => sum + record.stageMs.writer, 0) /
            b.length /
            1000
          ).toFixed(1)
    }s`,
    "",
    "## 每回合耗时与 token",
    "",
    "回合 | A 耗时s | A prompt+completion | B 耗时s | B 导演/人物/执笔 | B prompt+completion | B 调用数",
    "--- | --- | --- | --- | --- | --- | ---",
    ...Array.from({ length: Math.max(a.length, b.length) }, (_, index) => {
      const turn = index + 1;
      const ar = a.find((record) => record.turn === turn);
      const br = b.find((record) => record.turn === turn);
      return `| ${turn} | ${ar === undefined ? "—" : seconds(ar.ms)} | ${
        ar === undefined ? "—" : `${ar.tokens.prompt}+${ar.tokens.completion}`
      } | ${br === undefined ? "—" : seconds(br.ms)} | ${
        br === undefined
          ? "—"
          : `${(br.stageMs.director / 1000).toFixed(1)}/${(
              br.stageMs.minds / 1000
            ).toFixed(1)}/${(br.stageMs.writer / 1000).toFixed(1)}`
      } | ${
        br === undefined ? "—" : `${br.tokens.prompt}+${br.tokens.completion}`
      } | ${br === undefined ? "—" : br.tokens.calls} |`;
    }),
    "",
  );

  lines.push("## 每回合正文并排", "");
  for (let turn = 1; turn <= Math.max(a.length, b.length); turn += 1) {
    const ar = a.find((record) => record.turn === turn);
    const br = b.find((record) => record.turn === turn);
    lines.push(`### 第 ${turn} 回合`, "");
    if (ar !== undefined) {
      lines.push(`**输入**：${ar.input.replace(/\n/g, " ")}`, "");
    }
    if (br !== undefined) {
      lines.push(
        `**B place / time**：${br.place ?? "（未记录）"}；${br.time ?? "（未记录）"}`,
        "",
      );
    }
    lines.push("**A 单次调用**", "", quote(ar?.paragraphs ?? []), "");
    lines.push("**B v2 三段式**", "", quote(br?.paragraphs ?? []), "");
    if (br !== undefined) {
      const beats = Object.entries(br.thoughts)
        .map(
          ([id, thought]) =>
            `- ${nameOf(id)}——心情：${thought.mood}；想要：${thought.want}`,
        )
        .join("\n");
      if (beats !== "") {
        lines.push("**B 人物各自这一拍**", "", beats, "");
      }
    }
  }

  if (b.length > 0) {
    lines.push("## 10 回合记忆（只读抽屉的数据源）", "");
    const ids = new Set<string>();
    for (const record of b) {
      for (const id of Object.keys(record.minds)) {
        ids.add(id);
      }
    }
    for (const id of ids) {
      lines.push(`### ${nameOf(id)}`, "");
      const entries = b
        .map((record) => ({ turn: record.turn, mind: record.minds[id] }))
        .filter((item) => item.mind !== undefined);
      for (const { turn, mind } of entries) {
        lines.push(
          `- T${turn} 心情：${mind.mood || "（空）"}；怎么看主角：${
            mind.view.join("；") || "（空）"
          }；知道：${mind.knows.join("；") || "（空）"}；欠：${
            mind.owes.join("；") || "（空）"
          }；处境：${mind.state.join("；") || "（空）"}；想要：${
            mind.wanted.join("；") || "（空）"
          }；在哪：${mind.whereabouts || "（空）"}`,
        );
      }
      let rephrased = 0;
      let kept = 0;
      for (let index = 1; index < entries.length; index += 1) {
        const before = entries[index - 1].mind.wanted;
        const after = entries[index].mind.wanted;
        for (const current of after) {
          if (before.includes(current)) {
            kept += 1;
          } else if (
            before.some(
              (previous) => repetitionRatio(previous, current) >= 0.6,
            )
          ) {
            rephrased += 1;
          }
        }
      }
      lines.push(
        "",
        `- 相邻回合 wanted 保留原句：${kept} 次；换说法重复：${rephrased} 次`,
        "",
      );
    }
  }

  fs.writeFileSync(path.join(dir, "summary.md"), lines.join("\n"), "utf8");
  console.log(`写入 ${path.join(dir, "summary.md")}`);
}

main();
