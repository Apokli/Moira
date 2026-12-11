import type { LedgerV2 } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import type {
  BeatStep,
  DirectorOutput,
  MindBeat,
} from "@/lib/llm/agents/types";
import { pickProtagonist } from "@/lib/llm/agents/shared";
import {
  emptyPlayerFacts,
  normalizeForMatch,
  objectHeadOf,
  relocation,
  stripQuotes,
  trimFact,
  visibleDid,
  type DroppedBeatAction,
  type ResolvedBeat,
} from "@/lib/llm/agents/stageState";

function previousFact(stage: string[], name: string): string {
  const prefix = `${name}：`;
  const item = stage.find((entry) => entry.startsWith(prefix));
  return item === undefined ? "" : trimFact(item.slice(prefix.length));
}

/** 玩家这一句明确动过的东西；只用来判「谁先占了这件东西」。 */
function playerObjectHeads(
  player: ResolvedBeat["player"],
): string[] {
  return player.changes
    .map((change) => objectHeadOf(change.fact))
    .filter((head) => head.length >= 2);
}

function joinTexts(items: string[]): string {
  return items.map(trimFact).filter((item) => item !== "").join("；");
}

/** 候选动作能不能算这一拍已经做完、看得见的公开结果。 */
function actionProblem(
  action: string,
  heads: string[],
): DroppedBeatAction["reason"] | "" {
  const text = action.trim();
  if (text === "") {
    return "";
  }
  if (!visibleDid(text)) {
    return "not-visible";
  }
  if (heads.some((head) => normalizeForMatch(text).includes(head))) {
    return "player-conflict";
  }
  return "";
}

/**
 * 人物输出是候选，不是事实。这里用简单的归属规则结算这一拍：
 * - line 说了就算说了；
 * - steps 按顺序走，碰到 boundary（需要玩家先选/先做/先答）就停，
 *   boundary 本身和它后面的推测步骤都不进正文和 state；
 * - action / did 只有写成做完、看得见的动作才算；
 * - 玩家这一句已经动了同一件东西时，人物的动作让位，保留上一拍状态；
 * - 换场/快进后不把旧场面的位置带过去。
 *
 * 拿不准的候选宁可丢掉，也不让它变成下一拍的事实。
 */
export function resolveBeat(
  input: {
    bible: WorldBible;
    ledger: LedgerV2;
    input: string;
    advance?: boolean;
  },
  director: DirectorOutput,
  thoughts: Record<string, MindBeat>,
): ResolvedBeat {
  const protagonist = pickProtagonist(input.bible);
  const moved = relocation(input, director);
  // 玩家状态只认导演阶段带原文依据的抽取；没有就沿用上一拍，不靠动词表猜。
  const player = director.player ?? emptyPlayerFacts();
  const heads = playerObjectHeads(player);

  const resolved: Record<string, MindBeat> = {};
  const dropped: DroppedBeatAction[] = [];

  for (const [id, thought] of Object.entries(thoughts)) {
    const character = input.bible.characters.find((item) => item.id === id);
    if (id === protagonist?.id || character === undefined) {
      resolved[id] = thought;
      continue;
    }

    const rawSteps = thought.steps ?? [];
    const committed: BeatStep[] = [];
    let pending: BeatStep | null = null;
    let reason: DroppedBeatAction["reason"] | "" = "";

    if (rawSteps.length > 0) {
      for (const step of rawSteps) {
        if (!step.action.trim() && !step.line.trim()) {
          continue;
        }
        if (step.boundary) {
          pending = step;
          reason = "pending-boundary";
          break;
        }
        const problem = actionProblem(step.action, heads);
        if (problem !== "") {
          pending = step;
          reason = problem;
          break;
        }
        committed.push({
          action: trimFact(step.action),
          line: step.line.trim(),
          boundary: false,
        });
      }
    } else {
      // 旧输出/单步输出：沿用 action / did 的旧契约，line 照旧算说过。
      const rawAction = thought.action.trim();
      const rawDid = thought.did.trim();
      const didVisible = rawDid !== "" && visibleDid(rawDid);
      const actionVisible = rawAction !== "" && visibleDid(rawAction);
      const candidate = didVisible
        ? rawDid
        : actionVisible
          ? rawAction
          : rawDid || rawAction;
      const problem = actionProblem(candidate, heads);
      if (problem !== "") {
        reason = problem;
        pending = { action: candidate, line: "", boundary: false };
      }
      const line = thought.line.trim();
      if (line !== "") {
        committed.push({ action: "", line, boundary: false });
      }
      if (problem === "") {
        const action = didVisible
          ? rawDid
          : actionVisible
            ? rawAction
            : "";
        if (action !== "") {
          committed.unshift({
            action: trimFact(action),
            line: "",
            boundary: false,
          });
        }
      }
    }

    const committedActions = joinTexts(
      committed.map((step) => step.action),
    );
    const committedLines = committed
      .map((step) => step.line.trim())
      .filter((line) => line !== "")
      .join(" ");

    let where = stripQuotes(thought.memory.whereabouts);
    if (reason !== "") {
      const droppedText = trimFact(pending?.action || pending?.line || "");
      // 被拒的步骤之后，模型写的 whereabouts 可能只是把这一步换个说法。
      // 不采信它：只保留已结算的动作，没有已结算动作就沿用上一拍可见状态。
      where =
        committedActions !== ""
          ? committedActions
          : previousFact(input.ledger.stage, character.name);
      if (droppedText !== "") {
        dropped.push({ id, action: droppedText, reason });
      }
    }
    if (moved) {
      where = "";
    }

    // 有步骤被拒/截断时，模型新写的 state / knows / owes 可能是在描述那件
    // 没发生的事，又没有可靠的字段能逐条对应到已结算步骤；保守沿用上一拍
    // 的事实栏。mood / view / wanted 是私密态度，继续用这一拍的新值。
    const previousMind = input.ledger.minds[id];
    const memory: MindBeat["memory"] = {
      ...thought.memory,
      whereabouts: where,
      ...(reason === ""
        ? {}
        : {
            state: previousMind === undefined ? [] : [...previousMind.state],
            knows: previousMind === undefined ? [] : [...previousMind.knows],
            owes: previousMind === undefined ? [] : [...previousMind.owes],
          }),
    };

    resolved[id] = {
      ...thought,
      action: committedActions,
      line: committedLines,
      did: committedActions,
      ...(rawSteps.length > 0 ? { steps: committed } : {}),
      memory,
    };
  }

  return { moved, player, thoughts: resolved, dropped };
}
