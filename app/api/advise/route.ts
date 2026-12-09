import { NextResponse } from "next/server";

import {
  parseAdviceTarget,
  resolveAdviceTarget,
} from "@/lib/advice";
import { generateAdvice } from "@/lib/llm/advice-generate";
import { attemptsOf, LlmError, playerMessage } from "@/lib/llm/errors";
import { resolveProvider } from "@/lib/llm/provider";
import { isValidationError } from "@/lib/llm/retry";
import { parseWorldBible, type WorldBible } from "@/lib/world";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMPTY_ORIGIN = "先写一句话设定，再让 AI 看一眼。";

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

  let bible: WorldBible;
  try {
    bible = parseWorldBible((body as { bible: unknown }).bible, {
      allowIncomplete: true,
    });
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

  const rawDirection =
    "direction" in body ? (body as { direction?: unknown }).direction : undefined;
  const direction =
    typeof rawDirection === "string"
      ? rawDirection.trim().slice(0, 200) || undefined
      : undefined;

  const rawFocus = "focus" in body ? (body as { focus?: unknown }).focus : undefined;
  let focus = undefined;
  if (rawFocus !== undefined) {
    if (typeof rawFocus !== "string") {
      return json({ error: "focus 必须是合法的字段地址。" }, 400);
    }
    const parsed = parseAdviceTarget(rawFocus);
    if (!parsed || !resolveAdviceTarget(parsed, bible)) {
      return json({ error: "focus 必须是合法的字段地址。" }, 400);
    }
    focus = parsed;
  }

  // 有 focus 时允许起点为空：玩家可能想先让 AI 写第一句。
  if (
    rawFocus === undefined &&
    bible.oneline.trim() === "" &&
    bible.firstScene.trim() === ""
  ) {
    return json({ error: EMPTY_ORIGIN }, 400);
  }

  const duration = () => Date.now() - startedAt;

  try {
    const result = await generateAdvice(bible, focus, direction);
    console.info(
      `[api/advise] provider=${result.provider} status=200 attempts=${result.attempts} ms=${duration()}`,
    );
    return json(result, 200);
  } catch (error) {
    if (error instanceof LlmError) {
      console.info(
        `[api/advise] provider=${provider} status=${error.status} reason=llm attempts=${attemptsOf(error)} ms=${duration()}`,
      );
      return json({ error: playerMessage(error) }, error.status);
    }

    if (isValidationError(error)) {
      const detail = errorMessage(error).slice(0, 200);
      console.info(
        `[api/advise] provider=${provider} status=502 reason=invalid-advice attempts=${attemptsOf(error)} detail=${detail} ms=${duration()}`,
      );
      return json({ error: "模型没有给出可用的建议，请再试一次。" }, 502);
    }

    console.info(
      `[api/advise] provider=${provider} status=500 reason=unexpected attempts=${attemptsOf(error)} ms=${duration()}`,
    );
    return json({ error: "生成建议时出错，请稍后再试。" }, 500);
  }
}
