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

function syntheticEndedSession(): GameSession {
  const ledger = syntheticLedger();
  const texts = [
    ["她先到了，把包放在门边。", "走廊里只亮着一盏灯。"],
    ["林岸把钥匙拿出来，没有递过去。", "周雾看着他的手。"],
    ["「你终于来了。」她说。", "她伸手去提包带子。"],
    ["林岸把钥匙往前递了一点。", "她悬着的手仍未落下。", "这一拍停在她提包带子的动作上。"],
  ];
  const scenes = texts.map((paragraphs, index) => ({
    id: index === 0 ? "opening" : `turn-${index}`,
    paragraphs,
    ...(index === 0
      ? {}
      : {
          action:
            index === 1
              ? "我把钥匙拿出来。"
              : index === 2
                ? "「你终于来了。」"
                : "我没接话，手还伸着。",
          ledger: cloneLedgerV2(ledger),
        }),
  }));
  const session: GameSession = {
    version: 2,
    bible,
    ledger,
    initialLedger: cloneLedgerV2(ledger),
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

  // 3) 旧 ended 存档：只忽略结束标记，其余原样原地继续。
  const ended = syntheticEndedSession();
  if (ended.ended) {
    fail("旧 ended:true 存档载入后仍然结束");
  }
  if (ended.endingReason !== undefined) {
    fail("旧 endingReason 没有在载入时忽略");
  }
  if (ended.scenes.length !== 4) {
    fail(`场景数丢失：${ended.scenes.length}`);
  }
  if (ended.scenes[3]?.action !== "我没接话，手还伸着。") {
    fail("最后一场玩家动作丢失");
  }
  if (ended.scenes[0]?.paragraphs[0] !== "她先到了，把包放在门边。") {
    fail("开场原文丢失");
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

  // 4) 载入后正常再过一回合，再按载入路径读回：仍不结束、旧场景仍在。
  const next = await generateTurnV2({
    bible: ended.bible,
    ledger: ended.ledger,
    recent: [ended.scenes[2].paragraphs, ended.scenes[3].paragraphs],
    input: "我先不递了，把钥匙收回口袋。",
  });
  const nextSession: GameSession = {
    ...ended,
    ledger: next.ledger,
    scenes: [
      ...ended.scenes,
      {
        id: `turn-${ended.scenes.length}`,
        paragraphs: next.paragraphs,
        ledger: cloneLedgerV2(next.ledger),
        action: "我先不递了，把钥匙收回口袋。",
      },
    ],
    ended: next.ending !== null,
    ...(next.ending === null ? {} : { endingReason: next.ending }),
    updatedAt: now,
  };
  const reloaded = parseSession(nextSession);
  if (reloaded.ended || reloaded.endingReason !== undefined) {
    fail("继续一回合后重新载入又结束了");
  }
  if (reloaded.scenes.length !== 5) {
    fail(`继续后场景数不对：${reloaded.scenes.length}`);
  }
  if (reloaded.scenes[3]?.paragraphs[2] !== "这一拍停在她提包带子的动作上。") {
    fail("继续后旧场景原文丢失");
  }

  console.log(
    "PASS: 模型 ending 被结构压掉；ended 旧存档原地继续，场景/账本/交接/人物/世界保留。",
  );
}

void main();
