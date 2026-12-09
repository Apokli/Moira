import {
  formatAdviceTarget,
  listAdviceTargets,
  resolveAdviceTarget,
  type AdviceTarget,
} from "@/lib/advice";
import {
  describeBible,
  type ChatMessage,
} from "@/lib/llm/prompt";
import type { WorldBible } from "@/lib/world";

export const ADVICE_SYSTEM_PROMPT = [
  "你是一位帮人搭互动小说世界的编辑。你不写故事，你改设定。",
  "你只给建议，不替玩家做决定；玩家会挑一条直接写进某一个字段，所以每条建议必须落在一个具体字段上。",
  "建议必须与玩家已有的设定一致；不许另起一个故事、不许换掉已有的人物与前提。",
  "一个字段只回答一个问题：想要什么就只写想要（一句话，能在一场戏里被看见）；害怕什么就只写害怕。不要把别的字段的内容混进来，也不要一段里同时写想要和害怕。",
  "判断标准：",
  "1. 一句话设定要有「谁 + 想要什么 + 什么挡住他」，缺一样就补；",
  "2. 第一个场景要立刻产生一个动作或一个选择，不要交代背景；",
  "3. 「想要什么」要具体到能在一场戏里被看见；「害怕什么」要能解释他为什么不去要；",
  "4. 「知道什么」决定信息差，信息差决定张力；没有信息差的角色是道具；",
  "5. 关系要有「谁欠谁」—— 钱、秘密、恩情、一条命都算；",
  "6. 世界规则只写会反复用到、能约束行动的。",
  "输出格式（严格 JSON，无 Markdown，不要代码块，不要解释）：",
  '{"suggestions":[{"target":"...","quote":"...","why":"...","proposal":"..."}]}',
  "规则：",
  "- 通常给 3–5 条，按「改了之后对后面叙事影响最大」排序；用户指定单个字段时只给 1–2 条。",
  "- target 只能取用户消息里「可用 target」清单中的值，逐字照抄，不要改写、不要自创。",
  "- quote 必须逐字复制玩家在该字段里的原句；字段留空时写空字符串 \"\"。",
  "- proposal 是可直接替换进该字段的文字，长度不能超过该字段的上限；不许写「建议增加冲突」这类空话。",
  "- world.name 只写 2–8 个字的店名或地名，不要写句子、不要写解释、不要写世界规则。",
  "- 世界规则请用 world.rules[...] 这个 target（清单里给了「新增」位就往那里写），不要塞进别的字段。",
  "- 不要改玩家的语气。",
  "- 不要写未成年性内容、现实政治、真实伤害。",
].join("\n");

function targetLine(target: AdviceTarget, bible: WorldBible): string {
  const field = resolveAdviceTarget(target, bible);
  if (!field) {
    return `- ${formatAdviceTarget(target)}`;
  }
  return `- ${formatAdviceTarget(target)}　（${field.label}）`;
}

function currentValue(target: AdviceTarget, bible: WorldBible): string {
  const field = resolveAdviceTarget(target, bible);
  if (!field) {
    return "（这个字段已经不存在）";
  }
  if (field.value.trim() === "") {
    return "（留空）";
  }
  return field.value;
}

/**
 * 顾问的请求消息。target 清单由服务端按当前 bible 生成，
 * 模型只能照抄，解析器才不会一直丢弃它给出的建议。
 */
export function buildAdviceMessages(
  bible: WorldBible,
  focus?: AdviceTarget,
  direction?: string,
): ChatMessage[] {
  const targets = listAdviceTargets(bible);
  const wanted = direction?.trim() ?? "";
  const directionLines =
    wanted === ""
      ? []
      : [
          "",
          `作者想往这个方向写：${wanted}`,
          "- 以作者给的方向为骨架，但不得推翻已经写好的设定（世界名、基调、人物已写的内容、关系）；方向与已有内容冲突时，在方向的范围内靠近，不改已写内容。",
          "- 写得丰满、能直接用：人物要落到具体的欲望、恐惧、省力方式；世界要落到具体的规则、地点、冲突。",
          "- 不要写成说明书口吻，不要列举 A/B/C 选项，不要复述作者的原话。",
          "- 长度仍遵守这一格的上限。",
        ];

  if (focus) {
    const field = resolveAdviceTarget(focus, bible);
    const lines = [
      "这是玩家现在的设定：",
      describeBible(bible),
      "",
      "玩家只想重新考虑这一个字段：",
      `target：${formatAdviceTarget(focus)}`,
      `字段：${field?.label ?? formatAdviceTarget(focus)}`,
      `当前内容：${currentValue(focus, bible)}`,
      ...directionLines,
      "",
      "请只针对这个字段给 1–2 条建议，不要提到其他字段。",
    ];
    return [
      { role: "system", content: ADVICE_SYSTEM_PROMPT },
      { role: "user", content: lines.join("\n") },
    ];
  }

  const lines = [
    "这是玩家现在的设定：",
    describeBible(bible),
    ...directionLines,
    "",
    "可用 target（只能照抄下面每一行开头的字符串，不要增删字符）：",
    ...targets.map((target) => targetLine(target, bible)),
    "",
    "请给出 3–5 条建议。",
  ];

  return [
    { role: "system", content: ADVICE_SYSTEM_PROMPT },
    { role: "user", content: lines.join("\n") },
  ];
}
