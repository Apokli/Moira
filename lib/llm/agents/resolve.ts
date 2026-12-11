import type { LedgerV2 } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import type {
  BeatStep,
  DirectorOutput,
  MindBeat,
} from "@/lib/llm/agents/types";
import { pickProtagonist } from "@/lib/llm/agents/shared";
import {
  extractPlayerFacts,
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
  const player = extractPlayerFacts(input.input);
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
      const marker = normalizeForMatch(droppedText);
      const speculative =
        marker.length >= 4 && normalizeForMatch(where).includes(marker);
      // 一步都没结算时退回上一拍的可见位置；前面已经有已结算步骤时，
      // 保留她自己写的结束位置，只清掉重复被否步骤的推测描述。
      if (speculative || committedActions === "") {
        where = previousFact(input.ledger.stage, character.name);
      }
      if (droppedText !== "") {
        dropped.push({ id, action: droppedText, reason });
      }
    }
    if (moved) {
      where = "";
    }

    resolved[id] = {
      ...thought,
      action: committedActions,
      line: committedLines,
      did: committedActions,
      ...(rawSteps.length > 0 ? { steps: committed } : {}),
      memory: { ...thought.memory, whereabouts: where },
    };
  }

  return { moved, player, thoughts: resolved, dropped };
}
