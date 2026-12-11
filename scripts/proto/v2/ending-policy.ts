/**
 * 临时结局策略回归：模型即使返回 ending，普通 v2 回合也不能结束故事；
 * 已有 ended:true 的 v2 存档必须原地继续，场景、账本、待接交接和世界都不丢。
 *
 * 运行：npx --no-install tsx scripts/proto/v2/ending-policy.ts
 */
import {
  generateTurnV2,
  type TurnInputV2,
} from "../../../lib/llm/agents/turn";
import {
  parseWriterOutput,
  WRITER_SYSTEM_PROMPT,
} from "../../../lib/llm/agents/writer";
import {
  cloneLedgerV2,
  emptyLedgerV2,
  parseSession,
  type GameSession,
  type LedgerV2,
} from "../../../lib/session";
import type { WorldBible } from "../../../lib/world";
import { parseWorldBible } from "../../../lib/world";

process.env.MOIRA_LLM = "mock";

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

const now = "2026-12-11T14:00:00.000Z";
const bible: WorldBible = parseWorldBible({
  version: 1,
  id: "ending-policy",
  createdAt: now,
  updatedAt: now,
  oneline: "两个人在旧档案室门口交接一把钥匙。",
  firstScene: "她把包带往肩上提了提，等他先开口。",
  world: {
    name: "旧档案楼",
    tone: "restrained",
    harshness: "relationships",
    rules: { items: ["夜里十点熄灯"] },
  },
  characters: [
    {
      id: "lin",
      name: "林岸",
      gender: "male",
      personality: "话少，先看再动。",
      looks: "旧外套。",
      abilities: "记得住每一张脸。",
      likes: "把事情弄清楚。",
      weaknesses: "怕被看穿。",
      secrets: "他认识这里。",
    },
    {
      id: "zhou",
      name: "周雾",
      gender: "female",
      personality: "说话直，心里有数。",
      looks: "长发，袖口卷到手肘。",
      abilities: "能听出话里的谎。",
      likes: "看谁先开口。",
      weaknesses: "怕被丢下。",
      secrets: "她拿走了名单。",
    },
  ],
  relationships: {
    items: [
      {
        id: "r1",
        fromId: "lin",
        toId: "zhou",
        kind: "old-acquaintance",
        tension: "两个人都装作第一次见。",
        debt: "",
      },
    ],
  },
});

function syntheticLedger(): LedgerV2 {
  const ledger = emptyLedgerV2();
  ledger.place = "旧档案楼二层档案室门前";
  ledger.time = "夜里九点半";
  ledger.clockMinutes = 7;
  ledger.present = ["lin", "zhou"];
  ledger.stage = [
    "玩家随身：钥匙",
    "周雾：把滑到小臂的帆布包带子往肩上一提，眼睛没离开他",
  ];
  ledger.pendingHandoffs = [
    {
      fact: "把钥匙递给她",
      object: "钥匙",
      recipient: "zhou",
      recipientName: "周雾",
    },
  ];
  ledger.recap = ["钥匙还在林岸指间。", "周雾没有立刻接。"];
  ledger.clock = [{ when: "稍后", what: "楼道里的人开始收摊" }];
  ledger.minds = {
    zhou: {
      mood: "有点意外，但不想让他看出来。",
      view: ["他说话直，我一时没接住"],
      knows: ["他认识这里"],
      owes: [],
      state: ["还在旧档案楼二层档案室门前"],
      wanted: ["让他先说明钥匙的来历"],
      lastSeen: 7,
      whereabouts: "旧档案楼二层档案室门前",
    },
  };
  return ledger;
}

/** 旧 v2 存档：开场 + 60 回合，正好撞上旧实现的总回合硬停。 */
const SAVED_TURNS = 60;

function sceneSnapshot(index: number): LedgerV2 {
  const snapshot = cloneLedgerV2(syntheticLedger());
  // 每场快照留一个可辨认的值，用来证明续写没有改掉旧快照。
  snapshot.place = `第 ${index} 场结束时的位置`;
  snapshot.recap = [`第 ${index} 场留下的原话。`];
  return snapshot;
}

function syntheticEndedSession(): GameSession {
  const lastSnapshot = sceneSnapshot(SAVED_TURNS);
  const scenes = Array.from({ length: SAVED_TURNS + 1 }, (_, index) => ({
    id: index === 0 ? "opening" : `turn-${index}`,
    paragraphs:
      index === 0
        ? ["她先到了，把包放在门边。", "走廊里只亮着一盏灯。"]
        : [
            `第 ${index} 场的正文甲。`,
            `第 ${index} 场的正文乙。`,
            ...(index === SAVED_TURNS
              ? ["这一拍停在她提包带子的动作上。"]
              : []),
          ],
    ...(index === 0
      ? {}
      : {
          action: `第 ${index} 场玩家动作。`,
          ledger: sceneSnapshot(index),
        }),
  }));
  const session: GameSession = {
    version: 2,
    bible,
    ledger: cloneLedgerV2(lastSnapshot),
    initialLedger: cloneLedgerV2(lastSnapshot),
    scenes,
    ended: true,
    endingReason: "她悬着的手仍未落下，钥匙还在林岸指间，这一拍停在她提包带子的动作上。",
    createdAt: now,
    updatedAt: now,
  };
  return parseSession(session);
}

