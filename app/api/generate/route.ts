import { NextResponse } from "next/server";

import { generateOpening } from "@/lib/llm/generate";
import { attemptsOf, LlmError, playerMessage } from "@/lib/llm/errors";
import { resolveProvider } from "@/lib/llm/provider";
import { parseWorldBible } from "@/lib/world";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STORY_INVALID = "模型返回的数据不符合故事格式。";

function json(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "";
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

  if (typeof body !== "object" || body === null || !("bible" in body)) {
    return json({ error: "请求体缺少 bible。" }, 400);
  }

  let bible;
  try {
    bible = parseWorldBible((body as { bible: unknown }).bible);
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

  try {
    const result = await generateOpening(bible);
    console.info(
      `[api/generate] provider=${result.provider} status=200 attempts=${result.attempts} ms=${Date.now() - startedAt}`,
    );
    return json(result, 200);
  } catch (error) {
    const duration = Date.now() - startedAt;

    if (error instanceof LlmError) {
      console.info(
        `[api/generate] provider=${provider} status=${error.status} reason=llm attempts=${attemptsOf(error)} ms=${duration}`,
      );
      return json({ error: playerMessage(error) }, error.status);
    }

    if (errorMessage(error).startsWith("会话数据校验失败")) {
      const detail = errorMessage(error).slice(0, 200);
      console.info(
        `[api/generate] provider=${provider} status=502 reason=invalid-opening attempts=${attemptsOf(error)} detail=${detail} ms=${duration}`,
      );
      return json({ error: STORY_INVALID }, 502);
    }

    console.info(
      `[api/generate] provider=${provider} status=500 reason=unexpected attempts=${attemptsOf(error)} ms=${duration}`,
    );
    return json({ error: "生成第一幕时出错，请稍后再试。" }, 500);
  }
}
