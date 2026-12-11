import { NextResponse } from "next/server";

import { attemptsOf, LlmError, playerMessage } from "@/lib/llm/errors";
import { resolveProvider } from "@/lib/llm/provider";
import { generateTurnV2 } from "@/lib/llm/agents/turn";
import { resolvePlayerAnchor } from "@/lib/llm/agents/playerAnchor";
import { resolveTurnInput } from "@/lib/llm/agents/playerInput";
import {
  parseLedgerV2,
  PLAYER_ACTION_PREFIX,
  SESSION_LIMITS,
  type LedgerV2,
} from "@/lib/session";
import { parseWorldBible, type WorldBible } from "@/lib/world";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TURN_INVALID = "模型返回的数据不符合故事格式。";
const RECENT_INVALID = "这一回合的上下文格式不对，刷新页面再试。";
const INPUT_INVALID = `玩家这一回合写的内容必须是 ${SESSION_LIMITS.inputChars} 字以内的非空文本。`;

function json(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "";
}

/**
 * 旧页面/旧会话发来的 recent 可能超出当前上限；宽容截断，不因为超限拒掉玩家。
 * 只有结构不对（不是字符串数组）才算 400。
 */
function parseRecent(raw: unknown): string[][] {
  if (!Array.isArray(raw)) {
    throw new Error(RECENT_INVALID);
  }

  const scenes: string[][] = [];
  for (const scene of raw) {
    if (!Array.isArray(scene)) {
      throw new Error(RECENT_INVALID);
    }
    const entries: string[] = [];
    for (const entry of scene) {
      if (typeof entry !== "string") {
        throw new Error(RECENT_INVALID);
      }
      entries.push(entry);
    }
    scenes.push(entries);
  }

  const picked = scenes.slice(-3).map((scene) => {
    const hasAction = scene[0]?.startsWith(PLAYER_ACTION_PREFIX) ?? false;
    const action = hasAction ? scene[0] : null;
    const paragraphs = (hasAction ? scene.slice(1) : scene).slice(
      -SESSION_LIMITS.turnParagraphs,
    );
    return action === null ? paragraphs : [action, ...paragraphs];
  });

  const charsOf = (scene: string[]): number =>
    scene.reduce((sum, paragraph) => sum + paragraph.length, 0);

  let total = picked.reduce((sum, scene) => sum + charsOf(scene), 0);
  while (picked.length > 1 && total > SESSION_LIMITS.recentChars) {
    total -= charsOf(picked[0]);
    picked.shift();
  }
  if (picked.length === 1 && total > SESSION_LIMITS.recentChars) {
    return [[picked[0].join("\n").slice(-SESSION_LIMITS.recentChars)]];
  }
  return picked;
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const provider = resolveProvider();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "请求体必须是 JSON。" }, 400);
  }

  if (typeof body !== "object" || body === null) {
    return json({ error: "请求体缺少 bible。" }, 400);
  }
  const record = body as Record<string, unknown>;
  if (!("bible" in record)) {
    return json({ error: "请求体缺少 bible。" }, 400);
  }

  if (record.advance !== undefined && typeof record.advance !== "boolean") {
    return json({ error: "advance 必须是布尔值。" }, 400);
  }
  const advance = record.advance === true;

  if (record.auto !== undefined && typeof record.auto !== "boolean") {
    return json({ error: "auto 必须是布尔值。" }, 400);
  }
  const auto = record.auto === true;
  if (auto && advance) {
    return json({ error: "auto 不能与 advance 同时使用。" }, 400);
  }
  if (auto) {
    // 托管续写不是玩家动作：不接受主角输入，也不接受新的场景指导。
    if (typeof record.input === "string" && record.input.trim() !== "") {
      return json({ error: "托管续写不能带主角动作。" }, 400);
    }
    if (
      typeof record.direction === "string" &&
      record.direction.trim() !== ""
    ) {
      return json(
        { error: "托管续写不接收新的场景指导；当前指导会继续生效。" },
        400,
      );
    }
  }
  const advanceNote = advance ? " advance=1" : auto ? " auto=1" : "";

  let bible: WorldBible;
  try {
    bible = parseWorldBible(record.bible);
  } catch (error) {
    const message = errorMessage(error);
    return json(
      {
        error: message.startsWith("世界数据校验失败")
          ? message
          : "世界数据校验失败：数据格式不正确。",
      },
      400,
    );
  }

  let ledger: LedgerV2;
  try {
    ledger = parseLedgerV2(record.ledger, bible);
  } catch (error) {
    const message = errorMessage(error);
    return json(
      {
        error: message.startsWith("会话数据校验失败")
          ? message
          : "会话数据校验失败：账本格式不正确。",
      },
      400,
    );
  }

  let recent: string[][];
  try {
    recent = parseRecent(record.recent);
  } catch {
    return json({ error: RECENT_INVALID }, 400);
  }

  if (record.input !== undefined && typeof record.input !== "string") {
    return json({ error: INPUT_INVALID }, 400);
  }
  if (record.direction !== undefined && typeof record.direction !== "string") {
    return json({ error: "direction 必须是字符串。" }, 400);
  }

  // 输入先拆成三条通道：主角动作、场景指导、系统占位。
  // 只有主角动作能进入锚点、导演抽取和存档的 action；指导单独走场外上下文。
  const resolved = resolveTurnInput({
    rawInput: typeof record.input === "string" ? record.input : "",
    explicitDirection:
      typeof record.direction === "string" ? record.direction : undefined,
    ledgerDirection: ledger.direction,
    advance,
    auto,
  });
  // 快进和托管续写从来不带主角动作；旧调用方若同时发了 input，也按旧行为忽略。
  const input = advance || auto ? "" : resolved.player;
  if (!advance && !auto) {
    if (
      input.length > SESSION_LIMITS.inputChars ||
      resolved.newDirection.length > SESSION_LIMITS.directionChars
    ) {
      return json({ error: INPUT_INVALID }, 400);
    }
    // 方向句只给指导、没有主角动作时，走普通同场一拍；不伪造动作，也不快进。
    if (input === "" && !resolved.allowEmptyPlayer) {
      return json({ error: INPUT_INVALID }, 400);
    }
  } else if (
    resolved.newDirection.length > SESSION_LIMITS.directionChars
  ) {
    return json({ error: INPUT_INVALID }, 400);
  }

  if (
    record.playerAnchor !== undefined &&
    typeof record.playerAnchor !== "string"
  ) {
    return json({ error: "playerAnchor 必须是字符串。" }, 400);
  }
  // 当前明确输入最优先；旧调用方没有 playerAnchor 时只影响快进/空继续。
  const playerAnchor = resolvePlayerAnchor(
    input,
    advance,
    typeof record.playerAnchor === "string" ? record.playerAnchor : undefined,
  ).slice(0, SESSION_LIMITS.inputChars);

  try {
    const result = await generateTurnV2({
      bible,
      ledger,
      recent,
      input,
      advance,
      auto,
      playerAnchor,
      direction: resolved.direction,
    });
    console.info(
      `[api/turn] v2 provider=${result.provider} status=200 attempts=${result.attempts} minds=${Object.keys(result.thoughts).length} failures=${result.failures.length} ms=${result.timings.total} director=${result.timings.director} mindsMs=${result.timings.minds} writer=${result.timings.writer}${advanceNote}`,
    );
    return json(result, 200);
  } catch (error) {
    const duration = Date.now() - startedAt;

    if (error instanceof LlmError) {
      console.info(
        `[api/turn] provider=${provider} status=${error.status} reason=llm attempts=${attemptsOf(error)} ms=${duration}${advanceNote}`,
      );
      return json({ error: playerMessage(error) }, error.status);
    }

    if (errorMessage(error).startsWith("会话数据校验失败")) {
      const detail = errorMessage(error).slice(0, 200);
      console.info(
        `[api/turn] provider=${provider} status=502 reason=invalid-turn attempts=${attemptsOf(error)} detail=${detail} ms=${duration}${advanceNote}`,
      );
      return json({ error: TURN_INVALID }, 502);
    }

    console.info(
      `[api/turn] provider=${provider} status=500 reason=unexpected attempts=${attemptsOf(error)} ms=${duration}${advanceNote}`,
    );
    return json({ error: "写下一回合时出错，请稍后再试。" }, 500);
  }
}
