/**
 * 无 key 三段式冒烟：强制 mock 上游，跑开场 + 3 回合。
 * 断言导演/人物/执笔三段都跑过、v2 账本结构正确、主角不进人物调用、
 * hint 不超过 90 字、正文没有复读变体。
 */
import { generateOpening } from "../../../lib/llm/generate";
import { generateTurnV2 } from "../../../lib/llm/agents/turn";
import { parseCharacterOutput } from "../../../lib/llm/agents/character";
import { findEchoKind } from "../../../lib/llm/agents/echo";
import {
  cloneLedgerV2,
  emptyLedgerV2,
  parseMind,
  parseSession,
  type GameSession,
  type LedgerV2,
} from "../../../lib/session";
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

  const inputs = ["我把外套搭在椅背上：「你先说。」", "我往前半步：「名单在哪？」", "我没接话，只看着她。"];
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
  const legacyMind = parseMind({ remembers: ["旧事"] });
  if (legacyMind.knows[0] !== "旧事") {
    fail("旧存档的 remembers 没有并入 knows");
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
}

void main();
