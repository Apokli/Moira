/**
 * 无 key 三段式冒烟：强制 mock 上游，跑开场 + 3 回合。
 * 断言导演/人物/执笔三段都跑过、v2 账本结构正确、手动回合主角不进人物调用、
 * 托管回合主角由人物阶段扮演、hint 不超过 90 字、正文没有复读变体。
 */
import { generateOpening } from "../../../lib/llm/generate";
import {
  buildNextLedger,
  buildStage,
  buildWriterInput,
  generateTurnV2,
  pendingOffersFor,
  resolveBeat,
} from "../../../lib/llm/agents/turn";
import {
  buildWriterMessages,
  fallbackWriter,
  findDirectionEcho,
  findInventedLine,
  findMissingLine,
  stripProtagonistInvention,
  WRITER_SYSTEM_PROMPT,
} from "../../../lib/llm/agents/writer";
import {
  isDeliberatePlayerText,
  resolvePlayerAnchor,
  selectPlayerAnchor,
} from "../../../lib/llm/agents/playerAnchor";
import {
  parseTurnInput,
  resolveTurnInput,
  restoreTurnInput,
} from "../../../lib/llm/agents/playerInput";
import {
  buildCharacterMessages,
  CHARACTER_SYSTEM_PROMPT,
  parseCharacterOutput,
} from "../../../lib/llm/agents/character";
import {
  applyDirectorGuards,
  buildDirectorMessages,
  DIRECTOR_SYSTEM_PROMPT,
  parseDirectorOutput,
} from "../../../lib/llm/agents/director";
import { parsePlayerFacts, objectCustody } from "../../../lib/llm/agents/stageState";
import {
  endsWithQuestion,
  findEchoKind,
  findRepeatedNarration,
  recentEndsWithQuestion,
} from "../../../lib/llm/agents/echo";
import {
  SESSION_LIMITS,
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
    // mock 导演不调用模型，也不猜玩家动作；玩家状态由下面的合成用例单独覆盖。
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

  // steps 是可选数组：一步、多步都读回；坏一版（超步数、未知键、boundary 非布尔）要重试。
  const stepOutput = parseCharacterOutput(
    {
      mood: "有点意外",
      want: "看他反应",
      action: "",
      line: "",
      silent: "",
      did: "",
      steps: [
        { action: "把杠铃放回架", line: "", boundary: false },
        { action: "", line: "你看着。", boundary: false },
      ],
      memory: goodMemory,
    },
    character,
  );
  if (
    stepOutput.steps?.length !== 2 ||
    stepOutput.steps[0]?.action !== "把杠铃放回架" ||
    stepOutput.steps[1]?.line !== "你看着。" ||
    stepOutput.steps[1]?.boundary !== false
  ) {
    fail("人物输出的 steps 没有按顺序读回");
  }
  const receiptOutput = parseCharacterOutput(
    {
      mood: "有点意外",
      want: "把钥匙拿稳",
      action: "",
      line: "",
      silent: "",
      did: "",
      steps: [
        {
          action: "接过钥匙",
          line: "",
          boundary: false,
          receives: "钥匙",
        },
      ],
      memory: goodMemory,
    },
    character,
  );
  if (receiptOutput.steps?.[0]?.receives !== "钥匙") {
    fail("人物输出的 receives 没有读回");
  }
  const useOutput = parseCharacterOutput(
    {
      mood: "有点意外",
      want: "把门打开",
      action: "",
      line: "",
      silent: "",
      did: "",
      steps: [
        {
          action: "用钥匙开锁",
          line: "",
          boundary: false,
          uses: "钥匙",
        },
      ],
      memory: goodMemory,
    },
    character,
  );
  if (useOutput.steps?.[0]?.uses !== "钥匙") {
    fail("人物输出的 uses 没有读回");
  }
  const topReceiptOutput = parseCharacterOutput(
    {
      mood: "有点意外",
      want: "把钥匙拿稳",
      action: "接过钥匙",
      line: "",
      silent: "",
      did: "接过钥匙",
      receives: "钥匙",
      steps: [],
      memory: goodMemory,
    },
    character,
  );
  if (topReceiptOutput.receives !== "钥匙") {
    fail("人物输出的顶层 receives 没有读回");
  }
  const noStepOutput = parseCharacterOutput(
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
  if (noStepOutput.steps?.length !== 0) {
    fail("旧人物输出没有 steps 时没有按空数组读");
  }
  const badSteps = [
    {
      label: "超过步数",
      steps: Array.from({ length: 5 }, () => ({
        action: "",
        line: "嗯。",
        boundary: false,
      })),
    },
    {
      label: "步骤未知键",
      steps: [{ action: "", line: "嗯。", boundary: false, note: "x" }],
    },
    {
      label: "boundary 非布尔",
      steps: [{ action: "", line: "嗯。", boundary: "是" }],
    },
  ];
  for (const item of badSteps) {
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
          steps: item.steps,
          memory: goodMemory,
        },
        character,
      );
    } catch {
      threw = true;
    }
    if (!threw) {
      fail(`人物 steps 校验漏掉了：${item.label}`);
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
  const playerDirector = (
    position = "",
    changes: Array<{ kind: "carry" | "prop"; fact: string }> = [],
    handoffs: Array<{
      fact: string;
      object: string;
      recipient: string;
    }> = [],
  ): DirectorOutput => ({
    ...stageDirector,
    player: { position, changes, handoffs },
  });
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
  const moved = stageOf(
    "我起身把12公斤哑铃放回架上，站在旁边看。",
    stageLedger,
    playerDirector("站在旁边", [
      { kind: "prop", fact: "把12公斤哑铃放回架上" },
    ]),
  );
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
  const bare = stageOf(
    "起身退到旁边。",
    seatedLedger,
    playerDirector("起身退到旁边"),
  );
  if (!bare.some((entry) => entry.startsWith("玩家位置：") && entry.includes("退到旁边"))) {
    fail("省略主语的姿态没有更新玩家位置");
  }
  const scoped = stageOf(
    "我起身退到旁边，顺手拿起毛巾。",
    stageLedger,
    playerDirector("起身退到旁边", [
      { kind: "carry", fact: "拿起毛巾" },
    ]),
  );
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

  // 玩家变化只认导演给出的、带原文依据的条目；不从中文动词里猜。
  const directorFor = (input: string) => ({
    bible,
    ledger: stageLedger,
    recent: [] as string[][],
    input,
    advance: false,
  });
  const evidence = (
    fact: string,
    source: string,
    extra: Record<string, unknown> = {},
  ) => ({ fact, source, actor: "player", happened: true, ...extra });
  const positionEvidence = (
    fact: string,
    source: string,
    kind: "pose" | "move" | "observe" | "other" = "move",
  ) => evidence(fact, source, { kind });
  const changeEvidence = (
    kind: "carry" | "prop",
    fact: string,
    source: string,
    extra: Record<string, unknown> = {},
  ) => ({ kind, ...evidence(fact, source, extra) });

  // 片段证据再「自洽」也不收：source 必须覆盖完整小句/整句。
  const observed = parseDirectorOutput(
    {
      player: {
        position: positionEvidence("坐下", "她坐下", "pose"),
        changes: [],
      },
    },
    directorFor("我看着她坐下。"),
  );
  if (observed.player?.position !== "") {
    fail("只截「坐下」的片段依据被当成了玩家位置");
  }
  const observedItem = parseDirectorOutput(
    {
      player: {
        position: { fact: "", source: "" },
        changes: [
          changeEvidence("carry", "拿起哑铃", "她拿起哑铃"),
        ],
      },
    },
    directorFor("刚才她拿起哑铃的时候，我一句话也没说。"),
  );
  if (observedItem.player?.changes.length !== 0) {
    fail("只截 NPC 动作的片段依据被当成了玩家道具");
  }
  const negatedModel = parseDirectorOutput(
    {
      player: {
        position: positionEvidence("站起来", "站起来", "pose"),
        changes: [],
      },
    },
    directorFor("我没有站起来，只看着她。"),
  );
  if (negatedModel.player?.position !== "") {
    fail("只截「站起来」的片段依据被当成了玩家位置");
  }
  const quotedModel = parseDirectorOutput(
    {
      player: {
        position: { fact: "", source: "" },
        changes: [
          changeEvidence("carry", "拿起水壶", "我拿起水壶"),
        ],
      },
    },
    directorFor("我说：「我拿起水壶。」"),
  );
  if (quotedModel.player?.changes.length !== 0) {
    fail("对白里的假依据被写成了玩家道具");
  }
  const unsupportedModel = parseDirectorOutput(
    {
      player: {
        position: { fact: "", source: "" },
        changes: [
          changeEvidence("carry", "拿起水壶", "我拿起哑铃"),
        ],
      },
    },
    directorFor("我拿起水壶。"),
  );
  if (unsupportedModel.player?.changes.length !== 0) {
    fail("source 对不上的变化没有被拒绝");
  }
  const observationAsPosition = parseDirectorOutput(
    {
      player: {
        position: positionEvidence("我只是看着", "我只是看着", "observe"),
        changes: [],
      },
    },
    directorFor("我只是看着。"),
  );
  if (observationAsPosition.player?.position !== "") {
    fail("observe 类型被写成了玩家位置");
  }
  const missingKind = parseDirectorOutput(
    {
      player: {
        position: evidence("我只是看着", "我只是看着"),
        changes: [],
      },
    },
    directorFor("我只是看着。"),
  );
  if (missingKind.player?.position !== "") {
    fail("缺 position.kind 的条目没有被拒绝");
  }
  const missingHappened = parseDirectorOutput(
    {
      player: {
        position: {
          fact: "起身退到旁边",
          source: "起身退到旁边",
          actor: "player",
          kind: "move",
        },
        changes: [],
      },
    },
    directorFor("起身退到旁边。"),
  );
  if (missingHappened.player?.position !== "") {
    fail("缺 happened 的条目没有被拒绝");
  }
  const explicitModel = parseDirectorOutput(
    {
      player: {
        position: positionEvidence("起身退到旁边", "我起身退到旁边"),
        changes: [
          changeEvidence(
            "carry",
            "拿起毛巾",
            "我起身退到旁边，拿起毛巾",
          ),
        ],
      },
    },
    directorFor("我起身退到旁边，拿起毛巾。"),
  );
  if (
    explicitModel.player?.position !== "起身退到旁边" ||
    explicitModel.player?.changes[0]?.fact !== "拿起毛巾"
  ) {
    fail("明确写成主角的动作没有被收下");
  }
  const paraphrasedModel = parseDirectorOutput(
    {
      player: {
        position: positionEvidence(
          "坐在卧推凳边缘",
          "我躺在卧推凳上，把12公斤的哑铃举了几组，然后坐起来",
        ),
        changes: [],
      },
    },
    directorFor("我躺在卧推凳上，把12公斤的哑铃举了几组，然后坐起来。"),
  );
  if (paraphrasedModel.player?.position !== "") {
    fail("fact 不是 source 原字时没有被拒绝");
  }
  const ambiguousSource = parseDirectorOutput(
    {
      player: {
        position: positionEvidence(
          "站在旁边",
          "我起身退到旁边，顺手拿起毛巾",
        ),
        changes: [],
      },
    },
    directorFor("我起身退到旁边，顺手拿起毛巾。"),
  );
  if (ambiguousSource.player?.position !== "") {
    fail("多动作 source 里改写的姿态没有被拒绝");
  }
  const observedWhole = parseDirectorOutput(
    {
      player: {
        position: evidence("坐下", "我看着她坐下", {
          actor: "other",
          kind: "pose",
        }),
        changes: [],
      },
    },
    directorFor("我看着她坐下。"),
  );
  if (observedWhole.player?.position !== "") {
    fail("actor 不是 player 的整句证据被写成了玩家位置");
  }
  const omittedSubject = parseDirectorOutput(
    {
      player: {
        position: positionEvidence("起身退到旁边", "起身退到旁边"),
        changes: [],
      },
    },
    directorFor("起身退到旁边。"),
  );
  if (omittedSubject.player?.position !== "起身退到旁边") {
    fail("上下文明确是主角的省略主语动作没有被收下");
  }
  const partialOmitted = parseDirectorOutput(
    {
      player: {
        position: positionEvidence("退到旁边", "退到旁边"),
        changes: [],
      },
    },
    directorFor("我站起身，退到旁边。"),
  );
  if (partialOmitted.player?.position !== "") {
    fail("省略主语时只截后半句的 source 没有被拒绝");
  }
  const wholeOmitted = parseDirectorOutput(
    {
      player: {
        position: positionEvidence("退到旁边", "我站起身，退到旁边"),
        changes: [],
      },
    },
    directorFor("我站起身，退到旁边。"),
  );
  if (wholeOmitted.player?.position !== "退到旁边") {
    fail("省略主语但 source 覆盖整句时没有被收下");
  }
  const directFacts = parsePlayerFacts(
    {
      position: positionEvidence("起身退到旁边", "起身退到旁边"),
      changes: [],
    },
    "起身退到旁边。",
  );
  if (directFacts.position !== "起身退到旁边") {
    fail("parsePlayerFacts 没有收下明确的省略主语动作");
  }

  // 一条里两件东西：写入时分开收，读旧档时按「；」拆，放回一件不能丢另一件。
  const emptyStage = cloneLedgerV2(stageLedger);
  emptyStage.stage = [];
  const twoAdded = stageOf(
    "我拿起钥匙，又拿起水壶。",
    emptyStage,
    playerDirector("", [
      { kind: "carry", fact: "拿起钥匙" },
      { kind: "carry", fact: "拿起水壶" },
    ]),
  );
  if (
    !twoAdded.some(
      (entry) => entry === "玩家随身：拿起钥匙；拿起水壶",
    )
  ) {
    fail(`同一拍加两件东西没有被分开收下：${JSON.stringify(twoAdded)}`);
  }
  // 放不下时整件保留，不把一条事实从中间截成半件东西。
  const longAdded = stageOf(
    "",
    emptyStage,
    playerDirector("", [
      { kind: "carry", fact: `拿起${"甲".repeat(50)}` },
      { kind: "carry", fact: `拿起${"乙".repeat(50)}` },
    ]),
  );
  const longCarry = longAdded.filter((entry) =>
    entry.startsWith("玩家随身："),
  );
  if (
    longCarry.length !== 1 ||
    !longCarry[0]?.endsWith("甲".repeat(50)) ||
    longCarry[0].includes("乙")
  ) {
    fail(`超长道具被从中间截断了：${JSON.stringify(longAdded)}`);
  }
  const addedLedger = cloneLedgerV2(emptyStage);
  addedLedger.stage = twoAdded;
  const legacyItems = cloneLedgerV2(stageLedger);
  legacyItems.stage = ["玩家随身：拿起钥匙；拿起水壶"];

  for (const [label, base] of [
    ["新增", addedLedger],
    ["旧档", legacyItems],
  ] as const) {
    const returnedOne = stageOf(
      "我把水壶放回架上。",
      base,
      playerDirector("", [{ kind: "prop", fact: "把水壶放回架上" }]),
    );
    if (
      !returnedOne.some((entry) => entry === "玩家随身：拿起钥匙") ||
      !returnedOne.some(
        (entry) => entry === "玩家道具：把水壶放回架上",
      ) ||
      returnedOne.some((entry) => entry.includes("拿起水壶"))
    ) {
      fail(
        `${label}：放回水壶时没有保住钥匙：${JSON.stringify(returnedOne)}`,
      );
    }
    const afterReturn = cloneLedgerV2(base);
    afterReturn.stage = returnedOne;
    const relocatedItems = stageOf(
      "",
      afterReturn,
      { ...playerDirector(), place: "门外" },
      stageThoughts,
      true,
    );
    if (
      !relocatedItems.some((entry) => entry === "玩家随身：拿起钥匙") ||
      relocatedItems.some((entry) => entry.includes("水壶"))
    ) {
      fail(
        `${label}：换场时没有只带走还拿着的那一件：${JSON.stringify(relocatedItems)}`,
      );
    }
  }

  // 同名但不同规格的两件东西：泛称「哑铃」对不上唯一目标时，不猜、不改归属。
  const dumbbellAdded = stageOf(
    "我拿起12公斤的哑铃，又拿起30公斤的哑铃。",
    emptyStage,
    playerDirector("", [
      { kind: "carry", fact: "拿起12公斤的哑铃" },
      { kind: "carry", fact: "拿起30公斤的哑铃" },
    ]),
  );
  const dumbbellLedger = cloneLedgerV2(emptyStage);
  dumbbellLedger.stage = dumbbellAdded;
  const genericReturn = stageOf(
    "我把哑铃放回架上。",
    dumbbellLedger,
    playerDirector("", [{ kind: "prop", fact: "把哑铃放回架上" }]),
  );
  const genericCarry =
    genericReturn.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (
    !genericCarry.includes("12公斤") ||
    !genericCarry.includes("30公斤") ||
    genericReturn.some((entry) => entry.startsWith("玩家道具："))
  ) {
    fail(
      `泛称哑铃对不上唯一目标时仍改了归属：${JSON.stringify(genericReturn)}`,
    );
  }
  // 歧义项不进入执笔的已结算块；账本仍沿用同一份 stage。
  const genericInput = "我把哑铃放回架上。";
  const genericDirector = playerDirector("", [
    { kind: "prop", fact: "把哑铃放回架上" },
  ]);
  const genericResolution = resolveOf(
    genericInput,
    dumbbellLedger,
    genericDirector,
  );
  const genericBundle = buildWriterInput(
    { bible, ledger: dumbbellLedger, recent: [], input: genericInput },
    genericDirector,
    genericResolution,
  );
  if (genericBundle.input.player?.changes.length !== 0) {
    fail("歧义的道具变化仍被执笔当成了已结算变化");
  }
  const genericWriterContent =
    buildWriterMessages(genericBundle.input)[1]?.content;
  if (
    typeof genericWriterContent !== "string" ||
    genericWriterContent.includes("【这一拍玩家已确认的变化（已结算）】")
  ) {
    fail("没有落地的玩家变化仍出现在执笔的已结算块里");
  }
  if (genericBundle.stage.join("|") !== genericReturn.join("|")) {
    fail("执笔拿到的账本和歧义处理后的 stage 不一致");
  }

  for (const [keep, drop] of [
    ["12公斤", "30公斤"],
    ["30公斤", "12公斤"],
  ] as const) {
    const explicitReturn = stageOf(
      `我把${drop}的哑铃放回架上。`,
      dumbbellLedger,
      playerDirector("", [
        { kind: "prop", fact: `把${drop}的哑铃放回架上` },
      ]),
    );
    const explicitCarry =
      explicitReturn.find((entry) => entry.startsWith("玩家随身：")) ?? "";
    if (
      !explicitCarry.includes(keep) ||
      explicitCarry.includes(drop) ||
      !explicitReturn.some(
        (entry) =>
          entry.startsWith("玩家道具：") && entry.includes(drop),
      )
    ) {
      fail(
        `明确写${drop}时没有只移动那一件：${JSON.stringify(explicitReturn)}`,
      );
    }
    const afterExplicit = cloneLedgerV2(emptyStage);
    afterExplicit.stage = explicitReturn;
    const explicitMoved = stageOf(
      "",
      afterExplicit,
      { ...playerDirector(), place: "门外" },
      stageThoughts,
      true,
    );
    if (
      !explicitMoved.some(
        (entry) =>
          entry.startsWith("玩家随身：") && entry.includes(keep),
      ) ||
      explicitMoved.some((entry) => entry.includes(drop))
    ) {
      fail(
        `换场时没有只带走还拿着的${keep}：${JSON.stringify(explicitMoved)}`,
      );
    }
  }

  // 交接：玩家递出东西，只有指定人物在人物阶段真的接过，才算易手。
  const handoffLedger = cloneLedgerV2(stageLedger);
  handoffLedger.stage = [
    "玩家位置：站在档案室门口",
    "玩家随身：钥匙；水壶",
  ];
  const handoffInput = "我把钥匙递给她。";
  const handoffDirector = playerDirector("", [], [
    { fact: "把钥匙递给她", object: "钥匙", recipient: "n1" },
  ]);
  const noReceiptThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      action: "把手插回口袋",
      did: "把手插回口袋",
      steps: [{ action: "把手插回口袋", line: "", boundary: false }],
    },
  };
  const noReceipt = resolveOf(
    handoffInput,
    handoffLedger,
    handoffDirector,
    noReceiptThoughts,
  );
  if (
    noReceipt.handoffs.length !== 1 ||
    noReceipt.handoffs[0]?.confirmed !== false
  ) {
    fail("没有接过的递出被结算成了易手");
  }
  const noReceiptStage = buildStage(
    { bible, ledger: handoffLedger, input: handoffInput },
    handoffDirector,
    noReceipt,
  );
  const noReceiptCarry =
    noReceiptStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (!noReceiptCarry.includes("钥匙") || !noReceiptCarry.includes("水壶")) {
    fail(`没人接过时钥匙没有留在玩家身上：${JSON.stringify(noReceiptStage)}`);
  }
  if (
    noReceiptStage.some(
      (entry) => entry.includes("接过钥匙") || entry.includes("手里拿着钥匙"),
    )
  ) {
    fail(`没人接过时 stage 自己造出了交接：${JSON.stringify(noReceiptStage)}`);
  }
  const noReceiptBundle = buildWriterInput(
    { bible, ledger: handoffLedger, recent: [], input: handoffInput },
    handoffDirector,
    noReceipt,
  );
  if (noReceiptBundle.input.player?.handoffs?.[0]?.confirmed !== false) {
    fail("没人接过时执笔拿到的交接被标成了已确认");
  }
  const noReceiptWriter =
    buildWriterMessages(noReceiptBundle.input)[1]?.content;
  if (
    typeof noReceiptWriter !== "string" ||
    !noReceiptWriter.includes("【这一拍只递出、还没被接过】") ||
    noReceiptWriter.includes("已交给")
  ) {
    fail("没人接过时执笔没有被告知只是递出");
  }
  const noReceiptLedger = buildNextLedger(
    { bible, ledger: handoffLedger, recent: [], input: handoffInput },
    handoffDirector,
    {
      paragraphs: ["她把双手插回口袋，没有去接。"],
      hint: "钥匙还在他手里。",
      ending: null,
    },
    noReceipt,
    noReceiptStage,
  );
  if (JSON.stringify(noReceiptLedger.minds.n1).includes("手里拿着钥匙")) {
    fail("没人接过时下一拍记忆里却出现了钥匙");
  }
  const noReceiptCharacter = buildCharacterMessages({
    bible,
    ledger: noReceiptLedger,
    recent: [],
    input: "我收回手。",
    character: bible.characters[1]!,
    protagonist: bible.characters[0]!,
    cue: "",
    clock: [],
    place: "",
    time: "",
  })[1]?.content;
  if (
    typeof noReceiptCharacter !== "string" ||
    !noReceiptCharacter.includes("钥匙") ||
    noReceiptCharacter.includes("手里拿着钥匙") ||
    noReceiptCharacter.includes("接过钥匙")
  ) {
    fail("没人接过时下一拍人物输入仍把钥匙当成了她手里的东西");
  }

  const receiptThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      action: "接过钥匙",
      did: "接过钥匙",
      steps: [
        {
          action: "接过钥匙",
          line: "",
          boundary: false,
          receives: "钥匙",
        },
      ],
    },
  };
  const receipt = resolveOf(
    handoffInput,
    handoffLedger,
    handoffDirector,
    receiptThoughts,
  );
  if (receipt.handoffs[0]?.confirmed !== true) {
    fail("指定人物接过钥匙后，交接仍没有确认");
  }
  if (receipt.thoughts.n1?.steps?.[0]?.receives !== "钥匙") {
    fail("已结算的接过步骤没有保留 receives");
  }
  // 单步输出也能用顶层 receives 确认；没有动作时不能只靠 receives。
  const singleReceipt = resolveOf(
    handoffInput,
    handoffLedger,
    handoffDirector,
    {
      n1: {
        ...stageThoughts.n1!,
        action: "接过钥匙",
        did: "接过钥匙",
        receives: "钥匙",
        steps: [],
      },
    },
  );
  if (singleReceipt.handoffs[0]?.confirmed !== true) {
    fail("单步输出里的 receives 没有确认交接");
  }
  const receivesOnly = resolveOf(
    handoffInput,
    handoffLedger,
    handoffDirector,
    {
      n1: {
        ...stageThoughts.n1!,
        action: "",
        did: "",
        receives: "钥匙",
        steps: [],
      },
    },
  );
  if (receivesOnly.handoffs[0]?.confirmed !== false) {
    fail("只有 receives、没有动作时被当成了已接过");
  }
  const receiptStage = buildStage(
    { bible, ledger: handoffLedger, input: handoffInput },
    handoffDirector,
    receipt,
  );
  const receiptCarry =
    receiptStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (receiptCarry.includes("钥匙") || !receiptCarry.includes("水壶")) {
    fail(`接过确认后没有只移走钥匙：${JSON.stringify(receiptStage)}`);
  }
  if (!receiptStage.some((entry) => entry.includes("接过钥匙"))) {
    fail(`接过确认后 stage 没有留下持有人事实：${JSON.stringify(receiptStage)}`);
  }
  // 只移走被接过的那一件；名字相近的钥匙扣不能被一起删掉。
  const mixedLedger = cloneLedgerV2(handoffLedger);
  mixedLedger.stage = [
    "玩家位置：站在档案室门口",
    "玩家随身：钥匙；钥匙扣；水壶",
  ];
  const mixed = resolveOf(
    handoffInput,
    mixedLedger,
    handoffDirector,
    receiptThoughts,
  );
  const mixedStage = buildStage(
    { bible, ledger: mixedLedger, input: handoffInput },
    handoffDirector,
    mixed,
  );
  const mixedCarry =
    mixedStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  const mixedItems = mixedCarry
    .replace("玩家随身：", "")
    .split("；")
    .map((item) => item.trim());
  if (
    mixedItems.includes("钥匙") ||
    !mixedItems.includes("钥匙扣") ||
    !mixedItems.includes("水壶")
  ) {
    fail(`已确认交接移走的不止那一件：${JSON.stringify(mixedStage)}`);
  }
  const receiptBundle = buildWriterInput(
    { bible, ledger: handoffLedger, recent: [], input: handoffInput },
    handoffDirector,
    receipt,
  );
  if (receiptBundle.input.player?.handoffs?.[0]?.confirmed !== true) {
    fail("执笔拿到的交接不是同一份已确认结果");
  }
  const receiptWriter =
    buildWriterMessages(receiptBundle.input)[1]?.content;
  if (
    typeof receiptWriter !== "string" ||
    !receiptWriter.includes("已交给") ||
    receiptWriter.includes("【这一拍只递出、还没被接过】")
  ) {
    fail("接过确认后执笔没有拿到已确认的交接");
  }
  const receiptLedger = buildNextLedger(
    { bible, ledger: handoffLedger, recent: [], input: handoffInput },
    handoffDirector,
    {
      paragraphs: ["她接过钥匙，捏在掌心。"],
      hint: "钥匙到了她手里。",
      ending: null,
    },
    receipt,
    receiptStage,
  );
  const receiptMind = receiptLedger.minds.n1!;
  if (
    !receiptMind.state.some((entry) => entry.includes("手里拿着钥匙")) ||
    !receiptMind.whereabouts.includes("手里拿着钥匙")
  ) {
    fail("接过确认后下一拍记忆没有留下持有人事实");
  }
  const receiptCharacter = buildCharacterMessages({
    bible,
    ledger: receiptLedger,
    recent: [],
    input: "我站在门外等她。",
    character: bible.characters[1]!,
    protagonist: bible.characters[0]!,
    cue: "",
    clock: [],
    place: "",
    time: "",
  })[1]?.content;
  if (
    typeof receiptCharacter !== "string" ||
    !receiptCharacter.includes("手里拿着钥匙") ||
    receiptCharacter.includes("玩家随身：钥匙")
  ) {
    fail("接过确认后下一拍人物输入没有拿到正确的持有人状态");
  }

  // 递错人：指定接的人没接，另一个人接了也不能把钥匙移走。
  const handoffBible: WorldBible = {
    ...bible,
    characters: [
      ...bible.characters,
      {
        id: "n2",
        name: "赵六",
        gender: "male",
        personality: "站在门边，不爱说话。",
        looks: "高个，穿深色外套。",
        abilities: "手快。",
        likes: "站在一边看。",
        weaknesses: "怕被点名。",
        secrets: "他也想进档案室。",
      },
    ],
  };
  const wrongDirector: DirectorOutput = {
    ...playerDirector("", [], [
      { fact: "把钥匙递给她", object: "钥匙", recipient: "n1" },
    ]),
    present: ["p1", "n1", "n2"],
  };
  const wrongThoughts: Record<string, MindBeat> = {
    n1: { ...stageThoughts.n1!, steps: [] },
    n2: {
      mood: "",
      want: "",
      action: "接过钥匙",
      line: "",
      silent: "",
      did: "接过钥匙",
      steps: [
        {
          action: "接过钥匙",
          line: "",
          boundary: false,
          receives: "钥匙",
        },
      ],
      memory: {
        mood: "",
        view: [],
        knows: [],
        owes: [],
        state: [],
        wanted: [],
        whereabouts: "站在门边",
        lastSeen: 0,
      },
    },
  };
  const wrong = resolveBeat(
    { bible: handoffBible, ledger: handoffLedger, input: handoffInput },
    wrongDirector,
    wrongThoughts,
  );
  if (wrong.handoffs[0]?.confirmed !== false) {
    fail("递错人时另一个人接过被当成了易手");
  }
  if (!wrong.dropped.some((entry) => entry.id === "n2")) {
    fail("递错人时另一个人碰钥匙的动作没有被拦下");
  }
  const wrongStage = buildStage(
    { bible: handoffBible, ledger: handoffLedger, input: handoffInput },
    wrongDirector,
    wrong,
  );
  const wrongCarry =
    wrongStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (!wrongCarry.includes("钥匙") || !wrongCarry.includes("水壶")) {
    fail(`递错人时钥匙仍被移走了：${JSON.stringify(wrongStage)}`);
  }
  if (wrongStage.some((entry) => entry.includes("接过钥匙"))) {
    fail("递错人时 stage 仍写成了已接过");
  }
  const wrongObjectThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      action: "接过手机",
      did: "接过手机",
      steps: [
        {
          action: "接过手机",
          line: "",
          boundary: false,
          receives: "手机",
        },
      ],
    },
  };
  const wrongObject = resolveOf(
    handoffInput,
    handoffLedger,
    handoffDirector,
    wrongObjectThoughts,
  );
  if (wrongObject.handoffs[0]?.confirmed !== false) {
    fail("接过别的东西也被当成了钥匙易手");
  }

  // 递出的对象不在场：不登记交接，也不能靠她这一拍的 receives 确认。
  const absentDirector: DirectorOutput = {
    ...playerDirector("", [], [
      { fact: "把钥匙递给她", object: "钥匙", recipient: "n2" },
    ]),
    present: ["p1", "n1"],
  };
  const absent = resolveBeat(
    { bible: handoffBible, ledger: handoffLedger, input: handoffInput },
    absentDirector,
    wrongThoughts,
  );
  if (absent.handoffs.length !== 0) {
    fail("递给了不在场的人，交接仍被登记");
  }
  const absentStage = buildStage(
    { bible: handoffBible, ledger: handoffLedger, input: handoffInput },
    absentDirector,
    absent,
  );
  const absentCarry =
    absentStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (!absentCarry.includes("钥匙")) {
    fail(`递给不在场的人时钥匙被移走了：${JSON.stringify(absentStage)}`);
  }

  // 泛称交接遇到玩家带着多件同名东西：不判易手，也不给执笔矛盾的持有人。
  const handoffDumbbellLedger = cloneLedgerV2(handoffLedger);
  handoffDumbbellLedger.stage = [
    "玩家位置：站在长凳旁",
    "玩家随身：拿起12公斤的哑铃；拿起30公斤的哑铃",
  ];
  const handoffDumbbellInput = "我把哑铃递给她。";
  const handoffDumbbellDirector = playerDirector("", [], [
    { fact: "把哑铃递给她", object: "哑铃", recipient: "n1" },
  ]);
  const handoffDumbbellThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      action: "接过哑铃",
      did: "接过哑铃",
      steps: [
        {
          action: "接过哑铃",
          line: "",
          boundary: false,
          receives: "哑铃",
        },
      ],
    },
  };
  const handoffDumbbell = resolveBeat(
    { bible, ledger: handoffDumbbellLedger, input: handoffDumbbellInput },
    handoffDumbbellDirector,
    handoffDumbbellThoughts,
  );
  if (
    handoffDumbbell.handoffs[0]?.confirmed !== false ||
    handoffDumbbell.handoffs[0]?.ambiguous !== true
  ) {
    fail("泛称递出遇到多件同名东西时仍被判成了易手");
  }
  if (!handoffDumbbell.dropped.some((entry) => entry.id === "n1")) {
    fail("泛称递出有歧义时，人物碰哑铃的动作没有被拦下");
  }
  const handoffDumbbellStage = buildStage(
    { bible, ledger: handoffDumbbellLedger, input: handoffDumbbellInput },
    handoffDumbbellDirector,
    handoffDumbbell,
  );
  const handoffDumbbellCarry =
    handoffDumbbellStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (
    !handoffDumbbellCarry.includes("12公斤") ||
    !handoffDumbbellCarry.includes("30公斤") ||
    handoffDumbbellStage.some((entry) => entry.includes("接过哑铃"))
  ) {
    fail(`泛称递出有歧义时 stage 出现了矛盾的持有人：${JSON.stringify(handoffDumbbellStage)}`);
  }
  const ambiguousWriter = buildWriterMessages(
    buildWriterInput(
      {
        bible,
        ledger: handoffDumbbellLedger,
        recent: [],
        input: handoffDumbbellInput,
      },
      handoffDumbbellDirector,
      handoffDumbbell,
    ).input,
  )[1]?.content;
  if (
    typeof ambiguousWriter !== "string" ||
    !ambiguousWriter.includes("不能判定谁接过了哪一件") ||
    ambiguousWriter.includes("已交给")
  ) {
    fail("泛称递出有歧义时执笔没有拿到保守提示");
  }

  // 只有一件对得上泛称时，仍按普通交接确认。
  const singleLedger = cloneLedgerV2(handoffDumbbellLedger);
  singleLedger.stage = [
    "玩家位置：站在长凳旁",
    "玩家随身：拿起12公斤的哑铃",
  ];
  const single = resolveBeat(
    { bible, ledger: singleLedger, input: handoffDumbbellInput },
    handoffDumbbellDirector,
    handoffDumbbellThoughts,
  );
  if (single.handoffs[0]?.confirmed !== true) {
    fail("只有一件对得上泛称时交接反而没有确认");
  }
  const singleStage = buildStage(
    { bible, ledger: singleLedger, input: handoffDumbbellInput },
    handoffDumbbellDirector,
    single,
  );
  if (
    singleStage.some((entry) => entry.startsWith("玩家随身：")) ||
    !singleStage.some((entry) => entry.includes("接过哑铃"))
  ) {
    fail(`只有一件哑铃时交接没有落地：${JSON.stringify(singleStage)}`);
  }

  // 同一句话把物件说清楚时，仍然只移走被指定的那一件。
  const specificInput = "我把12公斤的哑铃递给她。";
  const specificDirector = playerDirector("", [], [
    {
      fact: "把12公斤的哑铃递给她",
      object: "12公斤的哑铃",
      recipient: "n1",
    },
  ]);
  const specificThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      action: "接过12公斤的哑铃",
      did: "接过12公斤的哑铃",
      steps: [
        {
          action: "接过12公斤的哑铃",
          line: "",
          boundary: false,
          receives: "12公斤的哑铃",
        },
      ],
    },
  };
  const specific = resolveBeat(
    { bible, ledger: handoffDumbbellLedger, input: specificInput },
    specificDirector,
    specificThoughts,
  );
  if (specific.handoffs[0]?.confirmed !== true) {
    fail("说清是哪一件的递出没有被确认");
  }
  const specificStage = buildStage(
    { bible, ledger: handoffDumbbellLedger, input: specificInput },
    specificDirector,
    specific,
  );
  const specificCarry =
    specificStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (
    specificCarry.includes("12公斤") ||
    !specificCarry.includes("30公斤") ||
    !specificStage.some((entry) => entry.includes("接过12公斤的哑铃"))
  ) {
    fail(`说清物件的交接没有只移走那一件：${JSON.stringify(specificStage)}`);
  }

  // 上一拍已经递出、这一拍还没接过：待接交接要跨到下一拍；她不能先拿它做事。
  const delayedLedger = cloneLedgerV2(handoffLedger);
  delayedLedger.stage = [
    "玩家位置：站在值班室门口",
    "玩家随身：值班室钥匙；水壶",
  ];
  const delayedOfferInput = "我把值班室钥匙递给她。";
  const delayedOfferDirector = playerDirector("", [], [
    {
      fact: "把值班室钥匙递给她",
      object: "值班室钥匙",
      recipient: "n1",
    },
  ]);
  const delayedOfferThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      action: "看着钥匙",
      did: "看着钥匙",
      steps: [{ action: "看着钥匙", line: "", boundary: false }],
    },
  };
  const delayedOffer = resolveOf(
    delayedOfferInput,
    delayedLedger,
    delayedOfferDirector,
    delayedOfferThoughts,
  );
  if (delayedOffer.handoffs[0]?.confirmed !== false) {
    fail("递出后还没接过就被判成了易手");
  }
  const delayedOfferStage = buildStage(
    { bible, ledger: delayedLedger, input: delayedOfferInput },
    delayedOfferDirector,
    delayedOffer,
  );
  const delayedOfferCarry =
    delayedOfferStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (!delayedOfferCarry.includes("值班室钥匙")) {
    fail(`还没接过时钥匙没有留在玩家身上：${JSON.stringify(delayedOfferStage)}`);
  }
  const delayedNext = buildNextLedger(
    { bible, ledger: delayedLedger, recent: [], input: delayedOfferInput },
    delayedOfferDirector,
    {
      paragraphs: ["周雾看着那把钥匙，没有伸手。"],
      hint: "钥匙还在他手里。",
      ending: null,
    },
    delayedOffer,
    delayedOfferStage,
  );
  if (delayedNext.pendingHandoffs?.[0]?.object !== "值班室钥匙") {
    fail("未确认的递出没有留到下一拍");
  }
  const delayedReloaded = parseLedgerV2(
    JSON.parse(JSON.stringify(delayedNext)),
    bible,
  );
  if (delayedReloaded.pendingHandoffs?.[0]?.recipient !== "n1") {
    fail("待接交接没有通过账本序列化读回");
  }
  const oldRaw = JSON.parse(JSON.stringify(emptyLedgerV2())) as Record<
    string,
    unknown
  >;
  delete oldRaw.pendingHandoffs;
  const oldLoaded = parseLedgerV2(oldRaw, bible);
  if (!Array.isArray(oldLoaded.pendingHandoffs) || oldLoaded.pendingHandoffs.length !== 0) {
    fail("旧 v2 存档缺少 pendingHandoffs 时没有按空处理");
  }

  // 下一拍她直接用那把钥匙开门：没有接过，依赖它的步骤不能结算。
  const observeInput = "我站在门边，看着她。";
  const observeDirector = playerDirector();
  const useThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      action: "转手把钥匙插进锁孔，肩膀顺势顶开门",
      did: "转手把钥匙插进锁孔，肩膀顺势顶开门",
      steps: [
        {
          action: "转手把钥匙插进锁孔，肩膀顺势顶开门",
          line: "登记本我拿了就还回来。",
          boundary: false,
        },
      ],
      memory: {
        ...stageThoughts.n1!.memory,
        whereabouts: "在值班室门口，钥匙攥在手里，正插锁",
      },
    },
  };
  const use = resolveOf(observeInput, delayedNext, observeDirector, useThoughts);
  if (use.dropped[0]?.reason !== "player-conflict") {
    fail("没有接过就用钥匙开门的步骤没有被结算掉");
  }
  if (use.thoughts.n1?.steps?.length !== 0) {
    fail("没有接过就用钥匙开门的步骤仍留给了执笔");
  }
  if (use.handoffs[0]?.confirmed !== false) {
    fail("没有接过的钥匙被开门动作当成了已易手");
  }
  const useStage = buildStage(
    { bible, ledger: delayedNext, input: observeInput },
    observeDirector,
    use,
  );
  const useCarry =
    useStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (
    !useCarry.includes("值班室钥匙") ||
    useStage.some((entry) => entry.includes("插进锁孔"))
  ) {
    fail(`没有接过时开门动作仍进了 stage：${JSON.stringify(useStage)}`);
  }
  const useBundle = buildWriterInput(
    { bible, ledger: delayedNext, recent: [], input: observeInput },
    observeDirector,
    use,
  );
  const useWriter = buildWriterMessages(useBundle.input)[1]?.content;
  if (
    typeof useWriter !== "string" ||
    !useWriter.includes("还没接过") ||
    useWriter.includes("已交给")
  ) {
    fail("待接交接下一拍执笔没有拿到保守提示");
  }
  const useNext = buildNextLedger(
    { bible, ledger: delayedNext, recent: [], input: observeInput },
    observeDirector,
    {
      paragraphs: ["她没有去碰那把钥匙。"],
      hint: "钥匙还在他手里。",
      ending: null,
    },
    use,
    useStage,
  );
  if (useNext.pendingHandoffs?.length !== 1) {
    fail("一次失败的用钥匙动作把待接交接丢掉了");
  }
  const useCharacter = buildCharacterMessages({
    bible,
    ledger: useNext,
    recent: [],
    input: "我看着她。",
    character: bible.characters[1]!,
    protagonist: bible.characters[0]!,
    cue: "",
    clock: [],
    place: "",
    time: "",
  })[1]?.content;
  if (
    typeof useCharacter !== "string" ||
    !useCharacter.includes("玩家已经递到你面前") ||
    useCharacter.includes("手里拿着钥匙")
  ) {
    fail("下一拍人物输入没有拿到待接交接的保守状态");
  }

  // 同一拍先接过再使用：接收先结算，后面的动作才允许。
  const receiptUseThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      steps: [
        {
          action: "接过钥匙",
          line: "",
          boundary: false,
          receives: "钥匙",
        },
        {
          action: "把钥匙插进锁孔，肩膀顺势顶开门",
          line: "登记本我拿了就还回来。",
          boundary: false,
        },
      ],
      memory: {
        ...stageThoughts.n1!.memory,
        whereabouts: "在值班室门口，钥匙攥在手里，正插锁",
      },
    },
  };
  const receiptUse = resolveOf(
    observeInput,
    delayedNext,
    observeDirector,
    receiptUseThoughts,
  );
  if (receiptUse.handoffs[0]?.confirmed !== true) {
    fail("先接过再使用没有确认交接");
  }
  if (receiptUse.thoughts.n1?.steps?.length !== 2) {
    fail("先接过再使用没有保留两步已结算动作");
  }
  const receiptUseStage = buildStage(
    { bible, ledger: delayedNext, input: observeInput },
    observeDirector,
    receiptUse,
  );
  const receiptUseCarry =
    receiptUseStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (
    receiptUseCarry.includes("值班室钥匙") ||
    !receiptUseCarry.includes("水壶") ||
    !receiptUseStage.some((entry) => entry.includes("接过钥匙")) ||
    !receiptUseStage.some((entry) => entry.includes("插进锁孔"))
  ) {
    fail(`先接过再使用的 stage 不对：${JSON.stringify(receiptUseStage)}`);
  }
  const receiptUseNext = buildNextLedger(
    { bible, ledger: delayedNext, recent: [], input: observeInput },
    observeDirector,
    {
      paragraphs: ["她接过钥匙，转手插进锁孔，门开了。"],
      hint: "钥匙到了她手里。",
      ending: null,
    },
    receiptUse,
    receiptUseStage,
  );
  if ((receiptUseNext.pendingHandoffs ?? []).length !== 0) {
    fail("接过确认后待接交接没有清掉");
  }
  if (
    !receiptUseNext.minds.n1?.state.some((entry) =>
      entry.includes("手里拿着值班室钥匙"),
    ) ||
    !receiptUseNext.minds.n1?.whereabouts.includes("手里拿着值班室钥匙")
  ) {
    fail("先接过再使用后下一拍记忆没有留下持有人事实");
  }
  const receiptUseCharacter = buildCharacterMessages({
    bible,
    ledger: receiptUseNext,
    recent: [],
    input: "我站在门外等她。",
    character: bible.characters[1]!,
    protagonist: bible.characters[0]!,
    cue: "",
    clock: [],
    place: "",
    time: "",
  })[1]?.content;
  if (
    typeof receiptUseCharacter !== "string" ||
    !receiptUseCharacter.includes("手里拿着值班室钥匙") ||
    receiptUseCharacter.includes("玩家已经递到你面前")
  ) {
    fail("先接过再使用后下一拍人物输入没有拿到持有人状态");
  }
  const receiptUseBundle = buildWriterInput(
    { bible, ledger: delayedNext, recent: [], input: observeInput },
    observeDirector,
    receiptUse,
  );
  if (receiptUseBundle.input.player?.handoffs?.[0]?.confirmed !== true) {
    fail("先接过再使用时执笔拿到的交接不是已确认");
  }
  const receiptUseWriter =
    buildWriterMessages(receiptUseBundle.input)[1]?.content;
  if (
    typeof receiptUseWriter !== "string" ||
    !receiptUseWriter.includes("已交给") ||
    receiptUseWriter.includes("【这一拍只递出、还没被接过】")
  ) {
    fail("先接过再使用时执笔没有拿到已确认交接");
  }

  // 同一拍写下接过并立刻使用，也先按接收结算。
  const simultaneous = resolveOf(
    observeInput,
    delayedNext,
    observeDirector,
    {
      n1: {
        ...stageThoughts.n1!,
        steps: [
          {
            action: "接过钥匙，转手把钥匙插进锁孔",
            line: "",
            boundary: false,
            receives: "钥匙",
          },
        ],
      },
    },
  );
  if (
    simultaneous.handoffs[0]?.confirmed !== true ||
    simultaneous.thoughts.n1?.steps?.length !== 1
  ) {
    fail("同一步接过并使用没有被当作先接收后使用");
  }

  // 只看、拒绝仍然可以发生；收回钥匙则把待接交接清掉。
  const refuseThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      action: "看着钥匙，没有伸手",
      did: "看着钥匙，没有伸手",
      steps: [
        { action: "看着钥匙，没有伸手", line: "", boundary: false },
      ],
    },
  };
  const refuse = resolveOf(
    "我看着她。",
    delayedNext,
    observeDirector,
    refuseThoughts,
  );
  if (
    refuse.dropped.length !== 0 ||
    refuse.handoffs[0]?.confirmed !== false
  ) {
    fail("只是看着钥匙、没有接过时被当成了用钥匙");
  }
  const lookSmile = resolveOf(
    "我看着她。",
    delayedNext,
    observeDirector,
    {
      n1: {
        ...stageThoughts.n1!,
        action: "看着钥匙笑了笑",
        did: "看着钥匙笑了笑",
        steps: [
          { action: "看着钥匙笑了笑", line: "", boundary: false },
        ],
      },
    },
  );
  if (lookSmile.dropped.length !== 0) {
    fail("看着钥匙回应时被当成了用钥匙");
  }

  // 接错人不能确认；交接仍留给原指定的人。
  const wrongNext = cloneLedgerV2(delayedNext);
  wrongNext.present = ["p1", "n1", "n2"];
  const wrongDelayed = resolveBeat(
    { bible: handoffBible, ledger: wrongNext, input: "我看着她。" },
    { ...playerDirector(), present: ["p1", "n1", "n2"] },
    wrongThoughts,
  );
  if (wrongDelayed.handoffs.some((entry) => entry.confirmed)) {
    fail("递错人时另一个人接过被当成了易手");
  }
  if (!wrongDelayed.dropped.some((entry) => entry.id === "n2")) {
    fail("递错人时另一个人碰钥匙的动作没有被拦下");
  }
  if (wrongDelayed.pending.length !== 1) {
    fail("递错人时给原指定人的待接交接被丢掉了");
  }

  // 换场后待接交接不跟着走。
  const relocateDelayed = resolveOf(
    "我走出档案室。",
    delayedNext,
    { ...observeDirector, place: "门外" },
    stageThoughts,
    true,
  );
  if (relocateDelayed.pending.length !== 0) {
    fail("换场后仍带着上一场的待接交接");
  }

  // 开场账本没有随身事实时，一次有原文支撑的递出本身要能保住待接交接：
  // 两拍都走真实导演/人物解析，再对照人物提示、结算、执笔和存档。
  const emptyStageLedger = cloneLedgerV2(stageLedger);
  emptyStageLedger.stage = [];
  emptyStageLedger.pendingHandoffs = [];
  const emptyOfferInput = "我把值班室钥匙递给她。";
  const emptyOfferRaw = {
    present: ["p1", "n1"],
    place: "",
    time: "",
    cue: [],
    clock: [],
    offstage: [],
    player: {
      position: {
        fact: "",
        source: "",
        actor: "player",
        happened: true,
        kind: "other",
      },
      changes: [],
      handoffs: [
        {
          fact: "把值班室钥匙递给她",
          source: emptyOfferInput,
          actor: "player",
          happened: true,
          object: "值班室钥匙",
          recipient: "n1",
        },
      ],
      withdrawals: [],
    },
  };
  const emptyOfferDirector = parseDirectorOutput(emptyOfferRaw, {
    bible,
    ledger: emptyStageLedger,
    recent: [],
    input: emptyOfferInput,
    advance: false,
  });
  const emptyDecline = parseCharacterOutput(
    {
      mood: "有点意外",
      want: "等他递稳",
      action: "",
      line: "",
      silent: "",
      did: "",
      steps: [{ action: "看着钥匙，没有伸手", line: "", boundary: false }],
      memory: goodMemory,
    },
    bible.characters[1]!,
  );
  const emptyOffer = resolveBeat(
    { bible, ledger: emptyStageLedger, input: emptyOfferInput },
    emptyOfferDirector,
    { n1: emptyDecline },
  );
  if (
    emptyOffer.handoffs[0]?.confirmed !== false ||
    emptyOffer.pending.length !== 1
  ) {
    fail("开场没有随身事实时，有原文支撑的递出没有留下待接交接");
  }
  if (
    !emptyOffer.player.changes.some(
      (change) =>
        change.kind === "carry" && change.fact === "值班室钥匙",
    )
  ) {
    fail("递出本身没有为开场补上最小的玩家持有事实");
  }
  const emptyOfferStage = buildStage(
    { bible, ledger: emptyStageLedger, input: emptyOfferInput },
    emptyOfferDirector,
    emptyOffer,
  );
  if (
    !emptyOfferStage.some(
      (entry) =>
        entry.startsWith("玩家随身：") && entry.includes("值班室钥匙"),
    ) ||
    emptyOfferStage.some((entry) => entry.includes("接过值班室钥匙"))
  ) {
    fail(`开场递出后的 stage 归属不对：${JSON.stringify(emptyOfferStage)}`);
  }
  const emptyOfferNext = buildNextLedger(
    { bible, ledger: emptyStageLedger, recent: [], input: emptyOfferInput },
    emptyOfferDirector,
    {
      paragraphs: ["周雾看着钥匙，没有伸手。"],
      hint: "钥匙还在他手里。",
      ending: null,
    },
    emptyOffer,
    emptyOfferStage,
  );
  const emptyOfferReloaded = parseLedgerV2(
    JSON.parse(JSON.stringify(emptyOfferNext)),
    bible,
  );
  const emptyOfferOffers = pendingOffersFor(
    { ledger: emptyOfferReloaded },
    { ...observeDirector, player: undefined },
  );
  if (
    emptyOfferOffers.length !== 1 ||
    (emptyOfferReloaded.pendingHandoffs ?? [])[0]?.object !== "值班室钥匙" ||
    !emptyOfferReloaded.stage.some(
      (entry) =>
        entry.startsWith("玩家随身：") && entry.includes("值班室钥匙"),
    )
  ) {
    fail("开场递出的待接交接没有通过存档读回");
  }
  const emptyOfferCharacter = buildCharacterMessages({
    bible,
    ledger: emptyOfferReloaded,
    recent: [],
    input: "我站在原地看着她。",
    character: bible.characters[1]!,
    protagonist: bible.characters[0]!,
    cue: "",
    clock: [],
    place: "",
    time: "",
    pendingOffers: emptyOfferOffers,
  })[1]?.content;
  if (
    typeof emptyOfferCharacter !== "string" ||
    !emptyOfferCharacter.includes("玩家已经递到你面前") ||
    !emptyOfferCharacter.includes("值班室钥匙")
  ) {
    fail("开场递出后下一拍人物输入没有拿到待接交接");
  }
  const emptyOfferBundle = buildWriterInput(
    { bible, ledger: emptyStageLedger, recent: [], input: emptyOfferInput },
    emptyOfferDirector,
    emptyOffer,
  );
  const emptyOfferWriter =
    buildWriterMessages(emptyOfferBundle.input)[1]?.content;
  if (
    typeof emptyOfferWriter !== "string" ||
    !emptyOfferWriter.includes("【这一拍只递出、还没被接过】") ||
    !emptyOfferWriter.includes("玩家随身：值班室钥匙") ||
    emptyOfferWriter.includes("已交给")
  ) {
    fail("开场递出当拍执笔没有拿到同一份归属");
  }

  // 下一拍明确接过：正常解析 receives，确认易手并清掉待接。
  const emptyObserveInput = "我站在原地看着她。";
  const emptyObserveDirector = parseDirectorOutput(
    {
      present: ["p1", "n1"],
      place: "",
      time: "",
      cue: [],
      clock: [],
      offstage: [],
      player: {
        position: {
          fact: "",
          source: "",
          actor: "player",
          happened: true,
          kind: "other",
        },
        changes: [],
        handoffs: [],
        withdrawals: [],
      },
    },
    {
      bible,
      ledger: emptyOfferReloaded,
      recent: [],
      input: emptyObserveInput,
      advance: false,
    },
  );
  const emptyAccept = parseCharacterOutput(
    {
      mood: "松了口气",
      want: "拿稳钥匙",
      action: "",
      line: "",
      silent: "",
      did: "",
      steps: [
        {
          action: "接过值班室钥匙",
          line: "",
          boundary: false,
          receives: "值班室钥匙",
        },
      ],
      memory: goodMemory,
    },
    bible.characters[1]!,
  );
  const emptyAccepted = resolveBeat(
    { bible, ledger: emptyOfferReloaded, input: emptyObserveInput },
    emptyObserveDirector,
    { n1: emptyAccept },
  );
  if (
    emptyAccepted.handoffs[0]?.confirmed !== true ||
    emptyAccepted.pending.length !== 0 ||
    emptyAccepted.thoughts.n1?.steps?.length !== 1
  ) {
    fail("开场递出后的下一拍明确接过没有按接收结算");
  }
  const emptyAcceptedStage = buildStage(
    { bible, ledger: emptyOfferReloaded, input: emptyObserveInput },
    emptyObserveDirector,
    emptyAccepted,
  );
  if (
    emptyAcceptedStage.some(
      (entry) =>
        entry.startsWith("玩家随身：") && entry.includes("值班室钥匙"),
    ) ||
    !emptyAcceptedStage.some((entry) => entry.includes("接过值班室钥匙"))
  ) {
    fail(`开场递出后接过，stage 没有正确易手：${JSON.stringify(emptyAcceptedStage)}`);
  }
  const emptyAcceptedNext = buildNextLedger(
    { bible, ledger: emptyOfferReloaded, recent: [], input: emptyObserveInput },
    emptyObserveDirector,
    {
      paragraphs: ["她接过钥匙，握在手里。"],
      hint: "钥匙到了她手里。",
      ending: null,
    },
    emptyAccepted,
    emptyAcceptedStage,
  );
  const emptyAcceptedReloaded = parseLedgerV2(
    JSON.parse(JSON.stringify(emptyAcceptedNext)),
    bible,
  );
  if (
    (emptyAcceptedReloaded.pendingHandoffs ?? []).length !== 0 ||
    !emptyAcceptedReloaded.stage.some((entry) =>
      entry.includes("接过值班室钥匙"),
    )
  ) {
    fail("开场递出后接过，存档里没有清掉待接或留下持有人");
  }
  const emptyAcceptedCharacter = buildCharacterMessages({
    bible,
    ledger: emptyAcceptedReloaded,
    recent: [],
    input: "我站在门外等她。",
    character: bible.characters[1]!,
    protagonist: bible.characters[0]!,
    cue: "",
    clock: [],
    place: "",
    time: "",
    pendingOffers: pendingOffersFor(
      { ledger: emptyAcceptedReloaded },
      emptyObserveDirector,
    ),
  })[1]?.content;
  if (
    typeof emptyAcceptedCharacter !== "string" ||
    !emptyAcceptedCharacter.includes("手里拿着值班室钥匙") ||
    emptyAcceptedCharacter.includes("玩家已经递到你面前")
  ) {
    fail("开场递出后接过，下一拍人物输入没有切到持有人状态");
  }
  const emptyAcceptedBundle = buildWriterInput(
    { bible, ledger: emptyOfferReloaded, recent: [], input: emptyObserveInput },
    emptyObserveDirector,
    emptyAccepted,
  );
  const emptyAcceptedWriter =
    buildWriterMessages(emptyAcceptedBundle.input)[1]?.content;
  if (
    typeof emptyAcceptedWriter !== "string" ||
    !emptyAcceptedWriter.includes("已交给") ||
    emptyAcceptedWriter.includes("【这一拍只递出、还没被接过】")
  ) {
    fail("开场递出后接过，执笔没有拿到已确认交接");
  }

  // 下一拍没有 receives、只有 typed uses：动作不能让钥匙越过待接交接。
  const emptyUse = parseCharacterOutput(
    {
      mood: "不想再等",
      want: "把门打开",
      action: "",
      line: "",
      silent: "",
      did: "",
      steps: [
        {
          action: "捏着钥匙侧身靠到门锁前，把钥匙齿对准锁孔推进去",
          line: "",
          boundary: false,
          uses: "值班室钥匙",
        },
      ],
      memory: goodMemory,
    },
    bible.characters[1]!,
  );
  const emptyUseResolved = resolveBeat(
    { bible, ledger: emptyOfferReloaded, input: emptyObserveInput },
    emptyObserveDirector,
    { n1: emptyUse },
  );
  if (
    emptyUseResolved.dropped[0]?.reason !== "player-conflict" ||
    emptyUseResolved.thoughts.n1?.steps?.length !== 0 ||
    emptyUseResolved.pending.length !== 1
  ) {
    fail("开场递出的待接钥匙被没有 receives 的 uses 动作绕过了");
  }
  const emptyUseStage = buildStage(
    { bible, ledger: emptyOfferReloaded, input: emptyObserveInput },
    emptyObserveDirector,
    emptyUseResolved,
  );
  if (
    !emptyUseStage.some(
      (entry) =>
        entry.startsWith("玩家随身：") && entry.includes("值班室钥匙"),
    ) ||
    emptyUseStage.some((entry) => entry.includes("锁孔"))
  ) {
    fail(`开场递出后未接过的使用仍进了 stage：${JSON.stringify(emptyUseStage)}`);
  }
  const emptyUseNext = buildNextLedger(
    { bible, ledger: emptyOfferReloaded, recent: [], input: emptyObserveInput },
    emptyObserveDirector,
    {
      paragraphs: ["她没有去碰那把钥匙。"],
      hint: "钥匙还在他手里。",
      ending: null,
    },
    emptyUseResolved,
    emptyUseStage,
  );
  const emptyUseReloaded = parseLedgerV2(
    JSON.parse(JSON.stringify(emptyUseNext)),
    bible,
  );
  if (
    (emptyUseReloaded.pendingHandoffs ?? [])[0]?.object !== "值班室钥匙" ||
    !emptyUseReloaded.stage.some(
      (entry) =>
        entry.startsWith("玩家随身：") && entry.includes("值班室钥匙"),
    )
  ) {
    fail("一次失败的 uses 动作把开场递出的待接交接丢掉了");
  }

  // 已经落盘、但 stage 还没补随身事实的旧待接也要按同一份证据工作。
  const unseededLedger = cloneLedgerV2(emptyOfferReloaded);
  unseededLedger.stage = [];
  const unseededLoaded = parseLedgerV2(
    JSON.parse(JSON.stringify(unseededLedger)),
    bible,
  );
  const unseededOffers = pendingOffersFor(
    { ledger: unseededLoaded },
    emptyObserveDirector,
  );
  const unseededUse = resolveBeat(
    { bible, ledger: unseededLoaded, input: emptyObserveInput },
    emptyObserveDirector,
    { n1: emptyUse },
  );
  const unseededStage = buildStage(
    { bible, ledger: unseededLoaded, input: emptyObserveInput },
    emptyObserveDirector,
    unseededUse,
  );
  if (
    unseededOffers.length !== 1 ||
    unseededUse.dropped[0]?.reason !== "player-conflict" ||
    unseededUse.pending.length !== 1 ||
    !unseededStage.some(
      (entry) =>
        entry.startsWith("玩家随身：") && entry.includes("值班室钥匙"),
    )
  ) {
    fail("旧存档里没有随身事实的待接交接没有按递出证据继续生效");
  }

  // 已知持有人/已放下/多件对不上时，旧的待接不能反向把东西写回玩家。
  const staleHolderLedger = cloneLedgerV2(emptyOfferReloaded);
  staleHolderLedger.stage = ["周雾：接过值班室钥匙"];
  if (
    pendingOffersFor(
      { ledger: staleHolderLedger },
      { ...observeDirector, player: undefined },
    ).length !== 0
  ) {
    fail("已知持有人冲突时仍把待接交接给了人物");
  }
  const staleHolderResolution = resolveBeat(
    { bible, ledger: staleHolderLedger, input: emptyObserveInput },
    emptyObserveDirector,
    { n1: emptyDecline },
  );
  if (
    staleHolderResolution.pending.length !== 0 ||
    buildStage(
      { bible, ledger: staleHolderLedger, input: emptyObserveInput },
      emptyObserveDirector,
      staleHolderResolution,
    ).some(
      (entry) =>
        entry.startsWith("玩家随身：") && entry.includes("值班室钥匙"),
    )
  ) {
    fail("已知持有人冲突时待接交接仍被写回了玩家");
  }
  const staleOfferDirector = parseDirectorOutput(emptyOfferRaw, {
    bible,
    ledger: staleHolderLedger,
    recent: [],
    input: emptyOfferInput,
    advance: false,
  });
  const staleOffer = resolveBeat(
    { bible, ledger: staleHolderLedger, input: emptyOfferInput },
    staleOfferDirector,
    { n1: emptyDecline },
  );
  if (staleOffer.handoffs.length !== 0 || staleOffer.pending.length !== 0) {
    fail("已知持有人冲突时新的递出仍被收下了");
  }
  const emptyPlacedLedger = cloneLedgerV2(emptyOfferReloaded);
  emptyPlacedLedger.stage = ["玩家道具：值班室钥匙"];
  if (
    pendingOffersFor(
      { ledger: emptyPlacedLedger },
      { ...observeDirector, player: undefined },
    ).length !== 0
  ) {
    fail("已经放下的东西又被待接交接写回了玩家");
  }
  const emptyAmbiguousLedger = cloneLedgerV2(emptyOfferReloaded);
  emptyAmbiguousLedger.stage = ["玩家随身：值班室钥匙甲；值班室钥匙乙"];
  if (
    pendingOffersFor(
      { ledger: emptyAmbiguousLedger },
      { ...observeDirector, player: undefined },
    ).length !== 0
  ) {
    fail("有多件对得上的东西时仍替玩家挑了一件");
  }

  // 收回待接交接走真实导演解析：普通 changes 收不下「收回口袋」，
  // 必须靠同一次导演调用里的 withdrawals，不能靠测试直接塞 player。
  const withdrawInput = "我把值班室钥匙收回口袋。";
  const withdrawRaw = {
    present: ["p1", "n1"],
    place: "",
    time: "",
    cue: [],
    clock: [],
    offstage: [],
    player: {
      changes: [
        {
          kind: "carry",
          actor: "player",
          happened: true,
          source: withdrawInput,
          fact: "把值班室钥匙收回口袋",
        },
      ],
      withdrawals: [
        {
          object: "值班室钥匙",
          actor: "player",
          happened: true,
          source: withdrawInput,
          fact: "把值班室钥匙收回口袋",
        },
      ],
    },
  };
  const withdrawDirectorInput = {
    bible,
    ledger: delayedNext,
    recent: [],
    input: withdrawInput,
    advance: false,
  };
  const withdrawDirector = parseDirectorOutput(
    withdrawRaw,
    withdrawDirectorInput,
  );
  const directWithdrawFacts = parsePlayerFacts(
    withdrawRaw.player,
    withdrawInput,
  );
  if (
    directWithdrawFacts.changes.length !== 0 ||
    directWithdrawFacts.withdrawals?.[0]?.object !== "值班室钥匙"
  ) {
    fail("parsePlayerFacts 没有把收回动作收进 withdrawals");
  }
  if ((withdrawDirector.player?.changes ?? []).length !== 0) {
    fail("没有动词结构的收回动作仍被普通 changes 收下了");
  }
  if (
    withdrawDirector.player?.withdrawals?.[0]?.object !== "值班室钥匙"
  ) {
    fail("真实导演解析没有收下待接交接的 withdrawals");
  }
  const withdrawOffers = pendingOffersFor(
    { ledger: delayedNext },
    withdrawDirector,
  );
  if (withdrawOffers.length !== 0) {
    fail("收回后人物阶段还能看到已经收回的待接交接");
  }
  const withdrawCharacter = buildCharacterMessages({
    bible,
    ledger: delayedNext,
    recent: [],
    input: withdrawInput,
    character: bible.characters[1]!,
    protagonist: bible.characters[0]!,
    cue: "",
    clock: [],
    place: "",
    time: "",
    pendingOffers: withdrawOffers,
  })[1]?.content;
  if (
    typeof withdrawCharacter !== "string" ||
    withdrawCharacter.includes("玩家已经递到你面前")
  ) {
    fail("收回当拍人物输入仍挂着已经收回的待接交接");
  }
  const withdrawParsed = resolveBeat(
    withdrawDirectorInput,
    withdrawDirector,
    stageThoughts,
  );
  if (withdrawParsed.pending.length !== 0) {
    fail("收回钥匙后待接交接没有在结算里清掉");
  }
  const withdrawStage = buildStage(
    { bible, ledger: delayedNext, input: withdrawInput },
    withdrawDirector,
    withdrawParsed,
  );
  const withdrawCarry =
    withdrawStage.find((entry) => entry.startsWith("玩家随身：")) ?? "";
  if (
    !withdrawCarry.includes("值班室钥匙") ||
    withdrawStage.some(
      (entry) =>
        entry.startsWith("周雾：") &&
        (entry.includes("接过值班室钥匙") || entry.includes("手里拿着值班室钥匙")),
    )
  ) {
    fail(`收回待接交接后归属不对：${JSON.stringify(withdrawStage)}`);
  }
  const withdrawParsedNext = buildNextLedger(
    withdrawDirectorInput,
    withdrawDirector,
    {
      paragraphs: ["他把钥匙收回口袋。"],
      hint: "",
      ending: null,
    },
    withdrawParsed,
    withdrawStage,
  );
  const withdrawReloaded = parseLedgerV2(
    JSON.parse(JSON.stringify(withdrawParsedNext)),
    bible,
  );
  if (
    (withdrawReloaded.pendingHandoffs ?? []).length !== 0 ||
    withdrawReloaded.stage.join("|") !== withdrawStage.join("|") ||
    !withdrawReloaded.stage.some(
      (entry) => entry.startsWith("玩家随身：") && entry.includes("值班室钥匙"),
    )
  ) {
    fail(`收回待接交接后提示、账本和存档不一致：${JSON.stringify(withdrawReloaded)}`);
  }
  const afterWithdrawOffers = pendingOffersFor(
    { ledger: withdrawReloaded },
    observeDirector,
  );
  const afterWithdrawCharacter = buildCharacterMessages({
    bible,
    ledger: withdrawReloaded,
    recent: [],
    input: "我看着她。",
    character: bible.characters[1]!,
    protagonist: bible.characters[0]!,
    cue: "",
    clock: [],
    place: "",
    time: "",
    pendingOffers: afterWithdrawOffers,
  })[1]?.content;
  if (
    afterWithdrawOffers.length !== 0 ||
    typeof afterWithdrawCharacter !== "string" ||
    afterWithdrawCharacter.includes("玩家已经递到你面前")
  ) {
    fail("收回后的下一拍人物输入仍挂着旧的待接交接");
  }

  // 换场当拍人物也同样不该再看到上一场的待接交接。
  const relocateOffers = pendingOffersFor(
    { ledger: delayedNext, advance: true },
    { ...observeDirector, place: "门外" },
  );
  if (relocateOffers.length !== 0) {
    fail("换场当拍人物仍能看到上一场的待接交接");
  }

  // 对方已经接过的东西，撤回动作不能把钥匙悄悄写回玩家手里。
  const takenLedger = cloneLedgerV2(delayedNext);
  takenLedger.pendingHandoffs = [];
  takenLedger.stage = [
    "玩家位置：站在值班室门口",
    "周雾：接过值班室钥匙",
  ];
  const takenDirector = parseDirectorOutput(withdrawRaw, {
    ...withdrawDirectorInput,
    ledger: takenLedger,
  });
  if ((takenDirector.player?.withdrawals ?? []).length !== 1) {
    fail("对方已接过时没有读回撤回证据");
  }
  const taken = resolveBeat(
    { ...withdrawDirectorInput, ledger: takenLedger },
    takenDirector,
    stageThoughts,
  );
  const takenStage = buildStage(
    { bible, ledger: takenLedger, input: withdrawInput },
    takenDirector,
    taken,
  );
  const takenNext = buildNextLedger(
    { ...withdrawDirectorInput, ledger: takenLedger },
    takenDirector,
    { paragraphs: ["钥匙仍在周雾手里。"], hint: "", ending: null },
    taken,
    takenStage,
  );
  const takenReloaded = parseLedgerV2(
    JSON.parse(JSON.stringify(takenNext)),
    bible,
  );
  if (
    !takenStage.includes("周雾：接过值班室钥匙") ||
    takenStage.some(
      (entry) => entry.startsWith("玩家随身：") && entry.includes("钥匙"),
    ) ||
    !takenReloaded.stage.includes("周雾：接过值班室钥匙") ||
    takenReloaded.stage.some(
      (entry) => entry.startsWith("玩家随身：") && entry.includes("钥匙"),
    )
  ) {
    fail(`撤回已接过的东西时被写回了玩家：${JSON.stringify(takenStage)}`);
  }

  // 依赖判断按小句走：别的动作里的动词不能连坐，第二处钥匙也不能漏。
  const independent = resolveOf(
    observeInput,
    delayedNext,
    observeDirector,
    {
      n1: {
        ...stageThoughts.n1!,
        action: "看着钥匙，随后拿起自己的登记本",
        did: "看着钥匙，随后拿起自己的登记本",
        steps: [
          {
            action: "看着钥匙，随后拿起自己的登记本",
            line: "",
            boundary: false,
          },
        ],
      },
    },
  );
  if (
    independent.dropped.length !== 0 ||
    independent.thoughts.n1?.steps?.length !== 1
  ) {
    fail("看着钥匙后拿起自己的东西被误判成依赖玩家钥匙");
  }
  const secondUse = resolveOf(
    observeInput,
    delayedNext,
    observeDirector,
    {
      n1: {
        ...stageThoughts.n1!,
        action: "她看了眼钥匙，又用钥匙开锁",
        did: "她看了眼钥匙，又用钥匙开锁",
        steps: [
          {
            action: "她看了眼钥匙，又用钥匙开锁",
            line: "",
            boundary: false,
          },
        ],
      },
    },
  );
  if (
    secondUse.dropped[0]?.reason !== "player-conflict" ||
    secondUse.thoughts.n1?.steps?.length !== 0
  ) {
    fail("同一句第二处用钥匙开锁没有被拦下");
  }
  const declaredUse = resolveOf(
    observeInput,
    delayedNext,
    observeDirector,
    {
      n1: {
        ...stageThoughts.n1!,
        action: "转手开锁，推门进去",
        did: "转手开锁，推门进去",
        steps: [
          {
            action: "转手开锁，推门进去",
            line: "",
            boundary: false,
            uses: "值班室钥匙",
          },
        ],
      },
    },
  );
  if (
    declaredUse.dropped[0]?.reason !== "player-conflict" ||
    declaredUse.thoughts.n1?.steps?.length !== 0
  ) {
    fail("显式 uses 声明依赖玩家钥匙时没有被拦下");
  }
  const declaredUseAfterReceipt = resolveOf(
    observeInput,
    delayedNext,
    observeDirector,
    {
      n1: {
        ...stageThoughts.n1!,
        steps: [
          {
            action: "接过钥匙",
            line: "",
            boundary: false,
            receives: "值班室钥匙",
          },
          {
            action: "转手开锁，推门进去",
            line: "",
            boundary: false,
            uses: "值班室钥匙",
          },
        ],
      },
    },
  );
  if (
    declaredUseAfterReceipt.handoffs[0]?.confirmed !== true ||
    declaredUseAfterReceipt.thoughts.n1?.steps?.length !== 2
  ) {
    fail("先明确接过再用 uses 的动作没有按顺序结算");
  }

  // 已确认的持有人事实要跨普通动作保留，不能被她的下一句位置/动作顶掉。
  const ownerLedger = cloneLedgerV2(handoffLedger);
  ownerLedger.stage = [
    "玩家位置：站在档案室门口",
    "玩家随身：水壶",
    "周雾：接过钥匙",
  ];
  const ownerThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      action: "退到墙边",
      did: "退到墙边",
      steps: [{ action: "退到墙边", line: "", boundary: false }],
    },
  };
  const owner = resolveOf(
    "我退开半步。",
    ownerLedger,
    stageDirector,
    ownerThoughts,
  );
  const ownerStage = buildStage(
    { bible, ledger: ownerLedger, input: "我退开半步。" },
    stageDirector,
    owner,
  );
  if (
    !ownerStage.includes("周雾：接过钥匙") ||
    !ownerStage.some((entry) => entry.includes("退到墙边"))
  ) {
    fail(`普通动作把已确认的持有人事实顶掉了：${JSON.stringify(ownerStage)}`);
  }
  const ownerNext = buildNextLedger(
    { bible, ledger: ownerLedger, recent: [], input: "我退开半步。" },
    stageDirector,
    {
      paragraphs: ["周雾退到墙边，钥匙在她手里。"],
      hint: "",
      ending: null,
    },
    owner,
    ownerStage,
  );
  const ownerCharacter = buildCharacterMessages({
    bible,
    ledger: ownerNext,
    recent: [],
    input: "我看着她。",
    character: bible.characters[1]!,
    protagonist: bible.characters[0]!,
    cue: "",
    clock: [],
    place: "",
    time: "",
  })[1]?.content;
  if (
    typeof ownerCharacter !== "string" ||
    !ownerCharacter.includes("接过钥匙")
  ) {
    fail("下一拍人物输入没有拿到已确认的持有人事实");
  }
  const releaseThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts.n1!,
      action: "把钥匙放在窗台上",
      did: "把钥匙放在窗台上",
      steps: [
        { action: "把钥匙放在窗台上", line: "", boundary: false },
      ],
    },
  };
  const release = resolveOf(
    "我把窗台让开。",
    ownerLedger,
    stageDirector,
    releaseThoughts,
  );
  const releaseStage = buildStage(
    { bible, ledger: ownerLedger, input: "我把窗台让开。" },
    stageDirector,
    release,
  );
  if (
    releaseStage.includes("周雾：接过钥匙") ||
    !releaseStage.some((entry) => entry.includes("把钥匙放在窗台上"))
  ) {
    fail(`新的放置动作没有替代旧持有人事实：${JSON.stringify(releaseStage)}`);
  }
  const movedOwnerStage = stageOf(
    "我走出档案室。",
    ownerLedger,
    { ...stageDirector, place: "门外" },
    ownerThoughts,
    true,
  );
  if (movedOwnerStage.some((entry) => entry.includes("接过钥匙"))) {
    fail(`换场后仍带着上一场的持有人事实：${JSON.stringify(movedOwnerStage)}`);
  }

  // 导演输出里，递出是 handoffs，不是玩家自己拿起/放下。
  const parsedHandoff = parsePlayerFacts(
    {
      position: { fact: "", source: "" },
      changes: [
        {
          kind: "carry",
          fact: "把钥匙递给她",
          source: "我把钥匙递给她",
          actor: "player",
          happened: true,
        },
      ],
      handoffs: [
        {
          fact: "把钥匙递给她",
          source: "我把钥匙递给她",
          object: "钥匙",
          recipient: "n1",
          actor: "player",
          happened: true,
        },
      ],
    },
    "我把钥匙递给她。",
  );
  if (
    parsedHandoff.handoffs?.length !== 1 ||
    parsedHandoff.changes.length !== 0
  ) {
    fail("导演把递出同时写进 changes 时没有被分成交接");
  }
  const badHandoff = parsePlayerFacts(
    {
      position: { fact: "", source: "" },
      changes: [],
      handoffs: [
        {
          fact: "把钥匙递给她",
          source: "我把钥匙递给她",
          object: "手机",
          recipient: "n1",
          actor: "player",
          happened: true,
        },
      ],
    },
    "我把钥匙递给她。",
  );
  if ((badHandoff.handoffs?.length ?? 0) !== 0) {
    fail("物件名对不上原文的 handoff 仍被收下了");
  }

  // 换场时执笔拿到的也必须是清过场景后的 stage，而不是旧场面的位置/道具。
  const oldSceneLedger = cloneLedgerV2(stageLedger);
  oldSceneLedger.stage = [
    "玩家位置：旧房间",
    "玩家道具：旧桌上的杯子",
    "玩家随身：钥匙",
  ];
  const moveDirector: DirectorOutput = {
    ...playerDirector(),
    place: "新房间",
  };
  const moveResolution = resolveOf(
    "",
    oldSceneLedger,
    moveDirector,
    stageThoughts,
    true,
  );
  const moveWriter = buildWriterInput(
    {
      bible,
      ledger: oldSceneLedger,
      recent: [],
      input: "",
      advance: true,
    },
    moveDirector,
    moveResolution,
  );
  if (
    moveWriter.input.ledger.stage.some(
      (entry) =>
        entry.includes("旧房间") || entry.includes("旧桌上的杯子"),
    ) ||
    !moveWriter.input.ledger.stage.some(
      (entry) => entry.includes("随身：钥匙"),
    )
  ) {
    fail("换场时执笔仍拿到了旧场面的 stage");
  }
  const moveWriterContent = buildWriterMessages(moveWriter.input)[1]?.content;
  if (typeof moveWriterContent !== "string") {
    fail("换场的执笔上下文不是字符串");
  }
  if (
    !moveWriterContent.includes("这一拍结束时的可见状态（已结算）") ||
    moveWriterContent.includes("上一拍结束时的可见状态（这一拍的起点）")
  ) {
    fail("换场后执笔的可见状态标签仍写成了上一拍起点");
  }
  if (
    moveWriter.input.ledger.stage.join("|") !== moveWriter.stage.join("|")
  ) {
    fail("换场后执笔看到的不是这一拍结算出的 stage");
  }

  // 同一场：执笔看到上一拍起点，加上这一拍已结算的玩家变化；账本用同一份结算。
  const beatInput = "我起身退到旁边，顺手拿起毛巾。";
  const beatDirector = playerDirector("起身退到旁边", [
    { kind: "carry", fact: "拿起毛巾" },
  ]);
  const beatResolution = resolveOf(beatInput, stageLedger, beatDirector);
  const beatBundle = buildWriterInput(
    { bible, ledger: stageLedger, recent: [], input: beatInput },
    beatDirector,
    beatResolution,
  );
  const beatWriter = buildWriterMessages(beatBundle.input)[1]?.content;
  if (typeof beatWriter !== "string") {
    fail("同一场的执笔上下文不是字符串");
  }
  if (!beatWriter.includes("这一拍玩家已确认的变化（已结算）")) {
    fail("执笔看不到这一拍已结算的玩家变化");
  }
  if (
    !beatWriter.includes("玩家位置：起身退到旁边") ||
    !beatWriter.includes("玩家随身：拿起毛巾")
  ) {
    fail("执笔的玩家变化块没有列出这一拍的位置或随身物");
  }
  if (!beatWriter.includes("上一拍结束时的可见状态（这一拍的起点）")) {
    fail("同一场的可见状态标签没有写成上一拍起点");
  }
  if (
    !beatBundle.input.ledger.stage.some(
      (entry) => entry === "玩家位置：我站在长凳旁",
    )
  ) {
    fail("同一场执笔拿到的不是上一拍起点");
  }
  if (
    !beatBundle.stage.some((entry) => entry === "玩家位置：起身退到旁边") ||
    !beatBundle.stage.some((entry) => entry === "玩家随身：拿起毛巾")
  ) {
    fail("账本没有落下这一拍的玩家变化");
  }
  if (
    beatBundle.input.player?.position !== "起身退到旁边" ||
    beatBundle.input.player?.changes[0]?.fact !== "拿起毛巾"
  ) {
    fail("执笔的玩家变化块和账本结算不一致");
  }

  // 换场同时有玩家变化：执笔的已结算块、stage 和账本必须一致。
  const relocatePlayerDirector: DirectorOutput = {
    ...playerDirector("走进新房间", [
      { kind: "carry", fact: "拿起外套" },
    ]),
    place: "新房间",
  };
  const relocatePlayerResolution = resolveOf(
    "",
    oldSceneLedger,
    relocatePlayerDirector,
    stageThoughts,
    true,
  );
  const relocatePlayerBundle = buildWriterInput(
    {
      bible,
      ledger: oldSceneLedger,
      recent: [],
      input: "",
      advance: true,
    },
    relocatePlayerDirector,
    relocatePlayerResolution,
  );
  const relocatePlayerContent =
    buildWriterMessages(relocatePlayerBundle.input)[1]?.content;
  if (typeof relocatePlayerContent !== "string") {
    fail("换场玩家变化的执笔上下文不是字符串");
  }
  if (
    !relocatePlayerContent.includes("玩家位置：走进新房间") ||
    !relocatePlayerContent.includes("玩家随身：拿起外套")
  ) {
    fail("换场的执笔玩家变化块没有列出这一拍的位置或随身物");
  }
  if (
    relocatePlayerBundle.input.player?.position !== "走进新房间" ||
    relocatePlayerBundle.input.player?.changes[0]?.fact !== "拿起外套"
  ) {
    fail("换场执笔的玩家变化块和账本结算不一致");
  }
  if (
    !relocatePlayerBundle.stage.some(
      (entry) =>
        entry.startsWith("玩家位置：") && entry.includes("走进新房间"),
    ) ||
    !relocatePlayerBundle.stage.some(
      (entry) =>
        entry.startsWith("玩家随身：") && entry.includes("拿起外套"),
    ) ||
    relocatePlayerBundle.stage.some((entry) => entry.includes("旧房间"))
  ) {
    fail("换场账本没有清掉旧场面并落下这一拍的玩家变化");
  }
  if (
    relocatePlayerBundle.input.ledger.stage.join("|") !==
    relocatePlayerBundle.stage.join("|")
  ) {
    fail("换场后执笔的 stage 和账本不一致");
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
    playerDirector("", [{ kind: "prop", fact: "把杠铃放回架上" }]),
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
  if (conflict.thoughts["n1"]?.memory.whereabouts !== "把杠铃放回架") {
    fail("整步被否掉时 whereabouts 没有退回上一拍的可见位置");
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

  // 边界截断或被玩家冲突拦下时，模型预写的 state / knows / owes 不能
  // 越过已结算步骤成为事实；上一拍的非空事实栏要原样带过去。
  const priorMind = {
    mood: "提防着",
    view: ["他还没表态"],
    knows: ["他会自己回来"],
    owes: ["欠主角一次"],
    state: ["站在长凳旁"],
    wanted: ["等他先开口"],
    whereabouts: "站在长凳旁",
    lastSeen: 0,
  };
  const boundaryMindLedger = cloneLedgerV2(stageLedger);
  boundaryMindLedger.minds = { n1: priorMind };
  const prospectiveThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts["n1"]!,
      mood: "心里一紧",
      steps: [
        { action: "摊开手掌", line: "", boundary: false },
        { action: "收下主角交来的钥匙", line: "", boundary: true },
      ],
      memory: {
        mood: "心里一紧",
        view: ["他居然真给了"],
        knows: ["主角同意交钥匙"],
        owes: ["欠主角一把钥匙"],
        state: ["拿到了主角的钥匙"],
        wanted: ["把钥匙收好"],
        whereabouts: "拿着钥匙",
        lastSeen: 0,
      },
    },
  };
  const prospectiveInput = "我把钥匙放在他掌心。";
  const prospective = resolveOf(
    prospectiveInput,
    boundaryMindLedger,
    stageDirector,
    prospectiveThoughts,
  );
  const prospectiveMind = prospective.thoughts["n1"]!.memory;
  if (prospective.thoughts["n1"]?.action !== "摊开手掌") {
    fail("边界前已经完成的动作没有保留");
  }
  if (
    prospectiveMind.state.join("|") !== priorMind.state.join("|") ||
    prospectiveMind.knows.join("|") !== priorMind.knows.join("|") ||
    prospectiveMind.owes.join("|") !== priorMind.owes.join("|")
  ) {
    fail("边界截断后，预写的 state/knows/owes 仍被当成了事实");
  }
  if (
    prospectiveMind.mood !== "心里一紧" ||
    prospectiveMind.view[0] !== "他居然真给了" ||
    prospectiveMind.wanted[0] !== "把钥匙收好"
  ) {
    fail("边界截断后，私密 mood/view/wanted 没有采用这一拍的新值");
  }
  if (prospectiveMind.whereabouts !== "摊开手掌") {
    fail("边界前已完成动作的 whereabouts 没有保留");
  }
  const rejectedFacts = [
    "拿到了主角的钥匙",
    "主角同意交钥匙",
    "欠主角一把钥匙",
  ];
  const rejectedStage = buildStage(
    { bible, ledger: boundaryMindLedger, input: prospectiveInput },
    stageDirector,
    prospective,
  );
  const persisted = buildNextLedger(
    {
      bible,
      ledger: boundaryMindLedger,
      recent: [],
      input: prospectiveInput,
    },
    stageDirector,
    {
      paragraphs: ["他把手摊开，等着钥匙落下来。"],
      hint: "他还在等。",
      ending: null,
    },
    prospective,
    rejectedStage,
  );
  const persistedMind = persisted.minds.n1!;
  for (const fact of rejectedFacts) {
    if (JSON.stringify(persistedMind).includes(fact)) {
      fail(`被拒步骤的预写事实仍写进了持久化记忆：${fact}`);
    }
  }
  if (!persistedMind.knows.includes("他会自己回来")) {
    fail("边界截断后没有保留上一拍的事实栏");
  }
  const nextCharacter = buildCharacterMessages({
    bible,
    ledger: persisted,
    recent: [],
    input: "我收回手。",
    character: bible.characters[1]!,
    protagonist: bible.characters[0]!,
    cue: "",
    clock: [],
    place: "",
    time: "",
  })[1]?.content;
  if (typeof nextCharacter !== "string") {
    fail("下一拍人物输入不是字符串");
  }
  for (const fact of rejectedFacts) {
    if (nextCharacter.includes(fact)) {
      fail(`下一拍人物输入仍拿得到被拒步骤的预写事实：${fact}`);
    }
  }
  if (!nextCharacter.includes("他会自己回来")) {
    fail("下一拍人物输入没有保留上一拍的事实栏");
  }
  // 干净的整拍：没有边界/冲突时，记忆照旧整份更新。
  const cleanThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts["n1"]!,
      steps: [
        { action: "摊开手掌", line: "", boundary: false },
        { action: "接过钥匙", line: "", boundary: false },
      ],
      memory: {
        mood: "心里一紧",
        view: ["他居然真给了"],
        knows: ["主角同意交钥匙"],
        owes: ["欠主角一把钥匙"],
        state: ["拿到了主角的钥匙"],
        wanted: ["把钥匙收好"],
        whereabouts: "拿着钥匙",
        lastSeen: 0,
      },
    },
  };
  const clean = resolveOf(
    prospectiveInput,
    boundaryMindLedger,
    stageDirector,
    cleanThoughts,
  );
  if (
    clean.thoughts["n1"]?.memory.state[0] !== "拿到了主角的钥匙" ||
    clean.thoughts["n1"]?.memory.knows[0] !== "主角同意交钥匙" ||
    clean.thoughts["n1"]?.memory.owes[0] !== "欠主角一把钥匙"
  ) {
    fail("干净的整拍没有整份更新记忆事实栏");
  }
  // 旧的单步 action/did 与玩家物品冲突时，同样不能把预写事实留下。
  const legacyConflict = resolveOf(
    conflictInput,
    boundaryMindLedger,
    playerDirector("", [{ kind: "prop", fact: "把杠铃放回架上" }]),
    {
      n1: {
        ...stageThoughts["n1"]!,
        action: "把杠铃又往左推了一点",
        did: "把杠铃又往左推了一点",
        memory: {
          ...priorMind,
          knows: ["他又抢了杠铃"],
          owes: ["欠主角两把钥匙"],
          state: ["杠铃又回到手里"],
        },
      },
    },
  );
  if (
    legacyConflict.thoughts["n1"]?.memory.state[0] !== "站在长凳旁" ||
    legacyConflict.thoughts["n1"]?.memory.knows[0] !== "他会自己回来" ||
    legacyConflict.thoughts["n1"]?.memory.owes[0] !== "欠主角一次"
  ) {
    fail("冲突的旧 action 仍把预写事实留进了记忆");
  }

  // 一串有先后的已结算步骤：按顺序全部交给执笔和 stage，不重排、不丢步。
  const sequenceSteps = [
    { action: "把杠铃从架上取下", line: "", boundary: false },
    { action: "退后半步", line: "", boundary: false },
    { action: "", line: "你就站那儿看。", boundary: false },
  ];
  const sequenceThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts["n1"]!,
      steps: sequenceSteps,
      memory: {
        ...stageThoughts["n1"]!.memory,
        whereabouts: "站在杠铃架前",
      },
    },
  };
  const sequenceInput = "我站开一点，只看着她。";
  const sequence = resolveOf(
    sequenceInput,
    stageLedger,
    stageDirector,
    sequenceThoughts,
  );
  if (sequence.thoughts["n1"]?.steps?.length !== 3) {
    fail("已结算的连续步骤没有全部保留");
  }
  if (
    sequence.thoughts["n1"]?.action !== "把杠铃从架上取下；退后半步" ||
    sequence.thoughts["n1"]?.line !== "你就站那儿看。"
  ) {
    fail("连续步骤的 action / line 没有按顺序合并");
  }
  if (sequence.dropped.length !== 0) {
    fail("没有边界的连续步骤被结算掉了");
  }
  const sequenceStage = buildStage(
    { bible, ledger: stageLedger, input: sequenceInput },
    stageDirector,
    sequence,
  );
  if (
    !sequenceStage.some(
      (entry) => entry.includes("把杠铃从架上取下") && entry.includes("退后半步"),
    )
  ) {
    fail("连续步骤的可见动作没有全部进 stage");
  }
  // 动作已经做完时，不再把动作前的旧姿势拼进同一条 stage 事实。
  const staleWhereStage = buildStage(
    { bible, ledger: stageLedger, input: sequenceInput },
    stageDirector,
    resolveOf(sequenceInput, stageLedger, stageDirector, {
      n1: {
        ...stageThoughts["n1"]!,
        action: "坐起来，把杠铃挂回架上",
        did: "坐起来，把杠铃挂回架上",
        memory: {
          ...stageThoughts["n1"]!.memory,
          whereabouts: "躺在卧推凳上，杠铃悬在胸前",
        },
      },
    }),
  );
  if (
    staleWhereStage.some((entry) => entry.includes("躺在卧推凳上")) ||
    !staleWhereStage.some((entry) => entry.includes("坐起来"))
  ) {
    fail("stage 把动作前的旧姿势和已结算动作拼在了同一条事实里");
  }
  const sequenceWriter = buildWriterMessages({
    bible,
    ledger: stageLedger,
    recent: [],
    input: sequenceInput,
    advance: false,
    director: stageDirector,
    thoughts: sequence.thoughts,
    present: ["p1", "n1"],
  })[1]?.content;
  if (typeof sequenceWriter !== "string") {
    fail("连续步骤的执笔上下文不是字符串");
  }
  const firstStepIndex = sequenceWriter.indexOf("把杠铃从架上取下");
  const secondStepIndex = sequenceWriter.indexOf("退后半步");
  const spokenStepIndex = sequenceWriter.indexOf("你就站那儿看。");
  if (
    firstStepIndex < 0 ||
    secondStepIndex < firstStepIndex ||
    spokenStepIndex < secondStepIndex
  ) {
    fail("执笔上下文没有按顺序列出连续步骤");
  }

  // 需要玩家先接/先答的那一步是边界：它本身和后面的推测步骤都不进正文与 state。
  const boundarySteps = [
    { action: "把杠铃从架上取下", line: "", boundary: false },
    { action: "把杠铃递过去", line: "你接一下。", boundary: true },
    { action: "把杠铃举到头顶", line: "", boundary: false },
  ];
  const boundaryThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts["n1"]!,
      steps: boundarySteps,
      memory: {
        ...stageThoughts["n1"]!.memory,
        whereabouts: "把杠铃从架上取下，站在架前",
      },
    },
  };
  const boundary = resolveOf(
    sequenceInput,
    stageLedger,
    stageDirector,
    boundaryThoughts,
  );
  if (boundary.dropped[0]?.reason !== "pending-boundary") {
    fail("需要玩家先接的步骤没有被标成边界");
  }
  if (
    boundary.thoughts["n1"]?.steps?.length !== 1 ||
    boundary.thoughts["n1"]?.action !== "把杠铃从架上取下"
  ) {
    fail("边界之前的已结算步骤没有保留");
  }
  if (
    boundary.thoughts["n1"]?.line !== "" ||
    JSON.stringify(boundary.thoughts["n1"]).includes("递过去") ||
    JSON.stringify(boundary.thoughts["n1"]).includes("举到头顶")
  ) {
    fail("边界步骤或它后面的推测步骤仍留给了执笔");
  }
  if (
    boundary.thoughts["n1"]?.memory.whereabouts !==
    "把杠铃从架上取下"
  ) {
    fail("边界之前已有结算动作时，whereabouts 没有只保留已结算的动作");
  }
  const boundaryStage = buildStage(
    { bible, ledger: stageLedger, input: sequenceInput },
    stageDirector,
    boundary,
  );
  if (
    boundaryStage.some(
      (entry) => entry.includes("递过去") || entry.includes("举到头顶"),
    )
  ) {
    fail("边界步骤或推测步骤仍进了 stage");
  }
  if (!boundaryStage.some((entry) => entry.includes("把杠铃从架上取下"))) {
    fail("边界之前的可见动作没有进 stage");
  }
  const boundaryWriter = buildWriterMessages({
    bible,
    ledger: stageLedger,
    recent: [],
    input: sequenceInput,
    advance: false,
    director: stageDirector,
    thoughts: boundary.thoughts,
    present: ["p1", "n1"],
  })[1]?.content;
  if (typeof boundaryWriter !== "string") {
    fail("边界结算的执笔上下文不是字符串");
  }
  if (
    boundaryWriter.includes("你接一下") ||
    boundaryWriter.includes("递过去") ||
    boundaryWriter.includes("举到头顶")
  ) {
    fail("边界步骤或推测步骤仍出现在执笔上下文里");
  }

  // 边界后的 whereabouts 就算换了个说法，也不能把未发生的步骤写回记忆。
  const leakingBoundary = resolveOf(
    sequenceInput,
    stageLedger,
    stageDirector,
    {
      n1: {
        ...stageThoughts["n1"]!,
        steps: boundarySteps,
        memory: {
          ...stageThoughts["n1"]!.memory,
          whereabouts: "杠铃已经递到玩家手里",
        },
      },
    },
  );
  const leakedWhere = leakingBoundary.thoughts["n1"]?.memory.whereabouts ?? "";
  if (
    leakedWhere.includes("递") ||
    leakedWhere.includes("玩家手里") ||
    leakedWhere !== "把杠铃从架上取下"
  ) {
    fail(`边界后的 whereabouts 把未发生的步骤写回了记忆：${leakedWhere}`);
  }

  // 空结算的一拍：执笔上下文要明确说没有新动作/台词，不能用 want 补出来。
  const emptyBeatWriter = buildWriterMessages({
    bible,
    ledger: stageLedger,
    recent: [],
    input: sequenceInput,
    advance: false,
    director: stageDirector,
    thoughts: {
      n1: {
        ...stageThoughts["n1"]!,
        want: "让他过来护杠",
        memory: {
          ...stageThoughts["n1"]!.memory,
          whereabouts: "站在杠铃架旁",
        },
      },
    },
    present: ["p1", "n1"],
  })[1]?.content;
  if (
    typeof emptyBeatWriter !== "string" ||
    !emptyBeatWriter.includes("没有已结算的动作或台词")
  ) {
    fail("空结算的一拍没有告诉执笔不要补动作或台词");
  }

  // 第一步就是边界：这一拍什么也没做成，保留上一拍的可见状态，也不要求台词。
  const firstBoundaryThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts["n1"]!,
      steps: [{ action: "", line: "你先把护腕递给我。", boundary: true }],
      memory: {
        ...stageThoughts["n1"]!.memory,
        whereabouts: "护腕还在玩家手里",
      },
    },
  };
  const firstBoundary = resolveOf(
    sequenceInput,
    stageLedger,
    stageDirector,
    firstBoundaryThoughts,
  );
  if (
    firstBoundary.thoughts["n1"]?.action !== "" ||
    firstBoundary.thoughts["n1"]?.line !== "" ||
    firstBoundary.thoughts["n1"]?.steps?.length !== 0
  ) {
    fail("第一步是边界时仍把动作或台词交了出去");
  }
  const firstBoundaryStage = buildStage(
    { bible, ledger: stageLedger, input: sequenceInput },
    stageDirector,
    firstBoundary,
  );
  if (
    !firstBoundaryStage.some((entry) =>
      entry.includes("把杠铃放回架"),
    ) ||
    firstBoundaryStage.some((entry) => entry.includes("护腕"))
  ) {
    fail("第一步是边界时没有保留上一拍的人物可见状态");
  }
  if (
    findMissingLine(
      ["张鹤天站着没动。"],
      firstBoundary.thoughts,
      ["n1"],
    ) !== null
  ) {
    fail("边界台词被当成了这一拍已经说出口的话");
  }
  const boundaryFallback = fallbackWriter({
    bible,
    ledger: stageLedger,
    recent: [],
    input: sequenceInput,
    advance: false,
    director: stageDirector,
    thoughts: firstBoundary.thoughts,
    present: ["p1", "n1"],
  });
  if (JSON.stringify(boundaryFallback).includes("护腕")) {
    fail("兜底正文把边界步骤提前写了出来");
  }

  // 单独一步也成立；一串里撞上玩家已动的同一件东西时，从这一步起停住。
  const oneStep = resolveOf(
    sequenceInput,
    stageLedger,
    stageDirector,
    {
      n1: {
        ...stageThoughts["n1"]!,
        steps: [{ action: "把手收回来", line: "", boundary: false }],
      },
    },
  );
  if (
    oneStep.thoughts["n1"]?.steps?.length !== 1 ||
    oneStep.thoughts["n1"]?.action !== "把手收回来"
  ) {
    fail("单独一步没有被当成合法序列");
  }
  const conflictSteps = [
    { action: "退后半步", line: "", boundary: false },
    { action: "把杠铃往左推一点", line: "", boundary: false },
    { action: "把手收回来", line: "", boundary: false },
  ];
  const conflictSequence = resolveOf(
    "我把杠铃放回架上。",
    stageLedger,
    playerDirector("", [{ kind: "prop", fact: "把杠铃放回架上" }]),
    {
      n1: {
        ...stageThoughts["n1"]!,
        steps: conflictSteps,
      },
    },
  );
  if (conflictSequence.dropped[0]?.reason !== "player-conflict") {
    fail("序列里撞上玩家物品的步骤没有被结算掉");
  }
  if (
    conflictSequence.thoughts["n1"]?.steps?.length !== 1 ||
    conflictSequence.thoughts["n1"]?.action !== "退后半步"
  ) {
    fail("序列冲突前的已结算步骤没有保留，或冲突步骤之后的推测步骤漏了出来");
  }
  const conflictSequenceStage = buildStage(
    { bible, ledger: stageLedger, input: "我把杠铃放回架上。" },
    stageDirector,
    conflictSequence,
  );
  if (
    conflictSequenceStage.some(
      (entry) => entry.includes("往左推") || entry.includes("把手收回来"),
    )
  ) {
    fail("序列冲突步骤或它后面的推测步骤仍进了 stage");
  }

  // 只有台词的一步不改变位置，但这句话仍是人物已经说出口的 line。
  const lineOnly = resolveOf(
    sequenceInput,
    stageLedger,
    stageDirector,
    {
      n1: {
        ...stageThoughts["n1"]!,
        steps: [{ action: "", line: "先别动。", boundary: false }],
      },
    },
  );
  if (
    lineOnly.thoughts["n1"]?.steps?.length !== 1 ||
    lineOnly.thoughts["n1"]?.action !== "" ||
    lineOnly.thoughts["n1"]?.line !== "先别动。"
  ) {
    fail("纯台词一步没有按原样保留");
  }
  const lineOnlyStep = lineOnly.thoughts["n1"]?.steps?.[0];
  if (lineOnlyStep === undefined || lineOnlyStep.line !== "先别动。") {
    fail("纯台词一步的 steps 没有保留台词");
  }
  if (
    findMissingLine(["张鹤天站着没动。"], lineOnly.thoughts, ["n1"]) !==
    "先别动。"
  ) {
    fail("纯台词一步没有要求正文写出这句话");
  }
  const lineOnlyStage = buildStage(
    { bible, ledger: stageLedger, input: sequenceInput },
    stageDirector,
    lineOnly,
  );
  if (
    !lineOnlyStage.some((entry) => entry.includes("站在长凳旁")) ||
    lineOnlyStage.some((entry) => entry.includes("先别动"))
  ) {
    fail("纯台词一步没有沿用上一拍的人物可见状态");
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
  if (
    !DIRECTOR_SYSTEM_PROMPT.includes("完整的一个小句或整句") ||
    !DIRECTOR_SYSTEM_PROMPT.includes("actor") ||
    !DIRECTOR_SYSTEM_PROMPT.includes("happened") ||
    !DIRECTOR_SYSTEM_PROMPT.includes("position.kind") ||
    !DIRECTOR_SYSTEM_PROMPT.includes("handoffs") ||
    !DIRECTOR_SYSTEM_PROMPT.includes("不要替对方决定接没接过") ||
    !DIRECTOR_SYSTEM_PROMPT.includes("我看着她坐下") ||
    !DIRECTOR_SYSTEM_PROMPT.includes("刚才她拿起哑铃的时候")
  ) {
    fail("导演提示没有写清玩家状态的完整证据、交接结构或字段");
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
  if (
    !CHARACTER_SYSTEM_PROMPT.includes("boundary 这一步本身还没发生") ||
    !CHARACTER_SYSTEM_PROMPT.includes("玩家只是看着、没说话") ||
    !CHARACTER_SYSTEM_PROMPT.includes("不能只写 silent") ||
    !CHARACTER_SYSTEM_PROMPT.includes("receives") ||
    !CHARACTER_SYSTEM_PROMPT.includes("只是看见、迟疑、拒绝、没有伸手，就不要写 receives") ||
    !CHARACTER_SYSTEM_PROMPT.includes("同一个等待不要连着两拍原样重复")
  ) {
    fail("人物提示没有写清边界步骤、交接接收、安静输入或直接请求的边界");
  }
  if (
    !WRITER_SYSTEM_PROMPT.includes("已确认交接才代表东西换了手") ||
    !WRITER_SYSTEM_PROMPT.includes("【这一拍只递出、还没被接过】")
  ) {
    fail("执笔提示没有区分递出和已确认交接");
  }
  if (!WRITER_SYSTEM_PROMPT.includes("人物给了 steps")) {
    fail("执笔提示没有要求按顺序走完已结算的 steps");
  }
  if (!WRITER_SYSTEM_PROMPT.includes("一个「」台词都不要出现")) {
    fail("执笔提示没有写清全员没台词时不要补引号台词");
  }
  if (!WRITER_SYSTEM_PROMPT.includes("want 是她想要、但这一拍还没做的")) {
    fail("执笔提示没有写清 want 不能补成动作");
  }
  if (!WRITER_SYSTEM_PROMPT.includes("这一拍玩家已确认的变化")) {
    fail("执笔提示没有写清要照写已结算的玩家变化");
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
  // 没说出口的心声不能变成正文里的新台词；人物有正常 line 时也一样要拦。
  if (
    findInventedLine(
      ["张鹤天站着没动，「我其实不想让你看见。」"],
      lineThoughts,
      ["n1"],
    ) === null
  ) {
    fail("有正常 line 时，心声变成的额外台词没有被认出");
  }
  if (
    findInventedLine(
      ["张鹤天站着没动，「我其实不想让你看见。」"],
      emptyLineThoughts,
      ["n1"],
    ) === null
  ) {
    fail("line 为空时，心声变成的台词没有被认出");
  }
  // 有已结算 steps 时，正文只认 steps 里的台词，不认旧 line 或额外心声。
  const stepLineThoughts: Record<string, MindBeat> = {
    n1: {
      ...stageThoughts["n1"]!,
      line: "",
      steps: [{ action: "", line: "先别动。", boundary: false }],
    },
  };
  if (
    findMissingLine(["张鹤天站着没动。"], stepLineThoughts, ["n1"]) !==
    "先别动。"
  ) {
    fail("steps 里的台词被漏掉时没有认出");
  }
  if (
    findInventedLine(
      ["张鹤天站着没动。「我其实不想让你看见。」"],
      stepLineThoughts,
      ["n1"],
    ) === null
  ) {
    fail("steps 之外的心声台词没有被认出");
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

  // 结算后的 steps 跟着场景一起存回；旧场景没有 steps 也照旧读。
  const stepSession = parseSession({
    version: 2,
    bible,
    ledger,
    initialLedger: cloneLedgerV2(opening.ledger),
    scenes: [
      {
        id: "opening",
        paragraphs: ["开场。"],
        ledger: cloneLedgerV2(ledger),
        thoughts: {
          n1: {
            mood: "",
            want: "",
            action: "把杠铃放回架；退后半步",
            line: "你先看。",
            silent: "",
            did: "把杠铃放回架；退后半步",
            receives: "钥匙",
            steps: [
              { action: "把杠铃放回架", line: "", boundary: false },
              {
                action: "接过钥匙",
                line: "",
                boundary: false,
                receives: "钥匙",
                uses: "钥匙",
              },
              { action: "", line: "你先看。", boundary: false },
            ],
          },
        },
      },
    ],
    ended: false,
    createdAt: now,
    updatedAt: now,
  });
  if (stepSession.scenes[0]?.thoughts?.n1?.steps?.length !== 3) {
    fail("场景里的 steps 没有读回");
  }
  if (
    stepSession.scenes[0]?.thoughts?.n1?.steps?.[1]?.receives !== "钥匙"
  ) {
    fail("场景里的 receives 没有跟着 steps 读回");
  }
  if (stepSession.scenes[0]?.thoughts?.n1?.steps?.[1]?.uses !== "钥匙") {
    fail("场景里的 uses 没有跟着 steps 读回");
  }
  if (stepSession.scenes[0]?.thoughts?.n1?.receives !== "钥匙") {
    fail("场景里的顶层 receives 没有读回");
  }
  const legacyThoughtSession = parseSession({
    version: 2,
    bible,
    ledger,
    initialLedger: cloneLedgerV2(opening.ledger),
    scenes: [
      {
        id: "opening",
        paragraphs: ["开场。"],
        ledger: cloneLedgerV2(ledger),
        thoughts: {
          n1: {
            mood: "",
            want: "",
            action: "",
            line: "",
            silent: "",
            did: "",
          },
        },
      },
    ],
    ended: false,
    createdAt: now,
    updatedAt: now,
  });
  if (legacyThoughtSession.scenes[0]?.thoughts?.n1?.steps !== undefined) {
    fail("旧场景的想法被塞进了不存在的 steps");
  }

  // 主角锚点：当前明确输入优先；快进、空继续和系统占位都不算新表态；
  // 没有当前输入时，沿真实 scenes 往前找，可以越过最近三场。
  const anchorScenes = [
    { action: "我嘴上不服，退到一旁继续看。", advance: false },
    { action: "", advance: true },
    { action: "", advance: true },
    { action: "", advance: true },
    { action: "", advance: true },
  ];
  const fromHistory = selectPlayerAnchor(anchorScenes, "", false);
  if (
    fromHistory.source !== "history" ||
    fromHistory.sceneIndex !== 0 ||
    fromHistory.text !== "我嘴上不服，退到一旁继续看。"
  ) {
    fail("越过最近三场的旧表态没有被找回");
  }
  const blankContinue = selectPlayerAnchor(anchorScenes, "   ", false);
  if (blankContinue.source !== "history" || blankContinue.sceneIndex !== 0) {
    fail("空白继续被当成了新的主角表态");
  }
  const fastForward = selectPlayerAnchor(anchorScenes, "", true);
  if (fastForward.source !== "history" || fastForward.sceneIndex !== 0) {
    fail("快进被当成了新的主角表态");
  }
  const currentWins = selectPlayerAnchor(
    anchorScenes,
    "我改主意了，今天不练了。",
    false,
  );
  if (
    currentWins.source !== "current" ||
    currentWins.text !== "我改主意了，今天不练了。"
  ) {
    fail("当前明确输入没有优先于旧表态");
  }
  const newerHistory = [
    ...anchorScenes.slice(0, 4),
    { action: "我改主意了，今天不练了。", advance: false },
  ];
  const latest = selectPlayerAnchor(newerHistory, "", false);
  if (
    latest.source !== "history" ||
    latest.sceneIndex !== 4 ||
    latest.text !== "我改主意了，今天不练了。"
  ) {
    fail("更早的旧表态覆盖了更新的玩家原文");
  }
  const noAnchor = selectPlayerAnchor(
    [{ action: "", advance: true }, { action: undefined }],
    "",
    true,
  );
  if (noAnchor.source !== "none" || noAnchor.text !== "") {
    fail("没有玩家原文的旧存档被造出了一个锚点");
  }
  if (
    isDeliberatePlayerText("【系统】自动跳到下一个场景") ||
    isDeliberatePlayerText("[system] auto advance") ||
    !isDeliberatePlayerText("我退到一旁看着。") ||
    isDeliberatePlayerText("   ")
  ) {
    fail("系统占位或空白文本被当成了玩家表态");
  }
  if (
    resolvePlayerAnchor(
      "我改主意了，今天不练了。",
      false,
      "我嘴上不服。",
    ) !== "我改主意了，今天不练了。"
  ) {
    fail("服务端没有让当前明确输入覆盖客户端锚点");
  }
  if (
    resolvePlayerAnchor("", true, "我嘴上不服。") !== "我嘴上不服。" ||
    resolvePlayerAnchor("", true, "【系统】继续") !== ""
  ) {
    fail("快进时的锚点回退不对");
  }

  // 执笔只在空继续/快进时看历史锚点；当前明确输入已经在【玩家这一句】里。
  const anchorWriter = buildWriterMessages({
    bible,
    ledger: stageLedger,
    recent: [],
    input: "",
    advance: true,
    director: stageDirector,
    thoughts: stageThoughts,
    present: ["p1", "n1"],
    playerAnchor: "我嘴上不服，退到一旁继续看。",
  })[1]?.content;
  if (
    typeof anchorWriter !== "string" ||
    !anchorWriter.includes("【主角最近一次明确的立场（玩家原文）】") ||
    !anchorWriter.includes("我嘴上不服，退到一旁继续看。")
  ) {
    fail("快进时执笔没有拿到历史玩家原文");
  }
  const currentWriter = buildWriterMessages({
    bible,
    ledger: stageLedger,
    recent: [],
    input: "我改主意了，今天不练了。",
    advance: false,
    director: stageDirector,
    thoughts: stageThoughts,
    present: ["p1", "n1"],
    playerAnchor: "我嘴上不服，退到一旁继续看。",
  })[1]?.content;
  if (
    typeof currentWriter !== "string" ||
    currentWriter.includes("【主角最近一次明确的立场（玩家原文）】")
  ) {
    fail("当前明确输入下又重复塞进了历史锚点");
  }

  // 独立完成的 NPC 前缀照常结算；需要玩家新动作的一步仍停在边界之前。
  const coherentPrefix = resolveOf(
    "我嘴上不服，退到一旁继续看。",
    stageLedger,
    stageDirector,
    {
      n1: {
        ...stageThoughts["n1"]!,
        steps: [
          { action: "把最后一组推完", line: "", boundary: false },
          {
            action: "把杠铃放回架，卸下两片杠铃片",
            line: "",
            boundary: false,
          },
          { action: "", line: "轮到你了。", boundary: true },
        ],
      },
    },
  );
  if (
    coherentPrefix.dropped[0]?.reason !== "pending-boundary" ||
    coherentPrefix.thoughts["n1"]?.steps?.length !== 2 ||
    coherentPrefix.thoughts["n1"]?.action !==
      "把最后一组推完；把杠铃放回架，卸下两片杠铃片" ||
    coherentPrefix.thoughts["n1"]?.line !== ""
  ) {
    fail("NPC 可独立完成的前缀没有完整结算，或边界后的步骤漏了出来");
  }

  // 兜底清洗：有锚点时放行短回嘴和轻反应；新承诺、内心独白仍删；
  // 没有锚点时，玩家没写过的台词和身体反应都不补。
  const noAnchorStrip = stripProtagonistInvention(
    ["林岸低声说：「我就站这儿看着。」"],
    "我站在原地。",
    bible,
    "p1",
  );
  if (noAnchorStrip.length !== 0) {
    fail("没有锚点时仍给主角补了台词");
  }
  const briefRetort = stripProtagonistInvention(
    ["林岸低声说：「我就站这儿看着。」"],
    "",
    bible,
    "p1",
    "我嘴上不服，退到一旁继续看。",
  );
  if (briefRetort.join("") !== "林岸低声说：「我就站这儿看着。」") {
    fail("有锚点时短回嘴被误删");
  }
  const newCommitment = stripProtagonistInvention(
    ["林岸说：「行，那就再来一组。」"],
    "",
    bible,
    "p1",
    "我嘴上不服，退到一旁继续看。",
  );
  if (newCommitment.length !== 0) {
    fail("有锚点时仍把新答应/新决定当成了反应");
  }
  const innerVoice = stripProtagonistInvention(
    ["林岸心里发紧，退到一旁。"],
    "",
    bible,
    "p1",
    "我嘴上不服，退到一旁继续看。",
  );
  if (innerVoice.length !== 0) {
    fail("有锚点时仍给主角补了内心独白");
  }
  const softReaction = stripProtagonistInvention(
    ["林岸的视线移开一瞬，又落回杠铃上。"],
    "",
    bible,
    "p1",
    "我嘴上不服，退到一旁继续看。",
  );
  if (softReaction.length !== 1) {
    fail("有锚点时轻身体反应被误删");
  }
  const noAnchorSoft = stripProtagonistInvention(
    ["林岸的视线移开一瞬，又落回杠铃上。"],
    "",
    bible,
    "p1",
  );
  if (noAnchorSoft.length !== 0) {
    fail("没有锚点时仍给主角补了身体反应");
  }

  // 台词来源判断：主角的短回嘴有锚点才放行；别人的新台词仍算凭空。
  const thoughtWithLine: Record<string, MindBeat> = {
    n1: { ...stageThoughts["n1"]!, line: "你站那儿看。" },
  };
  const inventedOptions = {
    bible,
    protagonistId: "p1",
    playerAnchor: "我嘴上不服，退到一旁继续看。",
  };
  if (
    findInventedLine(
      ["林岸说：「我就站这儿看着。」"],
      thoughtWithLine,
      ["p1", "n1"],
      inventedOptions,
    ) !== null
  ) {
    fail("有锚点时主角的短回嘴仍被当成凭空台词");
  }
  if (
    findInventedLine(
      ["林岸说：「我就站这儿看着。」"],
      thoughtWithLine,
      ["p1", "n1"],
    ) === null
  ) {
    fail("没有锚点时主角的短回嘴没有被拦下");
  }
  if (
    findInventedLine(
      ["周雾说：「你最好别后悔。」"],
      thoughtWithLine,
      ["p1", "n1"],
      inventedOptions,
    ) === null
  ) {
    fail("有锚点时别人的新台词没有被拦下");
  }

  // 导演 / 主角 两条通道：没有前缀的输入仍是主角动作；明确前缀才拆开。
  const plainInput = parseTurnInput("我退到一旁，继续看。");
  if (
    plainInput.player !== "我退到一旁，继续看。" ||
    plainInput.direction !== "" ||
    plainInput.hasExplicitPrefix
  ) {
    fail("无前缀输入没有保持为普通主角动作");
  }

  const mixedInput = parseTurnInput(
    "导演：让她更主动一点，但别逼他回答。\n主角：我走到垫子边，没接话。",
  );
  if (
    mixedInput.direction !== "让她更主动一点，但别逼他回答。" ||
    mixedInput.player !== "我走到垫子边，没接话。" ||
    mixedInput.player.includes("导演") ||
    mixedInput.direction.includes("我走到垫子边")
  ) {
    fail("混合输入没有把导演指导和主角动作分开");
  }

  const asciiColon = parseTurnInput("导演: 让她先开口\n主角: 我站着没动。");
  if (
    asciiColon.direction !== "让她先开口" ||
    asciiColon.player !== "我站着没动。"
  ) {
    fail("ASCII 冒号的前缀没有被识别");
  }

  const unprefixedThenDirection = parseTurnInput(
    "我站着没动。\n导演：让她先开口。",
  );
  if (
    unprefixedThenDirection.player !== "我站着没动。" ||
    unprefixedThenDirection.direction !== "让她先开口。"
  ) {
    fail("无前缀首行没有留在主角动作里，或后置导演行漏掉了");
  }

  const directionContinuation = parseTurnInput(
    "导演：让她更主动一点，\n别急着收。",
  );
  if (directionContinuation.direction !== "让她更主动一点，\n别急着收。") {
    fail("导演指导的续行没有接在同一块里");
  }

  const directionOnly = resolveTurnInput({
    rawInput: "导演：让她更主动一点。",
  });
  if (
    directionOnly.player !== "" ||
    directionOnly.direction !== "让她更主动一点。" ||
    !directionOnly.allowEmptyPlayer
  ) {
    fail("只有导演指导的输入没有走普通同场一拍");
  }

  const inheritedDirection = resolveTurnInput({
    rawInput: "主角：我站着没动。",
    ledgerDirection: "让她更主动一点。",
  });
  if (
    inheritedDirection.player !== "我站着没动。" ||
    inheritedDirection.direction !== "让她更主动一点。" ||
    inheritedDirection.newDirection !== ""
  ) {
    fail("同场普通回合没有继承上一拍的场景指导");
  }

  const replacedDirection = resolveTurnInput({
    rawInput: "导演：这一拍先让她后退半步。",
    ledgerDirection: "让她更主动一点。",
  });
  if (replacedDirection.direction !== "这一拍先让她后退半步。") {
    fail("新的场景指导没有替换旧的");
  }

  const clearedDirection = resolveTurnInput({
    rawInput: "导演：让她更主动一点。",
    ledgerDirection: "旧指导",
    advance: true,
  });
  if (clearedDirection.direction !== "") {
    fail("快进没有清掉场景指导");
  }

  const legacySystemInput = parseTurnInput("【系统】继续");
  if (
    legacySystemInput.player !== "【系统】继续" ||
    legacySystemInput.direction !== ""
  ) {
    fail("旧调用方的系统占位被改写成了场景指导或空输入");
  }

  // 指导不进入锚点、动作抽取或结算；混合回合只把「主角：」部分当动作。
  const mixedResolved = resolveTurnInput({
    rawInput: "导演：让她更主动。\n主角：我退到一旁。",
    ledgerDirection: "旧指导",
  });
  if (
    resolvePlayerAnchor(
      mixedResolved.player,
      false,
      "让她更主动。",
    ) !== "我退到一旁。"
  ) {
    fail("场景指导进入了主角锚点或动作抽取");
  }

  const refusalDirection = "让她更强硬地继续，别管他说什么。";
  const refusalLedger = cloneLedgerV2(stageLedger);
  refusalLedger.direction = refusalDirection;
  const refusalResolution = resolveBeat(
    { bible, ledger: refusalLedger, input: "我拒绝，把手收回来。" },
    playerDirector("", []),
    stageThoughts,
  );
  if (
    refusalResolution.moved ||
    refusalResolution.player.position !== "" ||
    refusalResolution.player.changes.length !== 0 ||
    refusalResolution.handoffs.length !== 0
  ) {
    fail("继承的场景指导改写了玩家明确的拒绝/归属");
  }

  // 同场普通回合沿用指导；新指导替换；快进和真正换场清空；场景内挪位置保留。
  const directionText = "让她更主动一点，但别逼他回答。";
  const directionLedger = cloneLedgerV2(stageLedger);
  directionLedger.place = "训练馆";
  directionLedger.time = "傍晚";
  directionLedger.direction = directionText;

  const inheritedTurn = await generateTurnV2({
    bible,
    ledger: cloneLedgerV2(directionLedger),
    recent: [],
    input: "我站着没动。",
  });
  if (
    inheritedTurn.ledger.direction !== directionText ||
    inheritedTurn.ledger.place !== "训练馆"
  ) {
    fail("未显式给 direction 的普通回合没有沿用账本里的场景指导");
  }

  const directionOnlyTurn = await generateTurnV2({
    bible,
    ledger: cloneLedgerV2(directionLedger),
    recent: [],
    input: "",
    direction: directionText,
  });
  if (
    directionOnlyTurn.ledger.place !== "训练馆" ||
    directionOnlyTurn.ledger.time !== "傍晚" ||
    directionOnlyTurn.ledger.direction !== directionText
  ) {
    fail("只有场景指导的回合没有留在同一场");
  }
  if (
    directionOnlyTurn.paragraphs.some(
      (paragraph) =>
        paragraph.includes("林岸的话") ||
        paragraph.includes(directionText),
    ) ||
    findDirectionEcho(directionOnlyTurn.paragraphs, directionText) !== null
  ) {
    fail("只有场景指导的回合替主角补了动作，或把指导写进了正文");
  }

  const replacedTurn = await generateTurnV2({
    bible,
    ledger: cloneLedgerV2(directionLedger),
    recent: [],
    input: "",
    direction: "这一拍先让她后退半步。",
  });
  if (replacedTurn.ledger.direction !== "这一拍先让她后退半步。") {
    fail("新的场景指导没有替换账本里的旧指导");
  }

  const advancedTurn = await generateTurnV2({
    bible,
    ledger: cloneLedgerV2(directionLedger),
    recent: [],
    input: "",
    advance: true,
  });
  if (
    advancedTurn.ledger.direction !== undefined ||
    advancedTurn.ledger.place === "训练馆"
  ) {
    fail("快进没有清掉场景指导，或没有真正换场");
  }

  const samePlaceResolution = resolveBeat(
    { bible, ledger: directionLedger, input: "我在垫子边挪了半步。" },
    playerDirector("站在垫子边"),
    stageThoughts,
  );
  const samePlaceLedger = buildNextLedger(
    {
      bible,
      ledger: directionLedger,
      recent: [],
      input: "我在垫子边挪了半步。",
    },
    playerDirector("站在垫子边"),
    { paragraphs: ["他把重心换了换。"], hint: "", ending: null },
    samePlaceResolution,
    buildStage(
      { bible, ledger: directionLedger, input: "我在垫子边挪了半步。" },
      playerDirector("站在垫子边"),
      samePlaceResolution,
    ),
  );
  if (samePlaceLedger.direction !== directionText) {
    fail("同一场里挪位置把场景指导清掉了");
  }

  const movingDirector: DirectorOutput = {
    ...stageDirector,
    place: "楼梯间",
    time: "傍晚",
  };
  const moveInput = "我推门走到楼梯间。";
  const sceneMoveResolution = resolveBeat(
    { bible, ledger: directionLedger, input: moveInput },
    movingDirector,
    stageThoughts,
  );
  if (!sceneMoveResolution.moved) {
    fail("换场没有被识别为移动");
  }
  const movedLedger = buildNextLedger(
    { bible, ledger: directionLedger, recent: [], input: moveInput },
    movingDirector,
    { paragraphs: ["他走到楼梯间。"], hint: "", ending: null },
    sceneMoveResolution,
    buildStage(
      { bible, ledger: directionLedger, input: moveInput },
      movingDirector,
      sceneMoveResolution,
    ),
  );
  if (movedLedger.direction !== undefined) {
    fail("真正换场后场景指导还留着");
  }

  // 导演/人物/执笔都收到独立的场外指导；玩家动作位置里不重复塞指导。
  const promptLedger = cloneLedgerV2(directionLedger);
  const directorUser = buildDirectorMessages({
    bible,
    ledger: promptLedger,
    recent: [],
    input: "",
    advance: false,
    direction: directionText,
  })[1]?.content;
  if (
    typeof directorUser !== "string" ||
    !directorUser.includes("【本场场景指导") ||
    directorUser.split(directionText).length - 1 !== 1
  ) {
    fail("导演提示没有把场景指导作为独立的场外上下文");
  }
  if (
    !DIRECTOR_SYSTEM_PROMPT.includes("不要替主角安排动作") ||
    !DIRECTOR_SYSTEM_PROMPT.includes("不是剧情里的台词")
  ) {
    fail("导演提示词没有说明指导不是台词、也不替主角安排动作");
  }

  const n1 = bible.characters[1];
  if (n1 === undefined) {
    fail("检查用世界缺少周雾");
  }
  const characterUser = buildCharacterMessages({
    bible,
    ledger: promptLedger,
    recent: [],
    input: "",
    character: n1,
    protagonist: bible.characters[0] ?? null,
    cue: "",
    clock: [],
    place: "训练馆",
    time: "傍晚",
    direction: directionText,
  })[1]?.content;
  if (
    typeof characterUser !== "string" ||
    !characterUser.includes("【本场场景指导") ||
    characterUser.split(directionText).length - 1 !== 1 ||
    !characterUser.includes("不要替主角补动作")
  ) {
    fail("人物提示没有把场景指导作为独立的场外上下文");
  }
  if (
    !CHARACTER_SYSTEM_PROMPT.includes("不要让任何人物听见") ||
    !CHARACTER_SYSTEM_PROMPT.includes("越过玩家明确写下的拒绝")
  ) {
    fail("人物提示词没有说明指导不能被听见，也不能越过玩家的拒绝");
  }

  const directionWriter = buildWriterMessages({
    bible,
    ledger: promptLedger,
    recent: [],
    input: "",
    advance: false,
    director: stageDirector,
    thoughts: stageThoughts,
    present: ["p1", "n1"],
    direction: directionText,
  })[1]?.content;
  if (
    typeof directionWriter !== "string" ||
    !directionWriter.includes("【本场场景指导") ||
    directionWriter.split(directionText).length - 1 !== 1 ||
    !directionWriter.includes("只给了场景指导")
  ) {
    fail("执笔提示没有把场景指导作为独立的场外上下文");
  }
  if (
    !WRITER_SYSTEM_PROMPT.includes("不要照抄、复述、解释") ||
    !WRITER_SYSTEM_PROMPT.includes("不是主角或任何人物说过的台词")
  ) {
    fail("执笔提示词没有禁止转述或让人物听见场景指导");
  }

  if (
    findDirectionEcho(
      ["她把「让她更主动一点，但别逼他回答」照做了一遍。"],
      directionText,
    ) === null
  ) {
    fail("正文照抄场景指导没有被识别");
  }
  if (findDirectionEcho(["她这一拍更主动了。"], "更主动") !== null) {
    fail("过短的场景指导被过度当成正文泄露");
  }

  // 存档兼容：旧存档没有 direction；新字段经解析、落盘、再读都还在。
  const directionSession = parseSession({
    version: 2,
    bible,
    ledger: {
      ...emptyLedgerV2(),
      place: "训练馆",
      time: "傍晚",
      direction: directionText,
    },
    initialLedger: {
      ...emptyLedgerV2(),
      place: "训练馆",
      time: "傍晚",
    },
    scenes: [
      {
        id: "opening",
        paragraphs: ["开场。"],
        ledger: {
          ...emptyLedgerV2(),
          place: "训练馆",
          time: "傍晚",
        },
      },
      {
        id: "turn-1",
        paragraphs: ["她往前一步。"],
        action: "",
        direction: directionText,
        ledger: {
          ...emptyLedgerV2(),
          place: "训练馆",
          time: "傍晚",
          direction: directionText,
        },
      },
    ],
    ended: false,
    createdAt: now,
    updatedAt: now,
  });
  if (
    directionSession.ledger.direction !== directionText ||
    directionSession.scenes[1]?.direction !== directionText
  ) {
    fail("场景指导没有随会话账本/场景一起解析");
  }
  const directionRoundTrip = parseSession(
    JSON.parse(JSON.stringify(directionSession)),
  );
  if (
    directionRoundTrip.ledger.direction !== directionText ||
    directionRoundTrip.scenes[1]?.direction !== directionText
  ) {
    fail("场景指导在存档往返后丢了");
  }

  // 重新载入存档后，下一个普通回合仍沿用同场指导。
  const afterReloadTurn = await generateTurnV2({
    bible,
    ledger: cloneLedgerV2(directionRoundTrip.ledger),
    recent: [],
    input: "我站着没动。",
  });
  if (afterReloadTurn.ledger.direction !== directionText) {
    fail("重新载入存档后场景指导没有继续生效");
  }

  // 撤回时的输入还原：动作和指导都放回输入框，旧场景/快进仍为空。
  if (
    restoreTurnInput({ action: "", direction: directionText }) !==
      `导演：${directionText}` ||
    restoreTurnInput({
      action: "我走到垫子边，没接话。",
      direction: directionText,
    }) !== `我走到垫子边，没接话。\n导演：${directionText}` ||
    restoreTurnInput({ action: "我站着没动。" }) !== "我站着没动。" ||
    restoreTurnInput({}) !== ""
  ) {
    fail("撤回时没有把主角动作/场景指导正确还原到输入框");
  }

  const legacyDirectionSession = parseSession({
    version: 2,
    bible,
    ledger: {
      ...emptyLedgerV2(),
      place: "训练馆",
      time: "傍晚",
    },
    scenes: [
      {
        id: "opening",
        paragraphs: ["开场。"],
        ledger: {
          ...emptyLedgerV2(),
          place: "训练馆",
          time: "傍晚",
        },
      },
      {
        id: "turn-1",
        paragraphs: ["她往前一步。"],
        action: "我站着没动。",
      },
    ],
    ended: false,
    createdAt: now,
    updatedAt: now,
  });
  if (
    legacyDirectionSession.ledger.direction !== undefined ||
    legacyDirectionSession.scenes[1]?.direction !== undefined
  ) {
    fail("旧存档被强行塞进了一个场景指导");
  }

  // 托管续写：空输入不是快进，也不伪造主角动作；沿用当前指导，
  // 导演可以按场面自然换场，但开托管本身不会强制换场。
  const autoDirection = "让她先把旧钥匙放到桌上，别催他回答。";
  const autoLedger: LedgerV2 = {
    ...emptyLedgerV2(),
    place: "档案室",
    time: "夜里",
    present: ["p1", "n1"],
    direction: autoDirection,
    stage: ["周雾：手还按在档案袋上"],
  };
  const autoResolved = resolveTurnInput({
    rawInput: "",
    ledgerDirection: autoDirection,
    auto: true,
  });
  if (
    !autoResolved.allowEmptyPlayer ||
    autoResolved.player !== "" ||
    autoResolved.direction !== autoDirection
  ) {
    fail("托管续写没有沿用当前指导，或把空输入当成了空回合");
  }
  const autoDirectorOutput: DirectorOutput = {
    present: ["p1", "n1"],
    place: "走廊",
    time: "半小时后",
    cue: [],
    clock: [],
    offstage: [],
  };
  const autoDirectorInput = {
    bible,
    ledger: autoLedger,
    recent: [],
    input: "",
    advance: false,
    auto: true,
    direction: autoDirection,
  };
  if (
    applyDirectorGuards(autoDirectorOutput, autoDirectorInput).place !== "走廊"
  ) {
    fail("托管续写的自然换场被同场守卫打回去了");
  }
  if (
    applyDirectorGuards(autoDirectorOutput, {
      ...autoDirectorInput,
      auto: false,
    }).place !== "档案室"
  ) {
    fail("普通空指导回合不该允许换场");
  }

  // 托管自然换场仍走普通场景边界：指导在换场后失效，不跟着新场走。
  const autoMoveInput = {
    bible,
    ledger: autoLedger,
    recent: [],
    input: "",
    auto: true,
  };
  const autoMoveResolution = resolveBeat(
    autoMoveInput,
    autoDirectorOutput,
    {},
  );
  if (!autoMoveResolution.moved) {
    fail("托管里的自然换场没有被识别为移动");
  }
  const autoMovedLedger = buildNextLedger(
    autoMoveInput,
    autoDirectorOutput,
    { paragraphs: ["托管换到了走廊。"], hint: "", ending: null },
    autoMoveResolution,
    buildStage(autoMoveInput, autoDirectorOutput, autoMoveResolution),
  );
  if (autoMovedLedger.direction !== undefined) {
    fail("托管自然换场后场景指导没有按普通场景边界清掉");
  }

  // 导演/人物/执笔都收到托管说明；空输入不能再被当成「只给了场景指导」。
  // 托管续写里主角也由人物阶段完整扮演，但只能在场景指导、玩家最近一次
  // 立场和已结算事实之内行动。
  const autoDirectorUser = buildDirectorMessages(autoDirectorInput)[1]?.content;
  if (
    typeof autoDirectorUser !== "string" ||
    !autoDirectorUser.includes("【托管续写") ||
    !autoDirectorUser.includes("主角也由人物阶段完整扮演") ||
    !autoDirectorUser.includes("【本场场景指导")
  ) {
    fail("导演提示没有把托管续写和当前指导一起交底");
  }
  const autoDirectorSystem = buildDirectorMessages(autoDirectorInput)[0]?.content;
  if (
    typeof autoDirectorSystem !== "string" ||
    !autoDirectorSystem.includes("托管续写里的主角") ||
    autoDirectorSystem.includes("玩家控制的主角不新增动作")
  ) {
    fail("托管导演的系统提示仍把主角挡在场外");
  }
  const autoCharacterUser = buildCharacterMessages({
    bible,
    ledger: autoLedger,
    recent: [],
    input: "",
    character: n1,
    protagonist: bible.characters[0] ?? null,
    cue: "",
    clock: [],
    place: "档案室",
    time: "夜里",
    direction: autoDirection,
    auto: true,
  })[1]?.content;
  if (
    typeof autoCharacterUser !== "string" ||
    !autoCharacterUser.includes("托管续写") ||
    autoCharacterUser.includes("只给了场景指导")
  ) {
    fail("人物提示没有区分托管续写和只给指导的空回合");
  }
  const autoProtagonistUser = buildCharacterMessages({
    bible,
    ledger: autoLedger,
    recent: [],
    input: "",
    character: bible.characters[0]!,
    protagonist: bible.characters[0] ?? null,
    cue: "",
    clock: [],
    place: "档案室",
    time: "夜里",
    direction: autoDirection,
    auto: true,
    autoProtagonist: true,
    playerAnchor: "我摇头，往后退了半步：「我不签。」",
  });
  if (
    typeof autoProtagonistUser[0]?.content !== "string" ||
    !autoProtagonistUser[0].content.includes("你临时扮演主角") ||
    autoProtagonistUser[0].content.includes("不许写主角的动作") ||
    typeof autoProtagonistUser[1]?.content !== "string" ||
    !autoProtagonistUser[1].content.includes("【主角最近一次明确的立场") ||
    !autoProtagonistUser[1].content.includes("我不签") ||
    !autoProtagonistUser[1].content.includes("托管续写")
  ) {
    fail("托管主角没有拿到完整扮演权限和玩家立场约束");
  }
  const autoWriterUser = buildWriterMessages({
    bible,
    ledger: autoLedger,
    recent: [],
    input: "",
    advance: false,
    director: autoDirectorOutput,
    thoughts: stageThoughts,
    present: ["p1", "n1"],
    direction: autoDirection,
    auto: true,
  })[1]?.content;
  if (
    typeof autoWriterUser !== "string" ||
    !autoWriterUser.includes("【托管续写】") ||
    !autoWriterUser.includes("主角由人物阶段完整扮演") ||
    autoWriterUser.includes("只给了场景指导")
  ) {
    fail("执笔提示没有区分托管续写和只给指导的空回合");
  }
  const autoWriterSystem = buildWriterMessages({
    bible,
    ledger: autoLedger,
    recent: [],
    input: "",
    advance: false,
    director: autoDirectorOutput,
    thoughts: stageThoughts,
    present: ["p1", "n1"],
    direction: autoDirection,
    auto: true,
  })[0]?.content;
  if (
    typeof autoWriterSystem !== "string" ||
    !autoWriterSystem.includes("主角由 AI 扮演") ||
    !autoWriterSystem.includes("主角是完整人物") ||
    autoWriterSystem.includes("托管续写里主角不新增动作") ||
    autoWriterSystem.includes("玩家这一句是主角这一拍唯一主动做过的事")
  ) {
    fail("托管执笔的系统提示仍把主角锁成不行动");
  }

  // 连续三拍：主角和 NPC 都由人物阶段扮演，主角动作标成 AI 来源；
  // 玩家最近一次明确拒绝仍然有效，不强制换场，也不把 AI 动作写回 action。
  const autoStance = "我摇头，往后退了半步：「我不签。」";
  const autoScenes: GameSession["scenes"] = [
    { id: "opening", paragraphs: ["开场。"], ledger: cloneLedgerV2(autoLedger) },
    {
      id: "turn-1",
      paragraphs: ["她看着他，没有催。"],
      action: autoStance,
      ledger: cloneLedgerV2(autoLedger),
    },
  ];
  const autoAnchor = selectPlayerAnchor(autoScenes, "", false);
  if (
    autoAnchor.source !== "history" ||
    autoAnchor.text !== autoStance ||
    resolvePlayerAnchor("", false, autoAnchor.text) !== autoStance
  ) {
    fail("托管续写没有沿用玩家最近一次明确立场");
  }
  let autoTurnLedger = cloneLedgerV2(autoLedger);
  const autoParagraphs: string[] = [];
  let protagonistActed = 0;
  for (let index = 0; index < 3; index += 1) {
    const result = await generateTurnV2({
      bible,
      ledger: autoTurnLedger,
      recent: autoScenes.slice(-3).map((scene) => scene.paragraphs),
      input: "",
      auto: true,
      playerAnchor: autoAnchor.text,
    });
    const protagonistBeat = result.thoughts.p1;
    if (protagonistBeat === undefined || protagonistBeat.origin !== "ai") {
      fail("托管续写没有让主角作为完整人物行动，或没有标成 AI 来源");
    }
    if (
      protagonistBeat.action.trim() !== "" ||
      protagonistBeat.line.trim() !== ""
    ) {
      protagonistActed += 1;
    }
    if (result.thoughts.n1 === undefined) {
      fail("托管续写没有让在场人物自己行动");
    }
    if (result.ledger.direction !== autoDirection) {
      fail("托管续写吞掉了当前场景指导");
    }
    if (result.ledger.place !== autoLedger.place) {
      fail("离线托管的每一拍都被强制换了场");
    }
    if (result.ledger.minds.p1 === undefined) {
      fail("托管主角的记忆没有写回账本");
    }
    const position = result.ledger.stage.find((entry) =>
      entry.startsWith("玩家位置："),
    );
    if (position === undefined) {
      fail("托管主角结束时的可见位置没有写回 stage");
    }
    const text = result.paragraphs.join("\n");
    if (!text.includes(bible.characters[0]!.name)) {
      fail("托管正文里仍然看不到主角");
    }
    if (text.includes("我不签")) {
      fail("托管续写把主角的拒绝改写成新的动作或台词");
    }
    autoParagraphs.push(text);
    autoScenes.push({
      id: `turn-${autoScenes.length}`,
      paragraphs: result.paragraphs,
      auto: true,
      thoughts: result.thoughts,
      ledger: cloneLedgerV2(result.ledger),
    });
    autoTurnLedger = result.ledger;
  }
  if (new Set(autoParagraphs).size !== autoParagraphs.length) {
    fail("连续托管没有产出不同的几拍");
  }
  if (protagonistActed < 2) {
    fail("连续托管里主角没有真的参与场面");
  }
  if (autoScenes.filter((scene) => scene.auto === true).length !== 3) {
    fail("托管场景没有带 auto 标记");
  }
  if (restoreTurnInput(autoScenes[autoScenes.length - 1]!) !== "") {
    fail("托管场景撤回时被还原成了一段不存在的主角输入");
  }
  const autoSession = parseSession({
    version: 2,
    bible,
    ledger: autoTurnLedger,
    initialLedger: cloneLedgerV2(autoLedger),
    scenes: autoScenes,
    ended: false,
    createdAt: now,
    updatedAt: now,
  });
  if (
    autoSession.scenes.filter((scene) => scene.auto === true).length !== 3 ||
    autoSession.scenes.some(
      (scene) => scene.auto === true && scene.action !== undefined,
    )
  ) {
    fail("托管场景的 auto/action 标记不对");
  }
  if (
    autoSession.scenes
      .slice(2)
      .some((scene) => scene.thoughts?.p1?.origin !== "ai")
  ) {
    fail("托管主角的 AI 来源没有随场景存档");
  }
  const autoRoundTrip = parseSession(JSON.parse(JSON.stringify(autoSession)));
  if (
    autoRoundTrip.scenes.filter((scene) => scene.auto === true).length !== 3 ||
    autoRoundTrip.scenes.slice(2).some(
      (scene) => scene.thoughts?.p1?.origin !== "ai",
    )
  ) {
    fail("托管标记或 AI 来源在存档往返后丢了");
  }
  // 接管后的下一拍立即回到玩家权威：不跑主角人物调用，也不把 AI 记忆
  // 当成新的玩家输入。
  const manualAfter = await generateTurnV2({
    bible,
    ledger: autoTurnLedger,
    recent: autoScenes.slice(-3).map((scene) => scene.paragraphs),
    input: "我坐下，把杯子推回去。",
    auto: false,
    playerAnchor: autoAnchor.text,
  });
  if (manualAfter.thoughts.p1 !== undefined) {
    fail("接管后的手动回合仍给主角跑了人物调用");
  }
  if (manualAfter.thoughts.n1 === undefined) {
    fail("接管后的手动回合丢了 NPC 人物调用");
  }
  if (
    buildWriterMessages({
      bible,
      ledger: autoTurnLedger,
      recent: [],
      input: "我坐下，把杯子推回去。",
      advance: false,
      director: autoDirectorOutput,
      thoughts: manualAfter.thoughts,
      present: ["p1", "n1"],
      auto: false,
    })[0]?.content !== WRITER_SYSTEM_PROMPT
  ) {
    fail("接管后的手动执笔没有回到原来的玩家权威规则");
  }
  if (directionSession.scenes[1]?.auto !== undefined) {
    fail("旧场景被强行标成了托管");
  }

  // AI 主角的物质动作也要落到同一套结算和 stage 归属里：她拿起的钥匙
  // 下一拍仍在玩家这边；但来源标成 AI，不写成玩家原文。
  const autoBeatLedger = { ...autoLedger, stage: [] };
  const autoBeatDirector: DirectorOutput = {
    present: ["p1", "n1"],
    place: "档案室",
    time: "夜里",
    cue: [],
    clock: [],
    offstage: [],
  };
  const autoBeatThoughts: Record<string, MindBeat> = {
    p1: {
      mood: "先把东西攥稳",
      want: "让对面先开口",
      action: "我拿起桌上的钥匙",
      line: "",
      silent: "",
      did: "",
      origin: "ai",
      memory: {
        mood: "先把东西攥稳",
        view: ["她还在等他先开口"],
        knows: [],
        owes: [],
        state: [],
        wanted: ["听她解释"],
        whereabouts: "站在档案室门口，手里拿着钥匙",
        lastSeen: 0,
      },
    },
  };
  const autoBeatInput = {
    bible,
    ledger: autoBeatLedger,
    input: "",
    auto: true,
  };
  const autoBeatResolution = resolveBeat(
    autoBeatInput,
    autoBeatDirector,
    autoBeatThoughts,
  );
  if (
    autoBeatResolution.player.origin !== "ai" ||
    !autoBeatResolution.player.position.includes("钥匙") ||
    autoBeatResolution.thoughts.p1?.action !== "我拿起桌上的钥匙"
  ) {
    fail("托管主角的物质动作没有按 AI 来源结算");
  }
  const autoBeatStage = buildStage(
    autoBeatInput,
    autoBeatDirector,
    autoBeatResolution,
  );
  if (objectCustody(autoBeatStage, "钥匙") !== "player") {
    fail("托管主角拿着的钥匙没有保持玩家归属");
  }

  // 兜底正文也要包含托管主角；手动兜底仍然不替玩家补动作。
  const autoFallbackThoughts: Record<string, MindBeat> = {
    ...autoBeatThoughts,
    n1: {
      mood: "",
      want: "",
      action: "把档案袋往桌里推了推",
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
        whereabouts: "站在桌后",
        lastSeen: 0,
      },
    },
  };
  const autoFallbackInput = {
    bible,
    ledger: autoBeatLedger,
    recent: [],
    input: "",
    advance: false,
    director: autoBeatDirector,
    thoughts: autoFallbackThoughts,
    present: ["p1", "n1"],
    settledStage: false,
    auto: true,
  };
  const autoFallback = fallbackWriter(autoFallbackInput);
  if (
    !autoFallback.paragraphs.join("").includes("拿起桌上的钥匙") ||
    !autoFallback.paragraphs.join("").includes(bible.characters[0]!.name)
  ) {
    fail("托管兜底正文又只剩对面人物");
  }
  const manualFallback = fallbackWriter({ ...autoFallbackInput, auto: false });
  if (manualFallback.paragraphs.join("").includes("拿起桌上的钥匙")) {
    fail("手动兜底替玩家补了动作");
  }

  const longDirection = "导".repeat(SESSION_LIMITS.directionChars + 20);
  const cappedLedger = parseLedgerV2(
    { ...emptyLedgerV2(), direction: longDirection },
    bible,
  );
  if (cappedLedger.direction?.length !== SESSION_LIMITS.directionChars) {
    fail("场景指导没有沿用既有的长度上限");
  }
}

void main();
