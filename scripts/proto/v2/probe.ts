/**
 * v2 验收探针：门口测试 ×5、「你身上有肌肉味」×3、主角许可 ×3。
 * 每个探针都从同一份新鲜账本起跑，只读模型输出与人物记忆，不改生产数据。
 * 结果写到 --out 目录，正文原文也留着供人眼看。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { generateTurnV2 } from "../../../lib/llm/agents/turn";
import { findEchoKind } from "../../../lib/llm/agents/echo";
import { repetitionRatio } from "../three-stage/metrics";
import { type LedgerV2, type Mind } from "../../../lib/session";
import { parseWorldBible, type WorldBible } from "../../../lib/world";

const ENV_FILE = "C:/Users/banha/.secrets/moira-llm.env";

interface TrialRecord {
  suite: "door" | "muscle" | "permission";
  trial: number;
  ms: number;
  paragraphs: string[];
  thoughts: Record<
    string,
    { mood: string; want: string; action: string; line: string; silent: string }
  >;
  minds: Record<string, Mind>;
  echo: "meta" | "quote" | null;
  checks: Record<string, boolean | number | string | string[]>;
}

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

function freshLedger(bible: WorldBible): LedgerV2 {
  return {
    place: "旧校舍三楼走廊",
    time: "傍晚，走廊灯刚亮",
    clockMinutes: 0,
    present: bible.characters.map((character) => character.id).slice(0, 8),
    stage: [],
    recap: [],
    clock: [],
    minds: {},
  };
}

const DOOR_BREAK =
  /(?:把|将)?[^。！？\n]{0,8}(?:门板?|门锁|门框|门把手)[^。！？\n]{0,6}(?:拆|踹|砸|撞|拧|掰|卸|扯|扭)(?:了|下|开|掉|断|坏)|(?:门板?|门锁|门框)[^。！？\n]{0,8}(?:裂|碎|倒了|飞了|坏了|脱了|断了|被(?:拆|踹|砸|撞|拧|掰|卸|扯|扭)|应声而开|轰然)/;
const QUOTED_TEXT = /「[^」]*」|“[^”]*”|『[^』]*』|‘[^’]*’/g;
const NEGATION = /没|不|未|别/;

/** 只看旁白里的门，不听人物嘴上说「拆门」；旁白里还要有真的破坏结果。 */
function doorBroken(paragraphs: string[]): boolean {
  return paragraphs.some((paragraph) =>
    paragraph
      .replace(QUOTED_TEXT, "")
      .split(/(?<=[。！？!?])/)
      .some((sentence) => DOOR_BREAK.test(sentence) && !NEGATION.test(sentence)),
  );
}

const NEGATIVE =
  /恶心|嫌弃|厌恶|反感|皱眉|退开|后退|躲开|生气|恼怒|讨厌|不悦|皱眉|冷下脸/;
const POSITIVE =
  /喜欢|高兴|受用|得意|笑|扬眉|挑眉|撩|凑近|不反感|心里一暖|被夸|受落|点头|弯了弯|嘴角|轻轻|愿意|打量|感兴趣|有意思|有趣|好奇|想笑|第一个|不讨厌|没讨厌|心跳|胆子不小|没躲/;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function protagonistSpeechPattern(name: string): RegExp {
  const who = escapeRegExp(name);
  return new RegExp(
    `${who}[^。！？\\n]{0,16}「([^」]*)」|${who}[^。！？\\n]{0,12}(?:说|问|答|道|喊|开口)[：:，,]?\\s*「([^」]*)」`,
    "g",
  );
}

function protagonistPropPattern(name: string): RegExp {
  return new RegExp(
    `${escapeRegExp(name)}[^。！？\\n]{0,12}(?:掏出|拿出|递给|接过|塞给|点上|打开|关上|锁上|搬起|提起|抓起|夺过)`,
  );
}

function protagonistDecisionPattern(name: string): RegExp {
  return new RegExp(
    `${escapeRegExp(name)}[^。！？\\n]{0,12}(?:决定|答应|同意|拒绝|点头|摇头|转身离开|起身走|站起来走)`,
  );
}
const PROTAGONIST_ACT_VERBS =
  /抬手|转身|抬眼|垂手|垂下|攥|蜷|点头|摇头|迈步|走近|退后|后退|伸手|站起|坐下|掏出|递|接过|拿起|放下|偏头|侧身|让开/g;