async function main(): Promise<void> {
  // 1) 模型边界：提示词明确继续写，模型仍给 ending 也只留下 null。
  if (!WRITER_SYSTEM_PROMPT.includes("故事暂时不允许结束")) {
    fail("执笔提示词没有要求继续写");
  }
  if (WRITER_SYSTEM_PROMPT.includes('"ending":{"reason"')) {
    fail("执笔提示词仍在示范 ending.reason");
  }
  const modelShaped = parseWriterOutput({
    paragraphs: ["她悬着的手仍未落下。", "钥匙还在林岸指间。"],
    hint: "她还没接。",
    ending: {
      reason: "她悬着的手仍未落下，钥匙还在林岸指间，这一拍停在她提包带子的动作上。",
    },
  });
  if (modelShaped.ending !== null) {
    fail(`模型返回的 ending 没有被压掉：${modelShaped.ending}`);
  }

  // 2) 普通 mock 回合沿用 response 结构，ending 恒为 null。
  const ledger = syntheticLedger();
  const turnInput: TurnInputV2 = {
    bible,
    ledger,
    recent: [["我没接话，手还伸着。"], ["她悬着的手仍未落下。"]],
    input: "我没接话，手还伸着。",
  };
  const turn = await generateTurnV2(turnInput);
  if (turn.ending !== null) {
    fail(`普通回合仍返回 ending：${turn.ending}`);
  }
  if (turn.provider !== "mock") {
    fail("回归应固定走 mock");
  }
  if (!("ending" in turn)) {
    fail("回合 response 丢失了 ending 字段（应为 null）");
  }

  // 3) 旧的 ended 长存档（开场 + 60 回合）：既不能因结束标记收起，也不能被旧总回合上限判坏。
  const ended = syntheticEndedSession();
  if (ended.ended) {
    fail("旧 ended:true 存档载入后仍然结束");
  }
  if (ended.endingReason !== undefined) {
    fail("旧 endingReason 没有在载入时忽略");
  }
  if (ended.scenes.length !== SAVED_TURNS + 1) {
    fail(`长存档场景数丢失：${ended.scenes.length}`);
  }
  if (ended.scenes[SAVED_TURNS]?.action !== "第 60 场玩家动作。") {
    fail("最后一场玩家动作丢失");
  }
  if (ended.scenes[0]?.paragraphs[0] !== "她先到了，把包放在门边。") {
    fail("开场原文丢失");
  }
  if (ended.scenes[1]?.ledger?.place !== "第 1 场结束时的位置") {
    fail("旧场景快照丢失");
  }
  if (ended.ledger.stage.length !== 2) {
    fail("最后账本的 stage 丢失");
  }
  if (ended.ledger.pendingHandoffs?.[0]?.object !== "钥匙") {
    fail("待接交接丢失");
  }
  if (ended.ledger.minds.zhou?.wanted[0] !== "让他先说明钥匙的来历") {
    fail("人物状态丢失");
  }
  if (ended.bible.world.name !== "旧档案楼") {
    fail("世界设定丢失");
  }
  if (ended.version !== 2) {
    fail("会话版本被改动");
  }
  const originalScenes = JSON.stringify(ended.scenes);

  function continueSession(
    from: GameSession,
    turn: Awaited<ReturnType<typeof generateTurnV2>>,
    action: string,
  ): GameSession {
    return parseSession({
      ...from,
      ledger: turn.ledger,
      scenes: [
        ...from.scenes,
        {
          id: `turn-${from.scenes.length}`,
          paragraphs: turn.paragraphs,
          ledger: cloneLedgerV2(turn.ledger),
          action,
        },
      ],
      ended: turn.ending !== null,
      ...(turn.ending === null ? {} : { endingReason: turn.ending }),
      updatedAt: now,
    });
  }

  // 4) 续到第 61 回合（62 场）；旧 61 场的内容和逐场快照必须逐字保留。
  const turn61 = await generateTurnV2({
    bible: ended.bible,
    ledger: ended.ledger,
    recent: [
      ended.scenes[SAVED_TURNS - 1].paragraphs,
      ended.scenes[SAVED_TURNS].paragraphs,
    ],
    input: "第 61 回合，我先把钥匙收回口袋。",
  });
  const after61 = continueSession(
    ended,
    turn61,
    "第 61 回合，我先把钥匙收回口袋。",
  );
  if (after61.ended || after61.endingReason !== undefined) {
    fail("续到第 61 回合后又被标记结束");
  }
  if (after61.scenes.length !== SAVED_TURNS + 2) {
    fail(`续到第 61 回合后场景数不对：${after61.scenes.length}`);
  }
  if (JSON.stringify(after61.scenes.slice(0, SAVED_TURNS + 1)) !== originalScenes) {
    fail("续到第 61 回合后旧场景或快照被改动");
  }

  // 5) 再续到第 62 回合（63 场）并按载入路径读回。
  const turn62 = await generateTurnV2({
    bible: after61.bible,
    ledger: after61.ledger,
    recent: [
      after61.scenes[after61.scenes.length - 2].paragraphs,
      after61.scenes[after61.scenes.length - 1].paragraphs,
    ],
    input: "第 62 回合，我还是没接。",
  });
  const after62 = continueSession(after61, turn62, "第 62 回合，我还是没接。");
  if (after62.ended || after62.endingReason !== undefined) {
    fail("续到第 62 回合后又被标记结束");
  }
  if (after62.scenes.length !== SAVED_TURNS + 3) {
    fail(`续到第 62 回合后场景数不对：${after62.scenes.length}`);
  }
  if (JSON.stringify(after62.scenes.slice(0, SAVED_TURNS + 1)) !== originalScenes) {
    fail("续到第 62 回合后旧场景或快照被改动");
  }

  console.log(
    "PASS: 模型 ending 被结构压掉；ended 61 场旧存档原地续到 63 场，场景/快照/账本/交接/人物/世界保留。",
  );
}

void main();
