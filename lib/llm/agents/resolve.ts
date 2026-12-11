import { SESSION_LIMITS, type LedgerV2 } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import type {
  BeatStep,
  DirectorOutput,
  MindBeat,
  PendingHandoff,
  PlayerChange,
  PlayerFacts,
  SettledHandoff,
} from "@/lib/llm/agents/types";
import { pickProtagonist } from "@/lib/llm/agents/shared";
import {
  dependsOnHeld,
  emptyPlayerFacts,
  normalizeForMatch,
  objectCustody,
  objectKey,
  relocation,
  sameObject,
  STAGE_PLAYER_CARRY,
  stripQuotes,
  trimFact,
  visibleDid,
  type DroppedBeatAction,
  type ObjectCustody,
  type ResolvedBeat,
} from "@/lib/llm/agents/stageState";

function previousFact(stage: string[], name: string): string {
  const prefix = `${name}：`;
  const item = stage.find((entry) => entry.startsWith(prefix));
  return item === undefined ? "" : trimFact(item.slice(prefix.length));
}

/** 玩家这一句明确动过的东西；只用来判「谁先占了这件东西」。 */
function playerObjectFacts(player: ResolvedBeat["player"]): string[] {
  return player.changes
    .map((change) => trimFact(change.fact))
    .filter((fact) => fact !== "");
}

function joinTexts(items: string[]): string {
  return items.map(trimFact).filter((item) => item !== "").join("；");
}

/** 候选动作能不能算这一拍已经做完、看得见的公开结果。 */
function actionProblem(
  action: string,
  protectedObjects: string[],
): DroppedBeatAction["reason"] | "" {
  const text = action.trim();
  if (text === "") {
    return "";
  }
  if (!visibleDid(text)) {
    return "not-visible";
  }
  if (
    protectedObjects.some((object) => dependsOnHeld(text, object))
  ) {
    return "player-conflict";
  }
  return "";
}

/** 找出这一步对应的、还没确认的交接；只有指定的接收人能确认。 */
function receiptFor(
  handoffs: SettledHandoff[],
  id: string,
  receives: string,
): SettledHandoff | undefined {
  return handoffs.find(
    (entry) =>
      entry.recipient === id &&
      !entry.ambiguous &&
      !entry.confirmed &&
      sameObject(entry.object, receives),
  );
}

/**
 * 交接物件的泛称能对上多件不同东西时才算歧义；同一件东西被写成两条事实
 * 只算一件。其中恰好有一件精确同名，就把那件当成玩家说清的目标。
 */
function ambiguousMatches(matches: string[], object: string): boolean {
  const key = objectKey(object);
  if (matches.some((item) => objectKey(item) === key)) {
    return false;
  }
  return new Set(matches.map((item) => objectKey(item))).size > 1;
}

/** 上一拍玩家随身带着的逐件事实；用来在泛称交接前先排除歧义。 */
function carriedItems(stage: string[]): string[] {
  const items: string[] = [];
  for (const entry of stage) {
    if (!entry.startsWith(STAGE_PLAYER_CARRY)) {
      continue;
    }
    for (const part of entry.slice(STAGE_PLAYER_CARRY.length).split("；")) {
      const item = trimFact(part);
      if (
        item !== "" &&
        !items.some(
          (existing) =>
            normalizeForMatch(existing) === normalizeForMatch(item),
        )
      ) {
        items.push(item);
      }
    }
  }
  return items;
}

/** stage 事实 + 这一句显式变化，合起来看这件东西现在归谁。 */
function custodyFor(
  stage: string[],
  player: PlayerFacts,
  object: string,
): ObjectCustody {
  const changes = player.changes.filter((change) =>
    sameObject(change.fact, object),
  );
  const carries = changes.filter((change) => change.kind === "carry");
  if (carries.length > 0) {
    return new Set(carries.map((change) => objectKey(change.fact))).size > 1
      ? "ambiguous"
      : "player";
  }
  if (changes.some((change) => change.kind === "prop")) {
    return "elsewhere";
  }
  return objectCustody(stage, object);
}

/**
 * 上一拍留下的、还没被接过的交接。换场、接收人不在场、东西已知在别处，
 * 或玩家这一句又对同一件东西做了新的动作/递出/收回时，就不再带进来。
 * stage 里没有这件东西的事实时，已记录的递出本身就是它还在玩家这边的证据。
 */
