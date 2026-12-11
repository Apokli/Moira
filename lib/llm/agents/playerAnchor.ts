/**
 * 主角「最近一次明确表态」的来源选择。
 *
 * 只读玩家真正写下的文字，不从生成正文里倒推选择：
 * - 这一回合有明确输入时，当前输入优先；
 * - 快进、空继续、系统提示和旧存档里的空 action 都不算新表态；
 * - 没有当前输入时，沿着真实会话的 scenes 往前找最后一条玩家 action，
 *   可以越过最近三场，找回更早的立场。
 */
export interface PlayerSceneLike {
  /** 玩家这一回合写下的动作；开场、快进和旧存档可能没有。 */
  action?: string;
  /** 这一场是「快进到下一个场景」生成的。 */
  advance?: boolean;
}

export type PlayerAnchorSource = "current" | "history" | "none";

export interface PlayerAnchor {
  text: string;
  source: PlayerAnchorSource;
  /** 从 history 取到时，这是 scenes 里的下标；current / none 没有。 */
  sceneIndex?: number;
}

/** 旧调用方或系统层可能留下的占位文本；它们不是玩家表态。 */
const SYNTHETIC_INPUT =
  /^\s*(?:\【\s*(?:系统|system)[^】]*\】|\[\s*system[^\]]*\]|（\s*系统[^）]*）|system\s*:)/i;

/** 一条 action 是否能当作玩家真正写下的表态。 */
export function isDeliberatePlayerText(text: string | undefined): boolean {
  const value = (text ?? "").trim();
  if (value === "") {
    return false;
  }
  if (SYNTHETIC_INPUT.test(value)) {
    return false;
  }
  return true;
}

/**
 * 选出执笔要照着写的主角最近一次明确表态。
 * 当前明确输入永远赢过历史；没有当前输入时才回看真实会话。
 */
export function selectPlayerAnchor(
  scenes: readonly PlayerSceneLike[],
  input: string | undefined,
  advance = false,
): PlayerAnchor {
  if (!advance && isDeliberatePlayerText(input)) {
    return { text: (input ?? "").trim(), source: "current" };
  }

  for (let index = scenes.length - 1; index >= 0; index -= 1) {
    const scene = scenes[index];
    if (scene === undefined || scene.advance === true) {
      continue;
    }
    if (isDeliberatePlayerText(scene.action)) {
      return {
        text: (scene.action ?? "").trim(),
        source: "history",
        sceneIndex: index,
      };
    }
  }

  return { text: "", source: "none" };
}

/**
 * 服务端最终采用的锚点：当前明确输入最优先；否则用客户端传来的历史锚点。
 * 旧 API 调用方没有 playerAnchor 时自然退回当前输入或空。
 */
export function resolvePlayerAnchor(
  input: string | undefined,
  advance: boolean,
  playerAnchor: string | undefined,
): string {
  if (!advance && isDeliberatePlayerText(input)) {
    return (input ?? "").trim();
  }
  return isDeliberatePlayerText(playerAnchor)
    ? (playerAnchor ?? "").trim()
    : "";
}
