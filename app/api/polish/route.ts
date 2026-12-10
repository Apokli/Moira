import { NextResponse } from "next/server";

import {
  CHARACTER_FIELD_KEYS,
  CHARACTER_FIELD_LIMITS,
  isCharacterField,
  type CharacterField,
} from "@/lib/character-fields";
import { attemptsOf, LlmError, playerMessage } from "@/lib/llm/errors";
import { generatePolish } from "@/lib/llm/polish-generate";
import type { PolishCharacter } from "@/lib/llm/polish-prompt";
import { resolveProvider } from "@/lib/llm/provider";
import { isValidationError } from "@/lib/llm/retry";
import { WORLD_LIMITS, type Gender } from "@/lib/world";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMPTY_CHARACTER = "先写一点，再让 AI 补";
const EMPTY_RESULT = "模型没有给出可用的设定，请再试一次。";

function json(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(
  record: Record<string, unknown>,
  field: CharacterField,
): string {
  const value = record[field];
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().slice(0, CHARACTER_FIELD_LIMITS[field]);
}

function readGender(value: unknown): Gender {
  return value === "female" || value === "male" ? value : "";
}

function readFields(raw: unknown): CharacterField[] | null {
  if (raw === undefined) {
    return [...CHARACTER_FIELD_KEYS];
  }
  if (!Array.isArray(raw)) {
    return null;
  }
  if (raw.length === 0) {
    return [...CHARACTER_FIELD_KEYS];
  }
  const fields: CharacterField[] = [];
  for (const item of raw) {
    if (!isCharacterField(item)) {
      return null;
    }
    if (!fields.includes(item)) {
      fields.push(item);
    }
  }
  return fields;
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

  if (!isRecord(body) || !("character" in body)) {
    return json({ error: "请求体缺少 character。" }, 400);
  }
  const rawCharacter = body.character;
  if (!isRecord(rawCharacter)) {
    return json({ error: "character 必须是一个对象。" }, 400);
  }

  const name =
    typeof rawCharacter.name === "string"
      ? rawCharacter.name.trim().slice(0, WORLD_LIMITS.characterName)
      : "";
  const character: PolishCharacter = {
    name,
    gender: readGender(rawCharacter.gender),
    personality: readText(rawCharacter, "personality"),
    looks: readText(rawCharacter, "looks"),
    abilities: readText(rawCharacter, "abilities"),
    likes: readText(rawCharacter, "likes"),
    weaknesses: readText(rawCharacter, "weaknesses"),
    secrets: readText(rawCharacter, "secrets"),
  };

  if (
    character.name === "" &&
    CHARACTER_FIELD_KEYS.every((field) => character[field] === "")
  ) {
    return json({ error: EMPTY_CHARACTER }, 400);
  }

  const fields = readFields("fields" in body ? body.fields : undefined);
  if (fields === null) {
    return json({ error: "fields 里有不认识的字段名。" }, 400);
  }

  const rawDirection = "direction" in body ? body.direction : undefined;
  const direction =
    typeof rawDirection === "string"
      ? rawDirection.trim().slice(0, 200) || undefined
      : undefined;

  const duration = () => Date.now() - startedAt;

  try {
    const result = await generatePolish(character, fields, direction);
    console.info(
      `[api/polish] provider=${result.provider} status=200 attempts=${result.attempts} fields=${Object.keys(result.fields).length} ms=${duration()}`,
    );
    return json({ fields: result.fields }, 200);
  } catch (error) {
    if (error instanceof LlmError) {
      console.info(
        `[api/polish] provider=${provider} status=${error.status} reason=llm attempts=${attemptsOf(error)} ms=${duration()}`,
      );
      return json({ error: playerMessage(error) }, error.status);
    }

    if (isValidationError(error)) {
      console.info(
        `[api/polish] provider=${provider} status=502 reason=invalid-polish attempts=${attemptsOf(error)} ms=${duration()}`,
      );
      return json({ error: EMPTY_RESULT }, 502);
    }

    console.info(
      `[api/polish] provider=${provider} status=500 reason=unexpected attempts=${attemptsOf(error)} ms=${duration()}`,
    );
    return json({ error: "补全人物时出错，请稍后再试。" }, 500);
  }
}