function survivingPendingOffers(
  ledger: LedgerV2,
  present: string[],
  moved: boolean,
  player: PlayerFacts,
): PendingHandoff[] {
  if (moved) {
    return [];
  }
  const handoffs = player.handoffs ?? [];
  const withdrawals = player.withdrawals ?? [];
  const changes = player.changes.map((change) => change.fact);
  return (ledger.pendingHandoffs ?? [])
    .filter((entry) => entry.ambiguous !== true)
    .filter((entry) => present.includes(entry.recipient))
    .filter((entry) => {
      const custody = objectCustody(ledger.stage, entry.object);
      return custody === "player" || custody === "unknown";
    })
    .filter(
      (entry) =>
        !handoffs.some((handoff) => sameObject(handoff.object, entry.object)),
    )
    .filter(
      (entry) =>
        !withdrawals.some((withdrawal) =>
          sameObject(withdrawal.object, entry.object),
        ),
    )
    .filter(
      (entry) =>
        !changes.some((change) => sameObject(change, entry.object)),
    );
}

/**
 * 这一拍人物能看到的有效递出：上一拍留下的待接交接，去掉换场和这一句的收回。
 * 人物阶段和结算共用这一份，避免提示里还挂着已经收回的钥匙。
 */
export function pendingOffersFor(
  input: { ledger: LedgerV2; advance?: boolean },
  director: DirectorOutput,
): PendingHandoff[] {
  return survivingPendingOffers(
    input.ledger,
    director.present,
    relocation(input, director),
    director.player ?? emptyPlayerFacts(),
  );
}

function carriedPending(
  ledger: LedgerV2,
  present: string[],
  moved: boolean,
  player: PlayerFacts,
): SettledHandoff[] {
  return survivingPendingOffers(ledger, present, moved, player).map((entry) => ({
    ...entry,
    confirmed: false,
  }));
}

/**
 * 把导演抽出的「玩家把东西递给谁」落到具体人物 id；主角和不存在的人不接。
 * 这一步只负责登记候选交接，真正易手要等人物阶段出现匹配的 receives。
 * 玩家带着不止一件能对上泛称的东西时，交接保留为候选但永不确认。
 */
