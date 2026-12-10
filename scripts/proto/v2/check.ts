/**
 * 无 key 三段式冒烟：强制 mock 上游，跑开场 + 3 回合。
 * 断言导演/人物/执笔三段都跑过、v2 账本结构正确、主角不进人物调用、
 * hint 不超过 90 字、正文没有复读变体。
 */
import { generateOpening } from "../../../lib/llm/generate";
import {
  buildStage,
  generateTurnV2,
  resolveBeat,
} from "../../../lib/llm/agents/turn";
import {
  buildWriterMessages,
  findInventedLine,
  findMissingLine,
  WRITER_SYSTEM_PROMPT,
} from "../../../lib/llm/agents/writer";
import {
  CHARACTER_SYSTEM_PROMPT,
  parseCharacterOutput,
} from "../../../lib/llm/agents/character";
import {
  buildDirectorMessages,
  DIRECTOR_SYSTEM_PROMPT,
} from "../../../lib/llm/agents/director";
import {
  endsWithQuestion,
  findEchoKind,
  findRepeatedNarration,
  recentEndsWithQuestion,
} from "../../../lib/llm/agents/echo";
import {
  cloneLedgerV2,
  emptyLedgerV2,
  parseLedgerV2,
  parseSession,
  type GameSession,
  type LedgerV2,
} from "../../../lib/session";
import type {
  DirectorOutput,
  MindBeat,
} from "../../../lib/llm/agents/types";
import { parseWorldBible, type WorldBible } from "../../../lib/world";

process.env.MOIRA_LLM = "mock";

