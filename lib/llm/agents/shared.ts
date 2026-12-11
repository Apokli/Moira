import type { ClockItem, LedgerV2, Mind } from "@/lib/session";
import {
  HARSHNESS_LABELS,
  RELATIONSHIP_KIND_LABELS,
  TONE_LABELS,
  type Character,
  type WorldBible,
} from "@/lib/world";

export const EMPTY = "（留空）";
export const RECENT_EMPTY = "（这是第一回合，没有更早的原文）";

export function value(text: string): string {
  return text.trim() === "" ? EMPTY : text.trim();
}

/** 创建向导约定：第一个人物是玩家控制的主角。 */
export function pickProtagonist(bible: WorldBible): Character | null {
  return bible.characters[0] ?? null;
}

export function pronounOf(character: Character): string {
  if (character.gender === "female") {
    return "她";
  }
  if (character.gender === "male") {
    return "他";
  }
  return "她/他（按名字写，别猜）";
}

export function genderLabel(gender: Character["gender"]): string {
  if (gender === "female") {
    return "女";
  }
  if (gender === "male") {
    return "男";
  }
  return "未写";
}

export function characterById(
  bible: WorldBible,
  id: string,
): Character | undefined {
  return bible.characters.find((character) => character.id === id);
}

export function nameOf(bible: WorldBible, id: string): string {
  return characterById(bible, id)?.name ?? id;
}

/** 执笔需要知道每个在场人物是谁、第三人称用什么，尤其别把主角的「我」认错人。 */
export function describeCast(
  bible: WorldBible,
  present: string[],
  protagonistId: string | null,
): string {
  if (present.length === 0) {
    return EMPTY;
  }
  return present
    .map((id) => {
      const character = characterById(bible, id);
      if (character === undefined) {
        return `- ${id}`;
      }
      const tag =
        id === protagonistId
          ? "（玩家控制的主角；玩家这一句里的「我」就是此人）"
          : "";
      return `- ${character.name}（id：${id}，${genderLabel(
        character.gender,
      )}，第三人称用「${pronounOf(character)}」）${tag}`;
    })
    .join("\n");
}

/** 一个人物的八栏；人物自己的调用只看这一份。 */
export function characterFieldLines(character: Character): string[] {
  return [
    `名字：${character.name}（id：${character.id}）`,
    `性别：${genderLabel(character.gender)}`,
    `性格：${value(character.personality)}`,
    `外貌：${value(character.looks)}`,
    `能力：${value(character.abilities)}`,
    `喜好：${value(character.likes)}`,
    `弱点：${value(character.weaknesses)}`,
    `秘密：${value(character.secrets)}`,
  ];
}

function worldRules(bible: WorldBible): string {
  const rules = bible.world.rules.items.filter((rule) => rule.trim() !== "");
  return rules.length === 0 ? EMPTY : rules.join("；");
}

/** 导演看整个世界。 */
export function describeWorld(bible: WorldBible): string {
  return [
    `一句话设定：${value(bible.oneline)}`,
    `第一个场景：${value(bible.firstScene)}`,
    `世界名字：${value(bible.world.name)}`,
    `基调：${bible.world.tone === "" ? EMPTY : TONE_LABELS[bible.world.tone]}`,
    `世界恶劣度：${
      bible.world.harshness === ""
        ? EMPTY
        : HARSHNESS_LABELS[bible.world.harshness]
    }`,
    `世界规则：${worldRules(bible)}`,
  ].join("\n");
}

/** 人物只看规则与和自己有关的关系，不看别人的性格与秘密。 */
export function describeWorldForCharacter(
  bible: WorldBible,
  character: Character,
): string {
  const relationships = bible.relationships.items
    .filter(
      (item) => item.fromId === character.id || item.toId === character.id,
    )
    .map((item) => {
      const otherId = item.fromId === character.id ? item.toId : item.fromId;
      const other = nameOf(bible, otherId);
      return `- 与 ${other}：${RELATIONSHIP_KIND_LABELS[item.kind]}；一句张力：${value(
        item.tension,
      )}；谁欠谁：${value(item.debt)}`;
    });

  return [
    `世界名字：${value(bible.world.name)}`,
    `基调：${bible.world.tone === "" ? EMPTY : TONE_LABELS[bible.world.tone]}`,
    `世界恶劣度：${
      bible.world.harshness === ""
        ? EMPTY
        : HARSHNESS_LABELS[bible.world.harshness]
    }`,
    `世界规则：${worldRules(bible)}`,
    "与你有关的关系：",
    ...(relationships.length === 0 ? [EMPTY] : relationships),
  ].join("\n");
}