function resolveHandoffs(
  bible: WorldBible,
  protagonistId: string | null,
  present: string[],
  ledger: LedgerV2,
  player: ResolvedBeat["player"],
): SettledHandoff[] {
  const result: SettledHandoff[] = [];
  const carried = carriedItems(ledger.stage);
  for (const handoff of player.handoffs ?? []) {
    const character = bible.characters.find(
      (item) => item.id === handoff.recipient || item.name === handoff.recipient,
    );
    if (
      character === undefined ||
      character.id === protagonistId ||
      !present.includes(character.id)
    ) {
      continue;
    }
    if (
      result.some(
        (entry) =>
          entry.recipient === character.id &&
          entry.fact === handoff.fact &&
          entry.object === handoff.object,
      )
    ) {
      continue;
    }
    const custody = custodyFor(ledger.stage, player, handoff.object);
    // 已知在别人手里或已经被放下时，不能靠一句递出把它悄悄改成玩家持有。
    if (custody === "elsewhere") {
      continue;
    }
    // 同一句里又收回的递出不算还悬着的 offer。
    if (
      (player.withdrawals ?? []).some((withdrawal) =>
        sameObject(withdrawal.object, handoff.object),
      )
    ) {
      continue;
    }
    const matches: string[] = [];
    for (const item of [
      ...carried,
      ...player.changes.map((change) => change.fact),
    ]) {
      if (
        sameObject(item, handoff.object) &&
        !matches.some(
          (existing) =>
            normalizeForMatch(existing) === normalizeForMatch(item),
        )
      ) {
        matches.push(item);
      }
    }
    result.push({
      fact: handoff.fact,
      object: handoff.object,
      recipient: character.id,
      recipientName: character.name,
      ...(custody === "ambiguous" || ambiguousMatches(matches, handoff.object)
        ? { ambiguous: true }
        : {}),
      confirmed: false,
    });
  }
  return result;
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
    /** 托管续写：主角也由人物阶段扮演，结算时按 AI 来源处理。 */
    auto?: boolean;
  },
  director: DirectorOutput,
  thoughts: Record<string, MindBeat>,
): ResolvedBeat {
  const protagonist = pickProtagonist(input.bible);
  const moved = relocation(input, director);
  // 玩家状态只认导演阶段带原文依据的抽取；没有就沿用上一拍，不靠动词表猜。
  const player = director.player ?? emptyPlayerFacts();
  const currentHandoffs = resolveHandoffs(
    input.bible,
    protagonist?.id ?? null,
    director.present,
    input.ledger,
    player,
  );
  // 上一拍留下的待接交接和这一拍的新递出合并；真正易手仍只认 receives。
  const handoffs: SettledHandoff[] = [];
  for (const handoff of [
    ...carriedPending(input.ledger, director.present, moved, player),
    ...currentHandoffs,
  ]) {
    if (
      handoffs.some(
        (entry) =>
          entry.recipient === handoff.recipient &&
          sameObject(entry.object, handoff.object),
      )
    ) {
      continue;
    }
    handoffs.push(handoff);
  }
  const playerObjects = playerObjectFacts(player);
  const unconfirmedObjects = (): string[] =>
    handoffs
      .filter((handoff) => !handoff.confirmed)
      .map((handoff) => handoff.object);

  const resolved: Record<string, MindBeat> = {};
  const dropped: DroppedBeatAction[] = [];
  const receipts = new Map<string, SettledHandoff[]>();

  for (const [id, thought] of Object.entries(thoughts)) {
    const character = input.bible.characters.find((item) => item.id === id);
    if (character === undefined) {
      resolved[id] = thought;
      continue;
    }
    const autoProtagonist =
      id === protagonist?.id &&
      input.auto === true &&
      thought.origin === "ai";
    if (id === protagonist?.id && !autoProtagonist) {
      // 手动回合主角只做玩家这一句写出的动作，不进入人物结算。
      resolved[id] = thought;
      continue;
    }

    const rawSteps = thought.steps ?? [];
    const committed: BeatStep[] = [];
    const receivedObjects = new Set<string>();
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
        const receives = trimFact(step.receives ?? "");
        const handoff = receiptFor(handoffs, id, receives);
        const isReceipt =
          handoff !== undefined &&
          step.action.trim() !== "" &&
          visibleDid(step.action);
        // 玩家递出的同一件东西，被指定的人接过时是配合，不是抢；还没接过时，
        // 要靠这件东西才能成立的动作让位；只是看、等、回应不在这里拦。
        const protectedObjects = autoProtagonist
          ? []
          : [...playerObjects, ...unconfirmedObjects()].filter(
              (object) =>
                ![...receivedObjects].some((received) =>
                  sameObject(object, received),
                ) &&
                !(isReceipt && sameObject(object, receives)),
            );
        const uses = trimFact(step.uses ?? "");
        const explicitConflict =
          (uses !== "" &&
            protectedObjects.some((object) => sameObject(object, uses))) ||
          (receives !== "" &&
            !isReceipt &&
            protectedObjects.some((object) => sameObject(object, receives)));
        const problem = explicitConflict
          ? "player-conflict"
          : actionProblem(step.action, protectedObjects);
        if (problem !== "") {
          pending = step;
          reason = problem;
          break;
        }
        committed.push({
          action: trimFact(step.action),
          line: step.line.trim(),
          boundary: false,
          ...(isReceipt && handoff !== undefined
            ? { receives: handoff.object }
            : {}),
          ...(uses === "" ? {} : { uses }),
        });
        if (isReceipt && handoff !== undefined) {
          handoff.confirmed = true;
          receivedObjects.add(handoff.object);
          const list = receipts.get(id) ?? [];
          list.push(handoff);
          receipts.set(id, list);
        }
      }
    } else {
      // 旧输出/单步输出：沿用 action / did 的旧契约，line 照旧算说过。
      const rawAction = thought.action.trim();
      const rawDid = thought.did.trim();
      const didVisible = rawDid !== "" && visibleDid(rawDid);
      const actionVisible = rawAction !== "" && visibleDid(rawAction);
      const action = didVisible
        ? rawDid
        : actionVisible
          ? rawAction
          : "";
      const candidate = didVisible
        ? rawDid
        : actionVisible
          ? rawAction
          : rawDid || rawAction;
      const receives = trimFact(thought.receives ?? "");
      const handoff =
        receives === "" || action === ""
          ? undefined
          : receiptFor(handoffs, id, receives);
      const isReceipt = handoff !== undefined && visibleDid(action);
      const protectedObjects = autoProtagonist
        ? []
        : [...playerObjects, ...unconfirmedObjects()].filter(
            (object) =>
              !(isReceipt && sameObject(object, receives)),
          );
      const uses = trimFact(thought.uses ?? "");
      const explicitConflict =
        (uses !== "" &&
          protectedObjects.some((object) => sameObject(object, uses))) ||
        (receives !== "" &&
          !isReceipt &&
          protectedObjects.some((object) => sameObject(object, receives)));
      const problem = explicitConflict
        ? "player-conflict"
        : actionProblem(candidate, protectedObjects);
      if (problem !== "") {
        reason = problem;
        pending = { action: candidate, line: "", boundary: false };
      }
      const line = thought.line.trim();
      if (line !== "") {
        committed.push({ action: "", line, boundary: false });
      }
      if (problem === "") {
        if (action !== "") {
          committed.unshift({
            action: trimFact(action),
            line: "",
            boundary: false,
            ...(isReceipt && handoff !== undefined
              ? { receives: handoff.object }
              : {}),
            ...(uses === "" ? {} : { uses }),
          });
        }
        if (isReceipt && handoff !== undefined) {
          handoff.confirmed = true;
          receivedObjects.add(handoff.object);
          const list = receipts.get(id) ?? [];
          list.push(handoff);
          receipts.set(id, list);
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

    // 已经确认接过的交接，把持有人事实同时写进她这一拍的记忆和可见状态，
    // 下一拍不用靠正文猜东西在谁手里。
    const received = receipts.get(id) ?? [];
    if (received.length > 0) {
      const holders = received.map((entry) => `手里拿着${entry.object}`);
      where = trimFact(
        [where, ...holders.filter((fact) => !where.includes(fact))]
          .filter((fact) => fact !== "")
          .join("；"),
      ).slice(0, SESSION_LIMITS.whereabouts);
    }

    // 有步骤被拒/截断时，模型新写的 state / knows / owes 可能是在描述那件
    // 没发生的事，又没有可靠的字段能逐条对应到已结算步骤；保守沿用上一拍
    // 的事实栏。mood / view / wanted 是私密态度，继续用这一拍的新值。
    const previousMind = input.ledger.minds[id];
    const baseMemory: MindBeat["memory"] = {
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
    const memory: MindBeat["memory"] =
      received.length === 0
        ? baseMemory
        : {
            ...baseMemory,
            state: [
              ...received.map((entry) => `手里拿着${entry.object}`),
              ...baseMemory.state.filter(
                (entry) =>
                  !received.some((item) => sameObject(entry, item.object)),
              ),
            ].slice(0, SESSION_LIMITS.mindState),
          };

    const resolvedThought: MindBeat = {
      ...thought,
      action: committedActions,
      line: committedLines,
      did: committedActions,
      ...(rawSteps.length > 0 ? { steps: committed } : {}),
      memory,
    };
    if (
      resolvedThought.receives !== undefined &&
      !received.some((entry) =>
        sameObject(entry.object, resolvedThought.receives ?? ""),
      )
    ) {
      delete resolvedThought.receives;
    }
    if (reason !== "") {
      delete resolvedThought.uses;
    }
    resolved[id] = resolvedThought;
  }

  const pending: PendingHandoff[] = moved
    ? []
    : handoffs
        .filter(
          (handoff) => !handoff.confirmed && handoff.ambiguous !== true,
        )
        .slice(0, SESSION_LIMITS.pendingHandoffs)
        .map(({ confirmed: _confirmed, ...handoff }) => handoff);

  // stage 里没有这件东西、也没有别的归属事实时，这次有原文支撑的递出
  // 本身就是玩家带着它的证据：补一条最小的「随身」事实，让人物提示、
  // 结算和执笔看到同一个归属；不写它具体放在哪里。
  const seededChanges: PlayerChange[] = [];
  for (const handoff of handoffs) {
    if (handoff.confirmed || handoff.ambiguous) {
      continue;
    }
    if (objectCustody(input.ledger.stage, handoff.object) !== "unknown") {
      continue;
    }
    if (
      player.changes.some((change) =>
        sameObject(change.fact, handoff.object),
      ) ||
      seededChanges.some((change) =>
        sameObject(change.fact, handoff.object),
      )
    ) {
      continue;
    }
    seededChanges.push({ kind: "carry", fact: handoff.object });
  }
  const effectivePlayer =
    seededChanges.length === 0
      ? player
      : { ...player, changes: [...player.changes, ...seededChanges] };
  // 托管续写里主角的动作来自人物阶段，不是导演从玩家原文抽出的变化。
  // 把她这一拍结束时的可见状态写进玩家位置，下一拍和道具归属都从同一份
  // 已结算事实接着走；origin 明确标成 AI，执笔不会把它当成玩家原文。
  const autoThought = protagonist === null ? undefined : resolved[protagonist.id];
  const withAutoPlayer =
    input.auto === true && autoThought?.origin === "ai"
      ? (() => {
          const where = stripQuotes(autoThought.memory.whereabouts).trim();
          const acted = stripQuotes(autoThought.action ?? "").trim();
          const position = where !== "" ? where : acted;
          return {
            ...effectivePlayer,
            ...(position === "" ? {} : { position }),
            origin: "ai" as const,
          };
        })()
      : effectivePlayer;
  return {
    moved,
    player: withAutoPlayer,
    thoughts: resolved,
    dropped,
    handoffs,
    pending,
  };
}
