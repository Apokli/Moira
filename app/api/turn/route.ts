import { NextResponse } from "next/server";

import { attemptsOf, LlmError, playerMessage } from "@/lib/llm/errors";
import { resolveProvider } from "@/lib/llm/provider";
import { generateTurn } from "@/lib/llm/turn";
import { parseLedger, SESSION_LIMITS } from "@/lib/session";
import { parseWorldBible, type WorldBible } from "@/lib/world";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TURN_INVALID = "模型返回的数据不符合故事格式。";
const RECENT_INVALID = "请求体 recent 格式不正确。";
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

function parseRecent(raw: unknown): string[][] {
  if (!Array.isArray(raw)) {
    throw new Error(RECENT_INVALID);
  }
  if (raw.length > 3) {
    throw new Error(RECENT_INVALID);
  }

  let total = 0;
  const scenes: string[][] = [];
  for (const scene of raw) {
    if (!Array.isArray(scene) || scene.length > SESSION_LIMITS.turnParagraphs) {
      throw new Error(RECENT_INVALID);
    }
    const paragraphs: string[] = [];
    for (const paragraph of scene) {
      if (typeof paragraph !== "string") {
        throw new Error(RECENT_INVALID);
      }
      total += paragraph.length;
      paragraphs.push(paragraph);
    }
    scenes.push(paragraphs);
  }

  if (total > SESSION_LIMITS.recentChars) {
    throw new Error(RECENT_INVALID);
  }
  return scenes;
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

  let ledger;
  try {
    ledger = parseLedger(record.ledger, bible);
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

  if (typeof record.input !== "string") {
    return json({ error: INPUT_INVALID }, 400);
  }
  const input = record.input.trim();
  if (input === "" || input.length > SESSION_LIMITS.inputChars) {
    return json({ error: INPUT_INVALID }, 400);
  }

  try {
    const result = await generateTurn({ bible, ledger, recent, input });
    console.info(
      `[api/turn] provider=${result.provider} status=200 attempts=${result.attempts} ms=${Date.now() - startedAt}`,
    );
    return json(result, 200);
  } catch (error) {
    const duration = Date.now() - startedAt;

    if (error instanceof LlmError) {
      console.info(
        `[api/turn] provider=${provider} status=${error.status} reason=llm attempts=${attemptsOf(error)} ms=${duration}`,
      );
      return json({ error: playerMessage(error) }, error.status);
    }

    if (errorMessage(error).startsWith("会话数据校验失败")) {
      const detail = errorMessage(error).slice(0, 200);
      console.info(
        `[api/turn] provider=${provider} status=502 reason=invalid-turn attempts=${attemptsOf(error)} detail=${detail} ms=${duration}`,
      );
      return json({ error: TURN_INVALID }, 502);
    }

    console.info(
      `[api/turn] provider=${provider} status=500 reason=unexpected attempts=${attemptsOf(error)} ms=${duration}`,
    );
    return json({ error: "写下一回合时出错，请稍后再试。" }, 500);
  }
}