const now = new Date().toISOString();
const bible: WorldBible = parseWorldBible({
  version: 1,
  id: "mock-check",
  createdAt: now,
  updatedAt: now,
  oneline: "一个学生带着自己的秘密回到旧校舍。",
  firstScene: "他推开门，旧校舍里有人先到了。",
  world: {
    name: "旧校舍",
    tone: "restrained",
    harshness: "relationships",
    rules: { items: ["夜里十点熄灯"] },
  },
  characters: [
    {
      id: "p1",
      name: "林岸",
      gender: "male",
      personality: "话少，先看再动。",
      looks: "中等个子，旧外套。",
      abilities: "记得住每一张脸。",
      likes: "想把事情弄清楚。",
      weaknesses: "怕被人看穿。",
      secrets: "他其实认识这里。",
    },
    {
      id: "n1",
      name: "周雾",
      gender: "female",
      personality: "说话直，心里有数。",
      looks: "长发，袖口卷到手肘。",
      abilities: "能听出话里的谎。",
      likes: "想看他先开口。",
      weaknesses: "怕被丢下。",
      secrets: "她拿走了那份名单。",
    },
  ],
  relationships: {
    items: [
      {
        id: "r1",
        fromId: "p1",
        toId: "n1",
        kind: "old-acquaintance",
        tension: "两个人都装作第一次见。",
        debt: "",
      },
    ],
  },
});

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const opening = await generateOpening(bible);
  if (opening.provider !== "mock") {
    fail("开场没有走 mock");
  }
  if (!("present" in opening.ledger) || !("minds" in opening.ledger)) {
    fail("开场账本不是 v2");
  }

  let ledger: LedgerV2 = cloneLedgerV2(opening.ledger);
  if (ledger.present.length !== 2) {
    fail(`开场 present 应为 2，实际 ${ledger.present.length}`);
  }
  if (ledger.clockMinutes !== 0) {
    fail(`开场 clockMinutes 应为 0，实际 ${ledger.clockMinutes}`);
  }

  const inputs = [
    "我把外套搭在椅背上：「你先说。」",
    "我往前半步：「名单在哪？」",
    "我没接话，只看着她。",
    "你好强啊",
  ];
  let sessionScenes: GameSession["scenes"] = [
    { id: "opening", paragraphs: opening.paragraphs, ledger: cloneLedgerV2(ledger) },
  ];

  for (let turn = 1; turn <= inputs.length; turn += 1) {
    const recent = sessionScenes.slice(-3).map((scene) => scene.paragraphs);
    const result = await generateTurnV2({
      bible,
      ledger,
      recent,
      input: inputs[turn - 1],
    });

    if (result.provider !== "mock") {
      fail("回合没有走 mock");
    }
    if (result.thoughts.n1 === undefined) {
      fail(`第 ${turn} 回合人物 n1 没有想法`);
    }
    if (result.thoughts.p1 !== undefined) {
      fail(`第 ${turn} 回合给主角跑了人物调用`);
    }
    if (result.ledger.present.length !== 2) {
      fail(`第 ${turn} 回合 present 丢了人`);
    }
    if (result.ledger.recap.length < 1 || result.ledger.recap.length > 3) {
      fail(`第 ${turn} 回合 recap 数量不对：${result.ledger.recap.length}`);
    }
    if (result.ledger.clock.length > 3) {
      fail(`第 ${turn} 回合 clock 超过 3 条`);
    }
    if (!Array.isArray(result.ledger.stage)) {
      fail(`第 ${turn} 回合 stage 不是数组`);
    }
    if (result.ledger.stage.length > 8) {
      fail(`第 ${turn} 回合 stage 超过 8 条`);
    }
    for (const entry of result.ledger.stage) {
      if (entry.length > 90) {
        fail(`第 ${turn} 回合 stage 条目超过 90 字`);
      }
    }
    const playerFacts = result.ledger.stage.filter((entry) =>
      entry.startsWith("玩家"),
    );
    if (turn === 1 && !playerFacts.some((entry) => entry.includes("外套"))) {
      fail(`第 ${turn} 回合没有记住玩家搭外套`);
    }
    if (turn === 2 && !playerFacts.some((entry) => entry.includes("往前半步"))) {
      fail(`第 ${turn} 回合没有更新玩家位置`);
    }
    if (
      turn >= 3 &&
      !playerFacts.some((entry) => entry.includes("往前半步"))
    ) {
      fail(`第 ${turn} 回合只有对白时没有沿用玩家位置`);
    }
    if (
      turn >= 3 &&
      !playerFacts.some((entry) => entry.includes("外套"))
    ) {
      fail(`第 ${turn} 回合没有沿用玩家放下的道具`);
    }
    if (result.ledger.stage.some((entry) => entry.startsWith("周雾：")) !== true) {
      fail(`第 ${turn} 回合没有记住周雾的可见状态`);
    }
    if (result.ledger.minds.n1 === undefined) {
      fail(`第 ${turn} 回合 n1 没有记忆`);
    }
    const mind = result.ledger.minds.n1;
    if (mind.lastSeen !== result.ledger.clockMinutes) {
      fail(
        `第 ${turn} 回合 lastSeen 应为 ${result.ledger.clockMinutes}，实际 ${mind.lastSeen}`,
      );
    }
    if (mind.whereabouts.trim() === "") {
      fail(`第 ${turn} 回合 n1 没有 whereabouts`);
    }
    if (mind.mood.trim() === "") {
      fail(`第 ${turn} 回合 n1 没有 mood`);
    }
    if (!Array.isArray(mind.knows) || !Array.isArray(mind.owes)) {
      fail(`第 ${turn} 回合 n1 的 knows/owes 不是数组`);
    }
    if (result.ledger.clockMinutes < ledger.clockMinutes) {
      fail(`第 ${turn} 回合 clockMinutes 倒退了`);
    }
    if (result.hint === null || result.hint.length > 90) {
      fail(`第 ${turn} 回合 hint 不合规`);
    }
    const echo = findEchoKind(inputs[turn - 1], result.paragraphs, bible);
    if (echo !== null) {
      fail(`第 ${turn} 回合复读：${echo}`);
    }

    const scene = {
      id: `turn-${turn}`,
      paragraphs: result.paragraphs,
      action: inputs[turn - 1],
      ledger: cloneLedgerV2(result.ledger),
      thoughts: result.thoughts,
      ...(result.hint === null ? {} : { hint: result.hint }),
    };
    sessionScenes = [...sessionScenes, scene];
    ledger = result.ledger;

    const session: GameSession = {
      version: 2,
      bible,
      ledger,
      initialLedger: cloneLedgerV2(opening.ledger),
      scenes: sessionScenes,
      ended: false,
      createdAt: now,
      updatedAt: now,
    };
    const loaded = parseSession(session);
    if (loaded.ledger.minds.n1?.whereabouts !== mind.whereabouts) {
      fail(`第 ${turn} 回合 whereabouts 没有持久化`);
    }
    if (loaded.ledger.clockMinutes !== result.ledger.clockMinutes) {
      fail(`第 ${turn} 回合 clockMinutes 没有持久化`);
    }
  }

  console.log(
    `PASS: 开场 + ${inputs.length} 回合三段式（导演/人物/执笔）、v2 账本、只读记忆、无复读。`,
  );
  if (emptyLedgerV2().present.length !== 0) {
    fail("emptyLedgerV2 不是空 present");
  }
  // 八字段整份读回；多键、超限、类型不对都必须被当成坏一版。
  const character = bible.characters[1];
  if (character === undefined) {
    fail("测试用人物不存在");
    return;
  }
  const goodMemory = {
    mood: "心里先热了一下",
    view: ["他说话直"],
    knows: ["他自己上楼"],
    owes: [],
    state: ["站在走廊"],
    wanted: ["让他抬头"],
    whereabouts: "走廊原位",
  };
  const parsed = parseCharacterOutput(
    {
      mood: "有点意外",
      want: "看他反应",
      action: "",
      line: "",
      silent: "",
      did: "",
      memory: goodMemory,
    },
    character,
  );
  if (parsed.memory.knows[0] !== "他自己上楼") {
    fail("八字段 memory 没有读回 knows");
  }
  if (parsed.memory.lastSeen !== 0) {
    fail("人物输出的 lastSeen 应留空由系统写");
  }
  const bad = [
    { label: "未知键", memory: { ...goodMemory, remembers: [] } },
    { label: "mood 超长", memory: { ...goodMemory, mood: "长".repeat(41) } },
    {
      label: "knows 超条数",
      memory: { ...goodMemory, knows: ["一", "二", "三", "四", "五", "六"] },
    },
    { label: "whereabouts 缺失", memory: { ...goodMemory, whereabouts: undefined } },
    {
      label: "knows 类型不对",
      memory: { ...goodMemory, knows: "他自己上楼" },
    },
  ];
  for (const item of bad) {
    let threw = false;
    try {
      parseCharacterOutput(
        {
          mood: "有点意外",
          want: "看他反应",
          action: "",
          line: "",
          silent: "",
          did: "",
          memory: item.memory,
        },
        character,
      );
    } catch {
      threw = true;
    }
    if (!threw) {
      fail(`人物输出校验漏掉了：${item.label}`);
    }
  }

  // 玩家只说话时沿用上一拍的位置；写了新动作才更新。
  const stageLedger = cloneLedgerV2(emptyLedgerV2());
  stageLedger.present = ["p1", "n1"];
  stageLedger.stage = [
    "玩家位置：我站在长凳旁",
    "玩家道具：我把12公斤哑铃放回架上",
    "周雾：把杠铃放回架",
  ];
  const stageDirector: DirectorOutput = {
    present: ["p1", "n1"],
    place: "",
    time: "",
    cue: [],
    clock: [],
    offstage: [],
  };
  const stageThoughts: Record<string, MindBeat> = {
    n1: {
      mood: "",
      want: "",
      action: "",
      line: "",
      silent: "",
      did: "",
      memory: {
        mood: "",
        view: [],
        knows: [],
        owes: [],
        state: [],
        wanted: [],
        whereabouts: "站在长凳旁，杠铃已归位",
        lastSeen: 0,
      },
    },
  };
  const resolveOf = (
    input: string,
    ledger: LedgerV2 = stageLedger,
    director: DirectorOutput = stageDirector,
    thoughts: Record<string, MindBeat> = stageThoughts,
    advance = false,
  ) =>
    resolveBeat({ bible, ledger, input, advance }, director, thoughts);
  const stageOf = (
    input: string,
    ledger: LedgerV2 = stageLedger,
    director: DirectorOutput = stageDirector,
    thoughts: Record<string, MindBeat> = stageThoughts,
    advance = false,
  ): string[] =>
    buildStage(
      { bible, ledger, input, advance },
      director,
      resolveOf(input, ledger, director, thoughts, advance),
    );
  const carried = stageOf("你好强啊");
  if (!carried.includes("玩家位置：我站在长凳旁")) {
    fail("只有对白时没有沿用玩家上一拍的姿态");
  }
  if (!carried.some((entry) => entry.includes("12公斤哑铃"))) {
    fail("只有对白时没有沿用玩家的道具状态");
  }
  if (
    carried.some(
      (entry) =>
        entry.startsWith("玩家随身：") && entry.includes("12公斤哑铃"),
    )
  ) {
    fail("没有动作时，放回架上的哑铃又回到了玩家手里");
  }
  if (!carried.some((entry) => entry.includes("杠铃已归位"))) {
    fail("没有把人物这一拍的可见状态写进 stage");
  }
  const moved = stageOf("我起身把12公斤哑铃放回架上，站在旁边看。");
  if (
    !moved.some(
      (entry) => entry.startsWith("玩家") && entry.includes("放回架"),
    )
  ) {
    fail("玩家写了新动作，stage 没有更新");
  }
  if (
    !moved.some(
      (entry) => entry.startsWith("玩家位置：") && entry.includes("站在旁边"),
    )
  ) {
    fail("没有把玩家最后停下的位置写进 stage");
  }

  // 起始坐在凳上：否定动作不能覆盖坐姿，也不能把整句话写成事实。
  const seatedLedger = cloneLedgerV2(stageLedger);
  seatedLedger.stage = ["玩家位置：坐在长凳上"];
  const negated = stageOf("我没有站起来，只看着她。", seatedLedger);
  if (!negated.some((entry) => entry === "玩家位置：坐在长凳上")) {
    fail("否定动作覆盖了玩家上一拍的坐姿");
  }
  if (negated.some((entry) => entry.includes("没有站起来") || entry.includes("只看着她"))) {
    fail("否定动作或视线被写进了 stage");
  }

  // 省略「我」的姿态也要认；只把姿态小句写进位置，不把整句都写成事实。
  const bare = stageOf("起身退到旁边。", seatedLedger);
  if (!bare.some((entry) => entry.startsWith("玩家位置：") && entry.includes("退到旁边"))) {
    fail("省略主语的姿态没有更新玩家位置");
  }
  const scoped = stageOf("我起身退到旁边，顺手拿起毛巾。");
  const scopedPosition = scoped.find((entry) => entry.startsWith("玩家位置："));
  if (scopedPosition === undefined || !scopedPosition.includes("退到旁边") || scopedPosition.includes("毛巾")) {
    fail(`玩家位置把整句话都写成了事实：${scopedPosition ?? "（缺失）"}`);
  }
  if (!scoped.some((entry) => entry.startsWith("玩家随身：") && entry.includes("毛巾"))) {
    fail("没有记录玩家拿起的随身物");
  }

  // 快进/换场：清掉场景内位置和道具，保留玩家随身物；不跨场断言人物旧状态。
  const advanceLedger = cloneLedgerV2(stageLedger);
  advanceLedger.place = "器械区";
  advanceLedger.stage = [
    "玩家位置：我站在卧推凳旁",
    "玩家道具：12公斤哑铃放回架上",
    "玩家随身：毛巾搭在肩上",
    "周雾：坐在长凳上",
  ];
  const advanceDirector: DirectorOutput = {
    ...stageDirector,
    place: "更衣室",
    time: "稍后",
  };
  const advanced = stageOf("", advanceLedger, advanceDirector, stageThoughts, true);
  if (
    advanced.some(
      (entry) =>
        entry.startsWith("玩家位置：") ||
        entry.startsWith("玩家道具：") ||
        entry.startsWith("周雾："),
    )
  ) {
    fail("快进没有清掉场景内的位置、道具或人物旧状态");
  }
  if (!advanced.some((entry) => entry.startsWith("玩家随身：") && entry.includes("毛巾"))) {
    fail("快进丢了玩家随身物");
  }

  // 玩家这一句已经动了同一件东西时，人物候选动作在结算阶段就让位：
  // 执笔拿不到它，stage 也不断言它，只保留上一拍已经看见的状态。
  const conflictThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts["n1"]!,
      action: "把杠铃又往左推了一点",
      did: "把杠铃又往左推了一点",
      memory: {
        ...stageThoughts["n1"]!.memory,
        whereabouts: "把杠铃又往左推了一点",
      },
    },
  };
  const conflictInput = "我把杠铃放回架上。";
  const conflict = resolveOf(
    conflictInput,
    stageLedger,
    stageDirector,
    conflictThoughts,
  );
  if (conflict.dropped[0]?.reason !== "player-conflict") {
    fail("玩家动过同一件东西时，人物动作没有被结算掉");
  }
  if (
    conflict.thoughts["n1"]?.action !== "" ||
    conflict.thoughts["n1"]?.did !== ""
  ) {
    fail("被结算掉的人物动作仍留给了执笔");
  }
  const conflictStage = buildStage(
    { bible, ledger: stageLedger, input: conflictInput },
    stageDirector,
    conflict,
  );
  if (conflictStage.some((entry) => entry.includes("往左推"))) {
    fail("被否掉的人物动作仍进了 stage");
  }
  if (
    !conflictStage.some(
      (entry) => entry.startsWith("周雾：") && entry.includes("把杠铃放回架"),
    )
  ) {
    fail("人物动作让位时没有保留上一拍已经看见的状态");
  }
  const keptAction = stageOf(
    "你好强啊。",
    stageLedger,
    stageDirector,
    conflictThoughts,
  );
  if (!keptAction.some((entry) => entry.includes("往左推"))) {
    fail("没有冲突的人物动作没有进 stage");
  }

  // 对白-only 的一拍没有新状态时，沿用上一拍已经看见的人物状态。
  const silentThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts["n1"]!,
      memory: { ...stageThoughts["n1"]!.memory, whereabouts: "" },
    },
  };
  const carriedNpc = stageOf("你好强啊", stageLedger, stageDirector, silentThoughts);
  if (!carriedNpc.some((entry) => entry.startsWith("周雾：") && entry.includes("把杠铃放回架"))) {
    fail("对白-only 的一拍没有沿用人物的可见状态");
  }

  // 旧 v2 存档的「玩家：」前缀仍当作位置读。
  const legacyLedger = cloneLedgerV2(stageLedger);
  legacyLedger.stage = ["玩家：站在窗边", "玩家道具：放在桌上的杯子"];
  const legacy = stageOf("你好强啊", legacyLedger);
  if (!legacy.some((entry) => entry === "玩家位置：站在窗边")) {
    fail("旧 v2 存档的玩家前缀没有读成位置");
  }

  // 输入契约：上一拍正文只出现一次，不再用逐字收尾句当锚点。
  const ambientScene = [
    "周雾把杠铃放回架，退开半步。",
    "长凳上的人还坐着，呼吸慢下来。",
    "楼道那头的水声又响起来，隔着墙，一阵一阵的。",
  ];
  const ambientTail = ambientScene[2]!;
  const writerContext = buildWriterMessages({
    bible,
    ledger: stageLedger,
    recent: [ambientScene],
    input: "你歇会儿。",
    advance: false,
    director: stageDirector,
    thoughts: stageThoughts,
    present: ["p1", "n1"],
  })[1]?.content;
  if (typeof writerContext !== "string") {
    fail("执笔上下文不是字符串");
  }
  const writerTailCount = writerContext.split(ambientTail).length - 1;
  if (writerTailCount !== 1) {
    fail(`执笔上下文重复注入了上一拍收尾句（${writerTailCount} 次）`);
  }
  if (writerContext.includes("上一场停在哪")) {
    fail("执笔上下文仍有逐字收尾锚点");
  }
  if (!writerContext.includes("玩家位置：我站在长凳旁")) {
    fail("执笔上下文丢了玩家位置");
  }
  if (!writerContext.includes("我把12公斤哑铃放回架上")) {
    fail("执笔上下文丢了玩家道具状态");
  }
  const directorContext = buildDirectorMessages({
    bible,
    ledger: stageLedger,
    recent: [ambientScene],
    input: "你歇会儿。",
    advance: false,
  })[1]?.content;
  if (typeof directorContext !== "string") {
    fail("导演上下文不是字符串");
  }
  const directorTailCount = directorContext.split(ambientTail).length - 1;
  if (directorTailCount !== 1) {
    fail(`导演上下文重复注入了上一拍收尾句（${directorTailCount} 次）`);
  }
  if (
    directorContext.includes("【上回说到】") ||
    directorContext.includes("【上一场正文】")
  ) {
    fail("导演上下文仍有重复的正文块");
  }
  if (!DIRECTOR_SYSTEM_PROMPT.includes("新出现的外部条件")) {
    fail("导演 cue 没有只收这一拍的新条件");
  }
  if (DIRECTOR_SYSTEM_PROMPT.includes("正在被什么打扰")) {
    fail("导演 cue 仍在要求重复上一拍的背景");
  }
  // 判重只作回归断言：同样的收尾句再出现，必须能被独立认出。
  if (
    findRepeatedNarration([ambientTail], [ambientScene])?.kind !== "sentence"
  ) {
    fail("收尾句复读没有被回归判重认出");
  }

  // 人物给了台词，正文必须真的写出来；只写「她问了一句」要拦下重写。
  const lineThoughts: Record<string, MindBeat> = {
    n1: { ...stageThoughts["n1"]!, line: "你来了，坐吧。" },
  };
  if (
    findMissingLine(["张鹤天站着没动。"], lineThoughts, ["n1"]) !== "你来了，坐吧。"
  ) {
    fail("没有发现被漏掉的人物台词");
  }
  if (
    findMissingLine(["张鹤天站着没动，「你来了，坐吧。」"], lineThoughts, ["n1"]) !==
    null
  ) {
    fail("已经写出的台词被误判成漏掉");
  }

  // 跨回合逐字重复：标点/空白变体也要抓到；短句不算。
  const previousScene = [
    ["走廊尽头的吹风机嗡嗡响着，远处有人在挑盘子，铁器偶尔轻碰一下。"],
  ];
  const repeated = findRepeatedNarration(
    ["走廊尽头的吹风机嗡嗡响着， 远处有人在挑盘子；铁器偶尔轻碰一下。"],
    previousScene,
  );
  if (repeated?.kind !== "paragraph") {
    fail("没有抓到跨回合逐字重复的环境段");
  }
  if (findRepeatedNarration(["他站在门口。"], [["他站在门口。"]]) !== null) {
    fail("短句被误判成逐字重复");
  }
  // 长句只改一个虚词，也算复读；否则模型会「换个也字再抄一遍」。
  const nearRepeat = findRepeatedNarration(
    [
      "张鹤天把杠铃收回胸口，停了一停，像把这句话一并压进胸口的重量里。",
    ],
    [
      [
        "夸的话落在器械区里，没有马上被接住。张鹤天把杠铃收回胸口，停了一停，像把这句话也一并压进胸口的重量里。",
      ],
    ],
  );
  if (nearRepeat?.kind !== "sentence") {
    fail("长句近逐字重复没有被抓到");
  }
  if (
    findRepeatedNarration(
      ["她把手放回膝上。"],
      [["她把水杯放回桌上。"]],
    ) !== null
  ) {
    fail("普通短动作被误判成近重复");
  }
  // 判重只保留为回归检查：同样的新台词不能被删掉。
  const spokenLoss =
    "她把已经归架的杠铃又往左推了一点直到它稳稳地贴着架子边缘：「我想跟你谈件事。」";
  const spokenLossRecent = [
    ["她把已经归架的杠铃又往左推了一点直到它稳稳地贴着架子边缘。"],
  ];
  const spokenLossHit = findRepeatedNarration([spokenLoss], spokenLossRecent);
  if (
    spokenLossHit?.kind !== "paragraph" ||
    !spokenLossHit.text.includes("我想跟你谈件事")
  ) {
    fail("跨回合判重没有把带新台词的整段原样交回");
  }
  if (!recentEndsWithQuestion([["她问：「哪儿强？」"]])) {
    fail("没有认出上一场用问题收尾");
  }
  if (endsWithQuestion(["她看着他。"])) {
    fail("陈述句被认成问题");
  }

  // 台词边界：line 是唯一的台词来源，silent / mood / want 不能变成引号台词。
  if (!CHARACTER_SYSTEM_PROMPT.includes("line 为空时")) {
    fail("人物提示没有写清 line 为空时不要补台词");
  }
  if (!CHARACTER_SYSTEM_PROMPT.includes("绝不能写成带引号的台词")) {
    fail("人物提示没有禁止把 silent 写成台词");
  }
  if (!WRITER_SYSTEM_PROMPT.includes("绝不能变成带引号的台词")) {
    fail("执笔提示没有禁止把 silent 写成台词");
  }
  if (!WRITER_SYSTEM_PROMPT.includes("line 为空时")) {
    fail("执笔提示没有写清 line 为空时不要补台词");
  }
  const emptyLineThoughts: Record<string, MindBeat> = {
    n1: { ...stageThoughts["n1"]!, line: "" },
  };
  if (findMissingLine(["张鹤天站着没动。"], emptyLineThoughts, ["n1"]) !== null) {
    fail("line 为空时仍要求正文出现台词");
  }
  // 全员没有 line 时，正文里的引号台词只能是凭空补的。
  if (
    findInventedLine(
      ["张鹤天站着没动。「重量齐了。」"],
      emptyLineThoughts,
      ["n1"],
    ) === null
  ) {
    fail("全员没台词时，没有认出正文里虚构的引号台词");
  }
  if (
    findInventedLine(["张鹤天没说话。「嗯。」"], emptyLineThoughts, ["n1"]) ===
    null
  ) {
    fail("全员没台词时，短促的引号语气词没有被认出");
  }
  if (
    findInventedLine(["张鹤天站着没动。"], emptyLineThoughts, ["n1"]) !==
    null
  ) {
    fail("没有引号台词时被误判成虚构台词");
  }
  if (
    findInventedLine(
      ["张鹤天站着没动，「你来了，坐吧。」"],
      lineThoughts,
      ["n1"],
    ) !== null
  ) {
    fail("人物真的说了话，却被当成虚构台词");
  }
  if (
    findInventedLine(
      [
        "张鹤天站着没动，「你来了，坐吧。」「站那儿当看客，我可没空陪你耗。」",
      ],
      lineThoughts,
      ["n1"],
    ) === null
  ) {
    fail("人物 line 之外多出来的长台词没有被认出");
  }
  if (
    findInventedLine(["张鹤天站着没动，“看着”。"], lineThoughts, ["n1"]) !==
    null
  ) {
    fail("短引词被误判成虚构台词");
  }

  // 旧 v2 存档没有 stage 也要能读；坏条目按上限裁剪。
  const rawLedger = { ...emptyLedgerV2() } as Record<string, unknown>;
  delete rawLedger.stage;
  if (parseLedgerV2(rawLedger, bible).stage.length !== 0) {
    fail("缺 stage 的旧存档没有按空数组读");
  }
  const longStage = parseLedgerV2(
    {
      ...emptyLedgerV2(),
      stage: ["长".repeat(120), "同一句", "同一句"],
    },
    bible,
  );
  if (longStage.stage[0]?.length !== 90 || longStage.stage.length !== 2) {
    fail("stage 没有按上限裁剪或去重");
  }
}

void main();