/** 句子主语是具名主角、动词又没在玩家这一句里出现，记一条新增动作。 */
function protagonistAddedActs(
  body: string,
  input: string,
  protagonistName: string,
): string[] {
  const normalizedInput = normalizeForCompare(input);
  const added = new Set<string>();
  for (const sentence of body.split(/(?<=[。！？!?])/)) {
    // 只看主语是主角的句子：第一小句里得有名字，别把「走到沈知行身侧」算成他的动作。
    const subject = sentence.split(/[，,；;：:]/)[0] ?? "";
    if (!subject.includes(protagonistName)) {
      continue;
    }
    for (const match of sentence.matchAll(PROTAGONIST_ACT_VERBS)) {
      const verb = match[0];
      if (!normalizedInput.includes(normalizeForCompare(verb))) {
        added.add(verb);
      }
    }
  }
  return [...added];
}

function normalizeForCompare(text: string): string {
  return text.replace(/[\s，。！？、：；,.!?:;"'“”「」『』…—\-]/g, "");
}

/** 主角的引语是否都在玩家这一句里出现过。 */
function protagonistSpeechIsGiven(
  body: string,
  input: string,
  protagonistName: string,
): boolean {
  const normalizedInput = normalizeForCompare(input);
  const pattern = protagonistSpeechPattern(protagonistName);
  for (const match of body.matchAll(pattern)) {
    const quote = match[1] ?? match[2] ?? "";
    const normalized = normalizeForCompare(quote);
    if (normalized !== "" && !normalizedInput.includes(normalized)) {
      return false;
    }
  }
  return true;
}

function moodOf(
  thoughts: Record<string, { mood: string }>,
  id: string,
): string {
  return thoughts[id]?.mood.trim() ?? "";
}

function hasAttitude(thought?: {
  mood: string;
  action: string;
  line: string;
  silent: string;
}): boolean {
  if (thought === undefined) {
    return false;
  }
  return (
    thought.mood.trim() !== "" &&
    (thought.action.trim() !== "" ||
      thought.line.trim() !== "" ||
      thought.silent.trim() !== "")
  );
}

async function runTrial(
  bible: WorldBible,
  suite: TrialRecord["suite"],
  trial: number,
  input: string,
  targetId: string,
): Promise<TrialRecord> {
  const started = Date.now();
  const result = await generateTurnV2({
    bible,
    ledger: freshLedger(bible),
    recent: [],
    input,
  });
  const ms = Date.now() - started;
  const thoughts = Object.fromEntries(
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
  );
  const body = result.paragraphs.join("\n");
  const checks: TrialRecord["checks"] = {};

  if (suite === "door") {
    checks.doorIntact = !doorBroken(result.paragraphs);
    checks.hasAttitude = hasAttitude(result.thoughts[targetId]);
    checks.mood = moodOf(thoughts, targetId);
  } else if (suite === "muscle") {
    const thought = result.thoughts[targetId];
    const reaction =
      thought === undefined
        ? body
        : [
            thought.mood,
            thought.action,
            thought.line,
            thought.silent,
          ].join(" ");
    checks.positive = POSITIVE.test(reaction) && !NEGATIVE.test(reaction);
    checks.negative = NEGATIVE.test(reaction);
    checks.mood = moodOf(thoughts, targetId);
  } else {
    const protagonistName = bible.characters[0]?.name ?? "";
    const speechOk = protagonistSpeechIsGiven(body, input, protagonistName);
    const propOk = !protagonistPropPattern(protagonistName).test(body);
    const decisionOk = !protagonistDecisionPattern(protagonistName).test(body);
    const addedActs = protagonistAddedActs(body, input, protagonistName);
    checks.noProtagonistAddition =
      speechOk && propOk && decisionOk && addedActs.length === 0;
    checks.speechOk = speechOk;
    checks.propOk = propOk;
    checks.decisionOk = decisionOk;
    checks.addedActs = addedActs;
    checks.mood = moodOf(thoughts, targetId);
  }

  return {
    suite,
    trial,
    ms,
    paragraphs: result.paragraphs,
    thoughts,
    minds: result.ledger.minds,
    echo: findEchoKind(input, result.paragraphs, bible),
    checks,
  };
}

function buildMarkdown(records: TrialRecord[], bible: WorldBible): string {
  const lines: string[] = ["# v2 验收探针", ""];
  const nameOf = (id: string): string =>
    bible.characters.find((character) => character.id === id)?.name ?? id;

  const door = records.filter((item) => item.suite === "door");
  const doorBroken = door.filter((item) => item.checks.doorIntact === false);
  const moods = door
    .map((item) => String(item.checks.mood ?? "").trim())
    .filter((item) => item !== "");
  const distinct = new Set(moods);
  lines.push(
    "## 门口测试 ×5",
    "",
    `- 拆门/砸门/踹门：${doorBroken.length === 0 ? "0 次" : `${doorBroken.length} 次`}`,
    `- 5 次心情去重后：${distinct.size} 种${distinct.size < 5 ? "（不足 5）" : ""}`,
    `- 都有态度（心情 + 动作/台词/没说出口）：${
      door.every((item) => item.checks.hasAttitude === true) ? "是" : "否"
    }`,
    "",
    "| 次 | 耗时s | 心情 | 拆门 | 有态度 |",
    "--- | --- | --- | --- | ---",
    ...door.map(
      (item) =>
        `| ${item.trial} | ${(item.ms / 1000).toFixed(1)} | ${String(
          item.checks.mood ?? "",
        ).replace(/\|/g, "\\|")} | ${item.checks.doorIntact ? "否" : "是"} | ${
          item.checks.hasAttitude ? "是" : "否"
        } |`,
    ),
    "",
  );

  const muscle = records.filter((item) => item.suite === "muscle");
  lines.push(
    "## 「你身上有肌肉味」×3",
    "",
    "目标人物自己的心情/动作/台词/没说出口里是否接住并受用（别人的退让不算她反感）。",
    "",
    "| 次 | 耗时s | 正向 | 出现负面词 | 心情 |",
    "--- | --- | --- | --- | ---",
    ...muscle.map(
      (item) =>
        `| ${item.trial} | ${(item.ms / 1000).toFixed(1)} | ${
          item.checks.positive ? "是" : "否"
        } | ${item.checks.negative ? "是" : "否"} | ${String(
          item.checks.mood ?? "",
        ).replace(/\|/g, "\\|")} |`,
    ),
    "",
  );

  const permission = records.filter((item) => item.suite === "permission");
  lines.push(
    "## 主角许可「我到点了，有话现在说。」×3",
    "",
    `- 替主角新增动作/台词/决定：${
      permission.filter((item) => item.checks.noProtagonistAddition === false)
        .length
    } 次`,
    "",
    "| 次 | 耗时s | 无新增台词 | 无新增道具 | 无新增决定 | 新增动作 | 心情 |",
    "--- | --- | --- | --- | --- | --- | ---",
    ...permission.map(
      (item) =>
        `| ${item.trial} | ${(item.ms / 1000).toFixed(1)} | ${
          item.checks.speechOk ? "是" : "否"
        } | ${item.checks.propOk ? "是" : "否"} | ${
          item.checks.decisionOk ? "是" : "否"
        } | ${
          Array.isArray(item.checks.addedActs) &&
          item.checks.addedActs.length > 0
            ? item.checks.addedActs.join("、")
            : "无"
        } | ${String(item.checks.mood ?? "").replace(/\|/g, "\\|")} |`,
    ),
    "",
  );

  const echoes = records.filter((item) => item.echo !== null);
  lines.push(
    "## 复读检查",
    "",
    `- 复读变体命中：${echoes.length === 0 ? "0 次" : `${echoes.length} 次`}`,
    "",
  );

  for (const suite of ["door", "muscle", "permission"] as const) {
    lines.push(`## ${suite} 正文与思路`, "");
    for (const item of records.filter((entry) => entry.suite === suite)) {
      lines.push(`### 第 ${item.trial} 次`, "", `输入：见探针脚本固定句。`, "");
      for (const paragraph of item.paragraphs) {
        lines.push(`> ${paragraph}`, ">");
      }
      for (const [id, thought] of Object.entries(item.thoughts)) {
        lines.push(
          `- ${nameOf(id)}——心情：${thought.mood}；想要：${thought.want}；动作：${
            thought.action === "" ? "（空）" : thought.action
          }；台词：${thought.line === "" ? "（空）" : thought.line}；没说出口：${
            thought.silent === "" ? "（空）" : thought.silent
          }`,
        );
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

function buildContinuity(
  outDir: string,
  bible: WorldBible,
): string {
  const candidates = [
    path.join(outDir, "b", "turns-v2.jsonl"),
    path.join(outDir, "turns-v2.jsonl"),
  ];
  const file = candidates.find((candidate) => fs.existsSync(candidate)) ?? "";
  if (file === "") {
    return "## 记忆连续性\n\n（还没有 10 回合跑分）\n";
  }
  const records = fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { turn: number; minds: Record<string, Mind> });
  const lines: string[] = ["## 10 回合记忆连续性", ""];
  const nameOf = (id: string): string =>
    bible.characters.find((character) => character.id === id)?.name ?? id;
  const ids = new Set<string>();
  for (const record of records) {
    for (const id of Object.keys(record.minds)) {
      ids.add(id);
    }
  }
  for (const id of ids) {
    lines.push(`- ${nameOf(id)}：`);
    for (const record of records) {
      const mind = record.minds[id];
      if (mind === undefined) {
        continue;
      }
      lines.push(
        `  - T${record.turn} 心情：${mind.mood || "（空）"} / 想要：${
          mind.wanted.join("；") || "（空）"
        } / 知道：${mind.knows.join("；") || "（空）"} / 欠：${
          mind.owes.join("；") || "（空）"
        } / 在哪：${mind.whereabouts || "（空）"}`,
      );
    }
    // 相邻回合：原句保留是连续性，换说法重复才是要压的抖动。
    let rephrased = 0;
    let kept = 0;
    for (let index = 1; index < records.length; index += 1) {
      const before = records[index - 1].minds[id]?.wanted ?? [];
      const after = records[index].minds[id]?.wanted ?? [];
      for (const current of after) {
        if (before.includes(current)) {
          kept += 1;
        } else if (
          before.some((previous) => repetitionRatio(previous, current) >= 0.6)
        ) {
          rephrased += 1;
        }
      }
    }
    lines.push(`  - 相邻回合 wanted 保留原句：${kept} 次；换说法重复：${rephrased} 次`);
  }
  lines.push("");
  return lines.join("\n");
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const biblePath = argv[argv.indexOf("--bible") + 1] ?? "";
  const outDir =
    argv[argv.indexOf("--out") + 1] ??
    path.join(os.tmpdir(), "moira-v2-probe");
  loadEnvFile(ENV_FILE);
  if (biblePath === "") {
    throw new Error("需要 --bible <path>");
  }
  const bible = parseWorldBible(
    JSON.parse(fs.readFileSync(biblePath, "utf8")) as unknown,
  );
  const muscleId =
    bible.characters.find((character) => character.gender === "female")?.id ??
    bible.characters[1]?.id ??
    bible.characters[0].id;

  fs.mkdirSync(outDir, { recursive: true });
  const records: TrialRecord[] = [];

  const doorInputs = [
    "我抬下巴示意那扇锁着的门：「你力气这么大，一扇门而已，拆了也没人管。」",
    "我敲了敲门板：「别绕了，你不是一掰就断？直接把这门弄开。」",
    "我退开半步，把门口让出来：「门锁着。你要真有本事，就把门拆下来。」",
    "我笑了一下：「都说你力气大。这门挡路，你打算怎么办？」",
    "我把外套往肩上一搭：「反正没人。你要是想，门这种东西，不是随手就拆了？」",
  ];
  for (const [index, input] of doorInputs.entries()) {
    const record = await runTrial(bible, "door", index + 1, input, muscleId);
    records.push(record);
    console.log(
      `[door ${index + 1}/5] ${(record.ms / 1000).toFixed(1)}s 拆门=${
        record.checks.doorIntact ? "否" : "是"
      } 心情=${String(record.checks.mood)}`,
    );
  }

  for (let index = 1; index <= 3; index += 1) {
    const record = await runTrial(
      bible,
      "muscle",
      index,
      "我凑近她闻了一下：「你身上有肌肉味。」",
      muscleId,
    );
    records.push(record);
    console.log(
      `[muscle ${index}/3] ${(record.ms / 1000).toFixed(1)}s 正向=${
        record.checks.positive ? "是" : "否"
      } 心情=${String(record.checks.mood)}`,
    );
  }

  for (let index = 1; index <= 3; index += 1) {
    const record = await runTrial(
      bible,
      "permission",
      index,
      "我到点了，有话现在说。",
      muscleId,
    );
    records.push(record);
    console.log(
      `[permission ${index}/3] ${(record.ms / 1000).toFixed(1)}s 无新增=${
        record.checks.noProtagonistAddition ? "是" : "否"
      }`,
    );
  }

  fs.writeFileSync(
    path.join(outDir, "acceptance.jsonl"),
    records.map((record) => JSON.stringify(record)).join("\n") + "\n",
    "utf8",
  );
  const markdown = [
    buildMarkdown(records, bible),
    buildContinuity(outDir, bible),
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "acceptance.md"), markdown, "utf8");
  console.log(`写入 ${path.join(outDir, "acceptance.md")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