export function describeRelationships(bible: WorldBible): string {
  if (bible.relationships.items.length === 0) {
    return EMPTY;
  }
  return bible.relationships.items
    .map((item) => {
      const from = nameOf(bible, item.fromId);
      const to = nameOf(bible, item.toId);
      return `- ${from} — ${RELATIONSHIP_KIND_LABELS[item.kind]} — ${to}；一句张力：${value(
        item.tension,
      )}；谁欠谁：${value(item.debt)}`;
    })
    .join("\n");
}

export function describeMind(mind: Mind, self = false): string {
  const list = (label: string, items: string[]): string[] =>
    items.length === 0 ? [`${label}：${EMPTY}`] : [`${label}：`, ...items.map((item) => `- ${item}`)];
  return [
    `上一拍的心情：${value(mind.mood)}`,
    ...list(self ? "她怎么看场上的人和自己" : "她怎么看主角", mind.view),
    ...list("她知道、会影响她行动的事", mind.knows),
    ...list("她欠谁的 / 谁欠她的", mind.owes),
    ...list("她自己的处境", mind.state),
    ...list("她下一步想要什么", mind.wanted),
    `外人看得见的处境：${value(mind.whereabouts)}`,
    `上次更新：第 ${mind.lastSeen} 分钟`,
  ].join("\n");
}

export function describeClock(clock: ClockItem[]): string {
  if (clock.length === 0) {
    return EMPTY;
  }
  return clock
    .map((item) => `- ${value(item.when)}：${value(item.what)}`)
    .join("\n");
}

/** 上一拍结束时的可见状态；给导演、人物、执笔共用，不包含任何人的心理。 */
export function describeStage(stage: string[]): string {
  if (stage.length === 0) {
    return EMPTY;
  }
  return stage.map((item) => `- ${item.trim()}`).join("\n");
}

export function recentText(recent: string[][]): string {
  if (recent.length === 0) {
    return RECENT_EMPTY;
  }
  return recent
    .map(
      (scene, index) =>
        `【最近第 ${index + 1} 场】（越靠后越近）\n${scene.join("\n")}`,
    )
    .join("\n\n");
}

export function playerSection(
  input: string,
  advance: boolean,
  auto = false,
): string {
  if (auto) {
    return [
      "【玩家这一拍】",
      "（玩家开启了托管续写，这一拍没有玩家写下的动作或台词。主角由 AI 按人物设定、玩家最近一次明确的立场和本场指导继续扮演；主角这一拍的动作/台词必须来自人物阶段已结算的输出，不是玩家原文，也不能凭空补。）",
    ].join("\n");
  }
  if (advance) {
    return [
      "【玩家按下了「快进到下一个场景」】",
      "玩家没有写动作。把当前这一场收尾，跳到下一个场景：换地点、换时间或两者都换。新场景开场就是已经在发生的事，不要写「过了一段时间」「几天后」。",
    ].join("\n");
  }
  if (input.trim() === "") {
    return [
      "【玩家这一句】",
      "（这一回合玩家没有写主角的动作或台词，只给了场景指导；不要替主角补动作、台词、决定，也不要把指导当成他说的话。）",
    ].join("\n");
  }
  return ["【玩家这一句】", input].join("\n");
}

/**
 * 玩家写给当前这一场戏的排法。它只给导演/人物/执笔当场外参考：
 * 不是剧情里的话，不是主角动作，也不是同意/拒绝/已经发生的事。
 */
export function directionSection(direction: string | undefined): string[] {
  const text = (direction ?? "").trim();
  if (text === "") {
    return [];
  }
  return [
    "",
    "【本场场景指导（玩家写给这一场戏的排法，不是剧情里的话）】",
    text,
  ];
}

export function previousSceneText(recent: string[][]): string {
  const last = recent.at(-1);
  return last === undefined || last.length === 0 ? EMPTY : last.join("\n");
}

export function presentIdsOf(ledger: LedgerV2, bible: WorldBible): string[] {
  const known = new Set(bible.characters.map((character) => character.id));
  const present = ledger.present.filter((id) => known.has(id));
  return present.length === 0
    ? bible.characters.map((character) => character.id)
    : present;
}
