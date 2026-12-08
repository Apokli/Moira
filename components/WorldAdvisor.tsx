"use client";

import { useRef, useState } from "react";

import {
  adviceLimitFor,
  formatAdviceTarget,
  resolveAdviceTarget,
  type Advice,
  type AdviceTarget,
} from "@/lib/advice";
import type { WorldBible } from "@/lib/world";

interface WorldAdvisorProps {
  bible: WorldBible;
  /** 当前向导步骤，用于提示建议落在哪一步。 */
  step: number;
  onApply: (target: AdviceTarget, proposal: string) => void;
}

/** 每条建议会写进哪一步，供折叠行提示与滚动判断共用。 */
export function adviceStepOf(target: AdviceTarget): 1 | 2 | 3 | 4 {
  switch (target.kind) {
    case "oneline":
    case "firstScene":
      return 1;
    case "worldName":
    case "worldRule":
      return 2;
    case "character":
      return 3;
    case "relationship":
      return 4;
  }
}

interface Card {
  key: string;
  advice: Advice;
  label: string;
  applied: boolean;
  note: string | null;
}

interface AdviceResponse {
  suggestions: Advice[];
  provider: string;
}

const CHARACTER_FIELDS = [
  "identity",
  "wants",
  "fears",
  "knows",
  "savesEffort",
  "body",
] as const;

function isAdvice(value: unknown): value is Advice {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.quote !== "string" ||
    typeof record.why !== "string" ||
    typeof record.proposal !== "string"
  ) {
    return false;
  }
  const target = record.target;
  if (typeof target !== "object" || target === null) {
    return false;
  }
  const typed = target as Record<string, unknown>;
  switch (typed.kind) {
    case "oneline":
    case "firstScene":
    case "worldName":
      return true;
    case "worldRule":
      return (
        typeof typed.index === "number" &&
        Number.isInteger(typed.index) &&
        typed.index >= 0
      );
    case "character":
      return (
        typeof typed.characterId === "string" &&
        typeof typed.field === "string" &&
        (CHARACTER_FIELDS as readonly string[]).includes(typed.field as string)
      );
    case "relationship":
      return (
        typeof typed.relationshipId === "string" &&
        (typed.field === "tension" || typed.field === "debt")
      );
    default:
      return false;
  }
}

function readError(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const error = (payload as { error?: unknown }).error;
  return typeof error === "string" && error.trim() !== "" ? error : null;
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message.trim() !== ""
    ? error.message
    : "请求失败，请稍后再试。";
}

async function requestAdvice(
  bible: WorldBible,
  focus?: string,
): Promise<AdviceResponse> {
  const response = await fetch("/api/advise", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(focus ? { bible, focus } : { bible }),
  });

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new Error(
      readError(payload) ?? `请求失败（${response.status}），请稍后再试。`,
    );
  }

  const record =
    typeof payload === "object" && payload !== null
      ? (payload as Record<string, unknown>)
      : null;
  const suggestions = Array.isArray(record?.suggestions)
    ? record.suggestions.filter(isAdvice)
    : [];

  if (suggestions.length === 0) {
    throw new Error("建议数据不完整，请稍后再试。");
  }

  return {
    suggestions,
    provider: typeof record?.provider === "string" ? record.provider : "mock",
  };
}

