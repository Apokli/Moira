import {
  formatAdviceTarget,
  parseAdvice,
  resolveAdviceTarget,
  type Advice,
  type AdviceTarget,
} from "@/lib/advice";
import type { WorldBible } from "@/lib/world";

interface RawSuggestion {
  target: string;
  quote: string;
  why: string;
  proposal: string;
}

/**
 * 把玩家已有的内容接在模板句前面；内容为空时只用模板句。
 * 结果保证不为空、且不超过字段上限。
 */
function compose(value: string, suffix: string, limit: number): string {
  const trimmed = value.trim();
  // 模板可能以逗号/分号/中点开头；判断重复时忽略这个前缀。
  const bare = suffix.replace(/^[，,；;、·\s]+/, "");
  if (trimmed === "") {
    return bare.slice(0, limit);
  }
  // 已经写过这条模板就原样返回，避免连点两次出现「A。A。」。
  if (trimmed.endsWith(bare)) {
    return trimmed.slice(0, limit);
  }
  // 玩家原句已经以标点收尾时，不再叠加模板前的逗号/分号。
  const adjusted = /[。！？!?；;，,、]$/.test(trimmed) ? bare : suffix;
  const room = limit - adjusted.length;
  if (room <= 0) {
    return trimmed.slice(0, limit);
  }
  return `${trimmed.slice(0, room)}${adjusted}`.slice(0, limit);
}

/**
 * 玩家已经点过一次时，字段末尾就是上一轮的模板句。
 * 找出它并剥掉，下一轮才能换另一条模板，而不是把同一句再拼一遍。
 */
function previousTemplate(
  target: AdviceTarget,
  value: string,
): { base: string; start: number } {
  const trimmed = value.trim();
  if (trimmed === "") {
    return { base: value, start: 0 };
  }
  const bare = templatesFor(target, "");
  for (let index = 0; index < bare.length; index += 1) {
    const suffix = bare[index].proposal;
    if (suffix !== "" && trimmed.endsWith(suffix)) {
      return {
        base: trimmed.slice(0, -suffix.length),
        start: (index + 1) % bare.length,
      };
    }
  }
  return { base: value, start: 0 };
}

/** 同一个 target 的两个确定性模板；focus 时给两条，正常给第一条。 */
function templatesFor(
  target: AdviceTarget,
  value: string,
): Array<{ why: string; proposal: string }> {
  switch (target.kind) {
    case "firstScene":
      return [
        {
          why: "第一个场景缺一个立刻发生的动作，观众需要先看到有人动手。",
          proposal: compose(value, "然后，有人先推开了门。", 300),
        },
        {
          why: "把镜头往前推一步，让选择发生在第一段里。",
          proposal: compose(value, "门在这时先开了，他必须决定进不进去。", 300),
        },
      ];
    case "oneline":
      return [
        {
          why: "一句话设定里还缺一个挡住他的东西，补上才有戏。",
          proposal: compose(value, "，可这一次，退路已经被他自己堵死了。", 200),
        },
        {
          why: "把阻力写得再具体一点，读者才知道他为什么难。",
          proposal: compose(value, "，而唯一能帮他的人正等着他先低头。", 200),
        },
      ];
    case "worldName":
      return [
        {
          why: "名字最好能暗示这个世界里最贵的东西。",
          proposal: compose(value, "·回声之外", 40),
        },
        {
          why: "让名字带一点代价，比中性的地名更有用。",
          proposal: compose(value, "·未还之夜", 40),
        },
      ];
    case "worldRule":
      return [
        {
          why: "规则要能反复约束行动，最好带上明确的代价。",
          proposal: compose(value, "，违背的人会失去一段记忆。", 80),
        },
        {
          why: "把规则写成一条禁令，后面每一场戏都能用到。",
          proposal: compose(value, "，任何人都不能在午夜之后说出真名。", 80),
        },
      ];
    case "character":
      switch (target.field) {
        case "wants":
          return [
            {
              why: "「想要什么」要能在这一场戏里被看见，给个期限。",
              proposal: compose(value, "，而且必须在今晚之前拿到手。", 120),
            },
            {
              why: "让他想要的东西跟另一个人直接冲突。",
              proposal: compose(
                value,
                "，偏偏这样东西已经在另一个人手里。",
                120,
              ),
            },
          ];
        case "fears":
          return [
            {
              why: "害怕的东西要能解释他为什么不去要。",
              proposal: compose(value, "；可他更怕别人看出这一点。", 120),
            },
            {
              why: "把害怕落到一个具体的人身上，冲突才有对象。",
              proposal: compose(
                value,
                "，尤其怕那个人当面把它说破。",
                120,
              ),
            },
          ];
        case "knows":
          return [
            {
              why: "信息差决定张力；让他知道一件不能说的事。",
              proposal: compose(
                value,
                "；他还知道那件事是谁做的，却一直没说。",
                120,
              ),
            },
            {
              why: "误以为的事比知道的事更能推着人行动。",
              proposal: compose(
                value,
                "；他误以为对方早就知道，其实对方什么都不知道。",
                120,
              ),
            },
          ];
        case "savesEffort":
          return [
            {
              why: "省力的习惯最好会让他付出代价。",
              proposal: compose(value, "；这个习惯迟早会让他错过一次机会。", 120),
            },
            {
              why: "把一个抽象性格换成一个可重复的小动作。",
              proposal: compose(
                value,
                "；每次犹豫之前，他都会先把袖口折两折。",
                120,
              ),
            },
          ];
        case "body":
          return [
            {
              why: "外形只写会反复用到的细节，别写全套肖像。",
              proposal: compose(value, "；左手小指少了一截。", 120),
            },
            {
              why: "让身体细节参与行动，而不是停在描写里。",
              proposal: compose(
                value,
                "；走路时总把重心压在右边，跑起来会慢半拍。",
                120,
              ),
            },
          ];
        case "identity":
          return [
            {
              why: "身份要能直接解释他为什么出现在第一个场景里。",
              proposal: compose(value, "；他靠替人守夜换一点钱。", 60),
            },
            {
              why: "把身份和他的欲望接上，人物才不是一个标签。",
              proposal: compose(
                value,
                "；这份差事是他唯一能接近那个人的理由。",
                60,
              ),
            },
          ];
      }
    case "relationship":
      return target.field === "tension"
        ? [
            {
              why: "关系要有最不能说破的那句话，张力才立得住。",
              proposal: compose(
                value,
                "；两个人都知道，谁先提起谁就输。",
                120,
              ),
            },
            {
              why: "把张力落到一次具体的让步上。",
              proposal: compose(
                value,
                "；上一次见面，其中一个人先转过身去。",
                120,
              ),
            },
          ]
        : [
            {
              why: "「谁欠谁」要具体到钱、秘密、恩情或一条命。",
              proposal: compose(value, "；他欠对方一条命，至今没还。", 120),
            },
            {
              why: "让亏欠有一个可以计算的数目。",
              proposal: compose(
                value,
                "；这笔钱他记了很多年，连利息都算清了。",
                120,
              ),
            },
          ];
  }
}

