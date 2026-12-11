/**
 * 玩家输入的两条通道：场景指导、主角在故事里的回应。
 *
 * 约定：
 * - 没有任何行首前缀时，整段输入仍是主角这一拍的动作，和旧行为一致；
 * - 「导演：」/「导演:」开头的行是写给这一场戏的排法，不是剧情里的话，
 *   也不是主角已经做过的动作；
 * - 「主角：」/「主角:」开头的行才是主角这一拍的动作/台词；
 * - 一个带前缀的块可以跨多行，下一行没有新前缀时接在同一块后面；
 * - 旧调用方/system 占位没有这两个前缀，仍按旧行为当普通输入，不改写。
 *
 * 这里只切分，不判断内容好坏；长度和空值仍由 API 层按既有上限校验。
 */

export type PlayerInputChannel = "player" | "direction";

export interface ParsedTurnInput {
  /** 主角这一拍写下的动作/台词；没有就是空字符串。 */
  player: string;
  /** 玩家写给这一场戏的指导；没有就是空字符串。 */
  direction: string;
  /** 输入里出现过明确的前缀（哪怕内容为空）。 */
  hasExplicitPrefix: boolean;
  /** 原始输入，已 trim。 */
  raw: string;
}

const PREFIX = /^\s*(导演|主角|director|player)\s*[：:]\s*(.*)$/i;

function channelOf(label: string): PlayerInputChannel {
  const key = label.trim().toLowerCase();
  return key === "导演" || key === "director" ? "direction" : "player";
}

/** 只做通道切分；保留原文换行，交给上层按既有上限裁剪。 */
export function parseTurnInput(raw: string | undefined): ParsedTurnInput {
  const text = (raw ?? "").trim();
  if (text === "") {
    return {
      player: "",
      direction: "",
      hasExplicitPrefix: false,
      raw: "",
    };
  }

  const lines = text.split(/\r?\n/);
  const blocks: Array<{ channel: PlayerInputChannel; lines: string[] }> = [];
  let current: { channel: PlayerInputChannel; lines: string[] } | null = null;
  let hasExplicitPrefix = false;

  for (const line of lines) {
    const match = line.match(PREFIX);
    if (match !== null) {
      hasExplicitPrefix = true;
      current = { channel: channelOf(match[1] ?? ""), lines: [] };
      const content = (match[2] ?? "").trim();
      if (content !== "") {
        current.lines.push(content);
      }
      blocks.push(current);
      continue;
    }
    // 没有前缀：默认是主角；已经进入某个前缀块时，算这一块的续行。
    if (current === null) {
      current = { channel: "player", lines: [] };
      blocks.push(current);
    }
    current.lines.push(line);
  }

  const join = (channel: PlayerInputChannel): string =>
    blocks
      .filter((block) => block.channel === channel)
      .map((block) => block.lines.join("\n").trim())
      .filter((block) => block !== "")
      .join("\n")
      .trim();

  return {
    player: join("player"),
    direction: join("direction"),
    hasExplicitPrefix,
    raw: text,
  };
}

/** 指导文本只做首尾清理；长度由调用方按 SESSION_LIMITS.directionChars 校验。 */
export function normalizeDirection(text: string | undefined): string {
  return (text ?? "").trim();
}

/**
 * 撤回一回合时，把这一回合写过的两条通道放回输入框。
 * 快进场景和旧场景可能只有 action 或什么都没有。
 */
export function restoreTurnInput(scene: {
  action?: string;
  direction?: string;
}): string {
  const action = (scene.action ?? "").trim();
  const direction = (scene.direction ?? "").trim();
  return [action, direction === "" ? "" : `导演：${direction}`]
    .filter((line) => line !== "")
    .join("\n");
}

export interface ResolvedTurnInput {
  /** 真正交给主角动作/锚点/结算的原文；只有 unprefixed 或「主角：」部分。 */
  player: string;
  /** 这一拍实际生效的场景指导：新指导优先，否则用账本里留着的旧指导。 */
  direction: string;
  /** 这一拍新写下的指导；没有就是空字符串。 */
  newDirection: string;
  /** 这一拍没有主角动作，但有新指导，允许走普通同场一拍。 */
  allowEmptyPlayer: boolean;
}

/**
 * 合并本次输入、请求里的 direction 字段和账本里继承的指导。
 * 快进/换场时调用方会传入 advance:true，这里直接清空指导，
 * 避免旧指导被带进新场景，也避免快进被当成一次新的主角表态。
 */
export function resolveTurnInput(params: {
  rawInput: string | undefined;
  explicitDirection?: string | undefined;
  ledgerDirection?: string | undefined;
  advance?: boolean;
  /** 托管续写：没有玩家动作，但仍沿用当前这一场的指导。 */
  auto?: boolean;
}): ResolvedTurnInput {
  const parsed = parseTurnInput(params.rawInput);
  const explicit = normalizeDirection(params.explicitDirection);
  const newDirection = parsed.direction !== "" ? parsed.direction : explicit;
  const advance = params.advance === true;
  const auto = params.auto === true;
  const direction = advance
    ? ""
    : newDirection !== ""
      ? newDirection
      : normalizeDirection(params.ledgerDirection);
  return {
    player: parsed.player,
    direction,
    newDirection,
    allowEmptyPlayer: auto || newDirection !== "",
  };
}
