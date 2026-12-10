/**
 * 无 key 三段式冒烟：强制 mock 上游，跑开场 + 3 回合。
 * 断言导演/人物/执笔三段都跑过、v2 账本结构正确、主角不进人物调用、
 * hint 不超过 90 字、正文没有复读变体。
 */
import { generateOpening } from "../../../lib/llm/generate";
import { buildStage, generateTurnV2 } from "../../../lib/llm/agents/turn";
import {
  buildWriterMessages,
  findMissingLine,
} from "../../../lib/llm/agents/writer";
import { parseCharacterOutput } from "../../../lib/llm/agents/character";
import {
  buildDirectorMessages,
  DIRECTOR_SYSTEM_PROMPT,
} from "../../../lib/llm/agents/director";
import {
  endsWithQuestion,
  findEchoKind,
  findRepeatedDecoration,
  findRepeatedEnvironmentCoda,
  findRepeatedNarration,
  recentEndsWithQuestion,
  stripRepeatedDecoration,
  stripRepeatedEnvironmentCoda,
  stripRepeatedNarration,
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
  const carried = buildStage(
    { bible, ledger: stageLedger, recent: [], input: "你好强啊" },
    stageDirector,
    stageThoughts,
  );
  if (!carried.includes("玩家位置：我站在长凳旁")) {
    fail("只有对白时没有沿用玩家上一拍的姿态");
  }
  if (!carried.some((entry) => entry.includes("12公斤哑铃"))) {
    fail("只有对白时没有沿用玩家的道具状态");
  }
  if (!carried.some((entry) => entry.includes("杠铃已归位"))) {
    fail("没有把人物这一拍的可见状态写进 stage");
  }
  const moved = buildStage(
    {
      bible,
      ledger: stageLedger,
      recent: [],
      input: "我起身把12公斤哑铃放回架上，站在旁边看。",
    },
    stageDirector,
    stageThoughts,
  );
  if (
    !moved.some(
      (entry) => entry.startsWith("玩家") && entry.includes("放回架"),
    )
  ) {
    fail("玩家写了新动作，stage 没有更新");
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
  const stripped = stripRepeatedNarration(
    [
      "走廊尽头的吹风机嗡嗡响着，远处有人在挑盘子，铁器偶尔轻碰一下。",
      "她把毛巾搭回架子上。",
    ],
    previousScene,
  );
  if (stripped.length !== 1 || !stripped[0]?.includes("毛巾")) {
    fail("重复段没有被安全删掉");
  }
  if (!recentEndsWithQuestion([["她问：「哪儿强？」"]])) {
    fail("没有认出上一场用问题收尾");
  }
  if (endsWithQuestion(["她看着他。"])) {
    fail("陈述句被认成问题");
  }

  // 装饰复读：同一件环境物件连续几场都写，就算逐字不同也要拦。
  const mopScenes = [
    ["楼道那头的拖把推过地面，水声断了一下。"],
    ["拖把停了一瞬，水声又续上。"],
  ];
  if (
    findRepeatedDecoration(
      ["楼道那头的拖把又推了一遍，水声断了一下。"],
      mopScenes,
    ) !== "拖把"
  ) {
    fail("没有认出反复出现的环境物件");
  }
  if (
    findRepeatedDecoration(
      ["她把拖把靠在墙角。"],
      [["拖把靠墙。"], ["拖把还湿着。"]],
    ) !== null
  ) {
    fail("带人物动作的句子被误判成环境复读");
  }
  const decorStripped = stripRepeatedDecoration(
    ["楼道那头的拖把又推了一遍，水声断了一下。她把毛巾搭回架上。"],
    mopScenes,
    ["周雾"],
  );
  if (
    decorStripped.length !== 1 ||
    decorStripped[0]?.includes("拖把") === true ||
    decorStripped[0]?.includes("毛巾") !== true
  ) {
    fail("重复的环境句没有被安全删掉");
  }
  const decorKept = stripRepeatedDecoration(
    ["张鹤天把拖把拎起来，靠回墙角。"],
    mopScenes,
    ["张鹤天"],
  );
  if (decorKept[0]?.includes("拖把") !== true) {
    fail("带人物动作的句子被误删");
  }
  if (
    stripRepeatedDecoration(
      ["楼道那头的拖把又推了一遍，水声断了一下。"],
      mopScenes,
      ["周雾"],
    ).length !== 0
  ) {
    fail("纯环境复读段没有被整段删掉");
  }

  // 连续用纯环境声响收尾，就算换了说法也算装饰复读；换景不算。
  const bucketScenes = [
    ["门外的水桶又磕了一下门框，声音隔着走廊传进来，很快就散了。"],
    ["走廊那头的水桶又闷闷响了一声，很快又静下去，器械区只剩两个人的动静。"],
  ];
  const coda = findRepeatedEnvironmentCoda(
    ["器械区静下来，走廊尽头拖把和水桶的响动隔一会儿浮上来一点，很快又沉回去。"],
    bucketScenes,
    ["张鹤天"],
  );
  if (coda === null) {
    fail("没有认出反复用环境声响收尾");
  }
  if (
    findRepeatedEnvironmentCoda(
      ["她站在凳后没再动，目光落回架上的杠铃。"],
      bucketScenes,
      ["张鹤天"],
    ) !== null
  ) {
    fail("人物收尾被误判成环境复读");
  }
  const codaStripped = stripRepeatedEnvironmentCoda(
    [
      "她站在凳后没再动。器械区静下来，走廊尽头拖把和水桶的响动隔一会儿浮上来一点，很快又沉回去。",
    ],
    bucketScenes,
    ["张鹤天"],
  );
  if (
    codaStripped.length !== 1 ||
    codaStripped[0]?.includes("水桶") === true ||
    codaStripped[0]?.includes("她站在凳后") !== true
  ) {
    fail("重复的环境收尾句没有被安全删掉");
  }
  if (
    findRepeatedEnvironmentCoda(
      ["夜里起了风，街对面的招牌被吹得直响。"],
      [["楼道尽头的窗户没关严，风从缝里钻进来。"]],
      [],
    ) !== null
  ) {
    fail("正常换景被误判成环境复读");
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