export default function WorldAdvisor({ bible, step, onApply }: WorldAdvisorProps) {
  const [cards, setCards] = useState<Card[]>([]);
  const [pending, setPending] = useState<"main" | string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const cardSeq = useRef(0);

  const blank = bible.oneline.trim() === "" && bible.firstScene.trim() === "";
  const loading = pending === "main";

  const unappliedCards = cards.filter((card) => !card.applied);
  const visibleUnapplied = showAll ? unappliedCards : unappliedCards.slice(0, 3);
  const visibleKeys = new Set(visibleUnapplied.map((card) => card.key));
  const hiddenCount = Math.max(0, unappliedCards.length - 3);

  function toCards(suggestions: Advice[], source: WorldBible): Card[] {
    return suggestions.map((advice) => ({
      key: `card-${cardSeq.current++}`,
      advice,
      label:
        resolveAdviceTarget(advice.target, source)?.label ??
        formatAdviceTarget(advice.target),
      applied: false,
      note: null,
    }));
  }

  function setCardNote(key: string, note: string | null) {
    setCards((previous) =>
      previous.map((card) => (card.key === key ? { ...card, note } : card)),
    );
  }

  async function requestAll() {
    if (pending !== null || blank) {
      return;
    }
    setPending("main");
    setError(null);
    try {
      const result = await requestAdvice(bible);
      setCards(toCards(result.suggestions, bible));
      setShowAll(false);
      setProvider(result.provider);
    } catch (requestError) {
      setError(messageOf(requestError));
    } finally {
      setPending(null);
    }
  }

  function applyCard(key: string) {
    if (pending !== null) {
      return;
    }
    const card = cards.find((item) => item.key === key);
    if (!card || card.applied) {
      return;
    }

    if (!resolveAdviceTarget(card.advice.target, bible)) {
      setCardNote(key, "这个字段已经不在了。");
      return;
    }

    const proposal = card.advice.proposal.trim();
    if (proposal === "") {
      setCardNote(key, "这条建议是空的，没有写入。");
      return;
    }

    // 写入前再按字段上限截断一次，服务端校验之外的第二道闸。
    const clipped = proposal.slice(0, adviceLimitFor(card.advice.target));
    onApply(card.advice.target, clipped);
    setCards((previous) =>
      previous.map((item) =>
        item.key === key ? { ...item, applied: true, note: null } : item,
      ),
    );
  }

  function dismissCard(key: string) {
    setCards((previous) => previous.filter((card) => card.key !== key));
  }

  async function rerollCard(key: string) {
    if (pending !== null) {
      return;
    }
    const card = cards.find((item) => item.key === key);
    if (!card || card.applied) {
      return;
    }
    if (!resolveAdviceTarget(card.advice.target, bible)) {
      setCardNote(key, "这个字段已经不在了。");
      return;
    }

    const wire = formatAdviceTarget(card.advice.target);
    setPending(key);
    setCardNote(key, null);
    try {
      const result = await requestAdvice(bible, wire);
      const focused = result.suggestions.filter(
        (advice) => formatAdviceTarget(advice.target) === wire,
      );
      if (focused.length === 0) {
        throw new Error("模型没有给出这个字段的建议，请再试一次。");
      }
      const replacements = toCards(focused, bible);
      setCards((previous) => {
        const index = previous.findIndex((item) => item.key === key);
        if (index === -1) {
          return previous;
        }
        return [
          ...previous.slice(0, index),
          ...replacements,
          ...previous.slice(index + 1),
        ];
      });
      setProvider(result.provider);
    } catch (requestError) {
      setCardNote(key, messageOf(requestError));
    } finally {
      setPending(null);
    }
  }

  return (
    <section aria-label="世界顾问" className="mt-8">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          type="button"
          onClick={requestAll}
          disabled={blank || loading}
          aria-busy={loading}
          className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-ink transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "正在读你的设定…" : "让 AI 看一眼"}
        </button>
        {blank ? (
          <p className="text-xs leading-relaxed text-muted">
            先写一句话设定，再让 AI 看一眼。
          </p>
        ) : (
          <p className="text-xs leading-relaxed text-muted">
            一次给出几条具体建议，你逐条决定用不用。
          </p>
        )}
      </div>

      {loading ? (
        <p className="mt-3 text-xs leading-relaxed text-muted">
          正在读你的设定，一般几秒。
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 text-sm leading-relaxed text-red-300">
          {error}
        </p>
      ) : null}

      <div
        aria-live="polite"
        aria-busy={pending !== null}
        className="mt-4 space-y-3"
      >
        {cards.map((card) => {
          if (card.applied) {
            const targetStep = adviceStepOf(card.advice.target);
            return (
              <article
                key={card.key}
                className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md border border-line bg-surface/50 px-4 py-2.5"
              >
                <span className="shrink-0 text-sm text-accent">已写入</span>
                <span className="shrink-0 text-sm font-semibold text-ink">
                  · {card.label}
                </span>
                {targetStep !== step ? (
                  <span className="shrink-0 text-xs text-muted">
                    （第 {targetStep} 步能看到）
                  </span>
                ) : null}
                <span className="min-w-0 flex-1 truncate text-xs text-muted">
                  {card.advice.proposal}
                </span>
              </article>
            );
          }

          if (!visibleKeys.has(card.key)) {
            return null;
          }

          const rerolling = pending === card.key;
          const busy = pending !== null;
          return (
            <article
              key={card.key}
              className="min-w-0 rounded-md border border-line bg-surface/50 p-4"
            >
              <p className="break-words text-sm font-semibold text-ink">
                {card.label}
              </p>
              {card.advice.quote.trim() !== "" ? (
                <blockquote className="mt-2 border-l-2 border-accent/40 pl-3 text-sm leading-relaxed break-words whitespace-pre-wrap text-muted">
                  「{card.advice.quote}」
                </blockquote>
              ) : (
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  这个字段还没写。
                </p>
              )}
              {card.advice.why.trim() !== "" ? (
                <p className="mt-2 text-xs leading-relaxed break-words text-muted">
                  {card.advice.why}
                </p>
              ) : null}
              <p className="mt-3 font-serif text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap text-ink">
                {card.advice.proposal}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => applyCard(card.key)}
                  disabled={busy}
                  className="flex min-h-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-4 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  用这条
                </button>
                <button
                  type="button"
                  onClick={() => rerollCard(card.key)}
                  disabled={busy}
                  className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {rerolling ? "正在想…" : "再想一个"}
                </button>
                <button
                  type="button"
                  onClick={() => dismissCard(card.key)}
                  disabled={busy}
                  className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  不要
                </button>
              </div>
              {card.note ? (
                <p role="alert" className="mt-2 text-sm leading-relaxed text-red-300">
                  {card.note}
                </p>
              ) : null}
            </article>
          );
        })}
        {unappliedCards.length > 3 ? (
          <button
            type="button"
            onClick={() => setShowAll((previous) => !previous)}
            className="flex min-h-[44px] w-full items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
          >
            {showAll ? "收起" : `还有 ${hiddenCount} 条`}
          </button>
        ) : null}
      </div>

      {provider === "mock" && cards.length > 0 ? (
        <p className="mt-3 text-xs leading-relaxed text-muted">
          当前是离线示范，建议不是模型给的。
        </p>
      ) : null}
    </section>
  );
}