function suggestionFor(
  target: AdviceTarget,
  bible: WorldBible,
  variant: number,
  base?: string,
): RawSuggestion | null {
  const field = resolveAdviceTarget(target, bible);
  if (!field) {
    return null;
  }
  const templates = templatesFor(target, base ?? field.value);
  const template = templates[Math.min(variant, templates.length - 1)];
  return {
    target: formatAdviceTarget(target),
    quote: field.value.trim().slice(0, 40),
    why: template.why,
    proposal: template.proposal,
  };
}

/**
 * 离线示范建议：同一个 bible 永远得到同一组建议。
 * 按固定优先级挑最多 3 个 target；有 focus 时只针对该字段给 2 条。
 */
export function buildMockAdvice(
  bible: WorldBible,
  focus?: AdviceTarget,
): Advice[] {
  const raw: RawSuggestion[] = [];

  if (focus) {
    const field = resolveAdviceTarget(focus, bible);
    const { base, start } = previousTemplate(focus, field?.value ?? "");
    for (const offset of [0, 1]) {
      const suggestion = suggestionFor(
        focus,
        bible,
        (start + offset) % 2,
        base,
      );
      if (suggestion) {
        raw.push(suggestion);
      }
    }
  } else {
    const priority: AdviceTarget[] = [
      { kind: "firstScene" },
      { kind: "oneline" },
    ];
    const firstCharacter = bible.characters[0];
    if (firstCharacter) {
      priority.push({
        kind: "character",
        characterId: firstCharacter.id,
        field: "wants",
      });
      priority.push({
        kind: "character",
        characterId: firstCharacter.id,
        field: "fears",
      });
    }
    const firstRelationship = bible.relationships.items[0];
    if (firstRelationship) {
      priority.push({
        kind: "relationship",
        relationshipId: firstRelationship.id,
        field: "tension",
      });
    }

    for (const target of priority) {
      if (raw.length >= 3) {
        break;
      }
      const field = resolveAdviceTarget(target, bible);
      if (!field) {
        continue;
      }
      const { base, start } = previousTemplate(target, field.value);
      const suggestion = suggestionFor(target, bible, start, base);
      if (suggestion) {
        raw.push(suggestion);
      }
    }
  }

  // 自己再过一遍 parseAdvice，保证 mock 走的是与真模型完全相同的校验路径。
  return parseAdvice({ suggestions: raw }, bible);
}
