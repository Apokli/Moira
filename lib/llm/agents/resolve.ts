import type { LedgerV2 } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import type { DirectorOutput, MindBeat } from "@/lib/llm/agents/types";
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

/**
 * 人物输出是候选，不是事实。这里用简单的归属规则结算这一拍：
 * - line 说了就算说了；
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

    const line = thought.line.trim();
    const rawAction = thought.action.trim();
    const rawDid = thought.did.trim();
    const didVisible = rawDid !== "" && visibleDid(rawDid);
    const actionVisible = rawAction !== "" && visibleDid(rawAction);
    const candidate = didVisible ? rawDid : actionVisible ? rawAction : rawDid || rawAction;

    let reason: DroppedBeatAction["reason"] | "" = "";
    if (candidate !== "" && !visibleDid(candidate)) {
      reason = "not-visible";
    } else if (
      candidate !== "" &&
      heads.some((head) => normalizeForMatch(candidate).includes(head))
    ) {
      reason = "player-conflict";
    }

    let committedAction = "";
    let committedDid = "";
    let where = stripQuotes(thought.memory.whereabouts);
    if (reason === "") {
      committedAction = actionVisible ? rawAction : "";
      committedDid = didVisible ? rawDid : committedAction;
    } else {
      dropped.push({ id, action: candidate, reason });
      // 动作被否掉时，不把新 whereabouts 里可能重复的同一动作带过去。
      where = moved ? "" : previousFact(input.ledger.stage, character.name);
    }
    if (moved) {
      where = "";
    }

    resolved[id] = {
      ...thought,
      action: committedAction,
      line,
      did: committedDid,
      memory: { ...thought.memory, whereabouts: where },
    };
  }

  return { moved, player, thoughts: resolved, dropped };
}
