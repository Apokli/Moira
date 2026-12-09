"use client";

import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import {
  SESSION_LIMITS,
  cloneLedger,
  expireStaleOpen,
  lastScenes,
  parseLedger,
  parseParagraphs,
  parseSession,
  saveSession,
  truncateHint,
  type GameSession,
  type SessionScene,
} from "@/lib/session";

interface SessionPlayerProps {
  initialSession: GameSession;
  notice?: string;
}

function readServerError(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const error = (payload as { error?: unknown }).error;
  return typeof error === "string" && error.trim() !== "" ? error : null;
}

/** 地点或时间变了就写一行小分隔；两个都没变就不出现。 */
function travelLabel(
  scene: SessionScene,
  previous: SessionScene | undefined,
): string | null {
  const now = scene.ledger;
  const before = previous?.ledger;
  if (now === undefined || before === undefined) {
    return null;
  }
  const place = now.place.trim();
  const time = now.time.trim();
  const placeChanged = place !== "" && place !== before.place.trim();
  const timeChanged = time !== "" && time !== before.time.trim();
  if (!placeChanged && !timeChanged) {
    return null;
  }
  if (placeChanged && timeChanged) {
    return `${time}，${place}`;
  }
  return placeChanged ? place : time;
}

export default function SessionPlayer({
  initialSession,
  notice,
}: SessionPlayerProps) {
  const [session, setSession] = useState(initialSession);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const shouldScroll = useRef(false);

  const finished = session.ended || session.ledger.turn >= SESSION_LIMITS.turns;
  const title =
    session.bible.world.name.trim() !== ""
      ? session.bible.world.name.trim()
      : "故事";
  const currentHint =
    session.scenes[session.scenes.length - 1]?.hint ?? "";

  useEffect(() => {
    if (!shouldScroll.current) {
      return;
    }
    shouldScroll.current = false;
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [session.scenes.length]);

  useEffect(() => {
    if (focusTick === 0) {
      return;
    }
    const element = inputRef.current;
    if (element === null) {
      return;
    }
    element.focus();
    const end = element.value.length;
    element.setSelectionRange(end, end);
  }, [focusTick]);

  /** 这一场能不能撤回：需要它自己的结束快照；旧会话只有最后一场有。 */
  function canWithdraw(index: number): boolean {
    return index >= 1 && session.scenes[index]?.ledger !== undefined;
  }

  function withdrawScene(index: number) {
    if (sending || index < 1) {
      return;
    }
    const scene = session.scenes[index];
    if (scene === undefined) {
      return;
    }
    const following = session.scenes.length - 1 - index;
    if (
      following >= 1 &&
      !window.confirm(`这会连同后面 ${following} 回合一起删除`)
    ) {
      return;
    }

    const restore =
      index === 1
        ? session.initialLedger
        : session.scenes[index - 1]?.ledger;
    // 旧会话没有更早的快照，只能退到唯一确定的初始态。
    const nextLedger = cloneLedger(restore ?? session.initialLedger);
    nextLedger.turn = index - 1;

    const nextSession: GameSession = {
      ...session,
      ledger: nextLedger,
      scenes: session.scenes.slice(0, index),
      ended: false,
      updatedAt: new Date().toISOString(),
    };
    delete nextSession.endingReason;

    let validated: GameSession;
    try {
      validated = parseSession(nextSession);
    } catch {
      setError("这一回合的存档不完整，没法撤回。");
      return;
    }
    if (!saveSession(validated)) {
      setError("浏览器不允许写入本地存储，这次撤回没能保存。");
      return;
    }

    setError(null);
    setSession(validated);
    setInput(scene.action ?? "");
    setFocusTick((tick) => tick + 1);
  }

  async function sendTurn(advance: boolean) {
    const text = input.trim();
    if (sending || finished || (!advance && text === "")) {
      return;
    }

    setSending(true);
    setError(null);

    try {
      const response = await fetch("/api/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          advance
            ? {
                bible: session.bible,
                ledger: session.ledger,
                recent: lastScenes(session, 3),
                advance: true,
              }
            : {
                bible: session.bible,
                ledger: session.ledger,
                recent: lastScenes(session, 3),
                input: text,
              },
        ),
      });

      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      const record =
        typeof payload === "object" && payload !== null
          ? (payload as Record<string, unknown>)
          : null;

      if (!response.ok) {
        setError(
          readServerError(payload) ??
            `这一回合没写成（${response.status}），再试一次。`,
        );
        return;
      }

      const paragraphs = parseParagraphs(record?.paragraphs);
      const ledger = expireStaleOpen(
        parseLedger(record?.ledger, session.bible),
        session.scenes,
      );
      const endingText =
        typeof record?.ending === "string" && record.ending.trim() !== ""
          ? record.ending.trim()
          : null;
      const rawHint =
        typeof record?.hint === "string" ? record.hint.trim() : "";
      const hintText = rawHint === "" ? undefined : truncateHint(rawHint);

      const nextSession: GameSession = {
        ...session,
        ledger,
        scenes: [
          ...session.scenes,
          {
            id: `turn-${ledger.turn}`,
            paragraphs,
            ledger: cloneLedger(ledger),
            ...(hintText === undefined ? {} : { hint: hintText }),
            ...(advance ? { action: "", advance: true } : { action: text }),
          },
        ],
        ended: endingText !== null,
        ...(endingText !== null ? { endingReason: endingText } : {}),
        updatedAt: new Date().toISOString(),
      };
      const validated = parseSession(nextSession);

      if (!saveSession(validated)) {
        setError("浏览器不允许写入本地存储，这一回合没能保存。");
        return;
      }

      shouldScroll.current = true;
      setSession(validated);
      // 快进不动输入框：玩家写了一半的字留着，下一次普通回合还能用。
      if (!advance) {
        setInput("");
      }
    } catch (caught) {
      setError(
        caught instanceof Error &&
          caught.message.startsWith("会话数据校验失败")
          ? "模型这次没写出能用的内容，再点一次试试。"
          : "网络中断，这一回合没写成，再试一次。",
      );
    } finally {
      setSending(false);
    }
  }

  function submit() {
    return sendTurn(false);
  }

  function advanceScene() {
    return sendTurn(true);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }
    if (event.nativeEvent.isComposing) {
      return;
    }
    event.preventDefault();
    void submit();
  }

  return (
    <main className="flex min-h-dvh w-full justify-center px-5 pt-6 pb-48 sm:pt-20 sm:pb-44">
      <article className="w-full max-w-[32em]">
        <header className="mb-10">
          <h1 className="font-serif text-[1.3rem] leading-snug font-semibold tracking-wide text-ink">
            {title}
          </h1>
          <div className="mt-4 h-px w-10 bg-line" aria-hidden="true" />
        </header>

        {notice ? (
          <p className="-mt-4 mb-8 text-xs leading-relaxed text-muted">
            {notice}
          </p>
        ) : null}

        <div className="text-[1.05rem] leading-[1.8] text-ink">
          {session.scenes.map((scene, index) => {
            const travel =
              index > 0
                ? travelLabel(scene, session.scenes[index - 1])
                : null;
            return (
              <section key={scene.id} aria-label={`第 ${index} 场`}>
                {index > 0 ? (
                  <div
                    aria-hidden="true"
                    className="my-9 flex items-center justify-center"
                  >
                    <span className="h-px w-10 bg-line" />
                  </div>
                ) : null}
                {travel !== null ? (
                  <p className="mb-4 text-center text-xs tracking-[0.2em] text-muted">
                    {travel}
                  </p>
                ) : null}
                {scene.action ? (
                  <div className="group mb-4 flex items-start gap-1">
                    <p className="min-w-0 flex-1 border-l-2 border-line pl-3 text-[0.95rem] leading-relaxed text-muted">
                      <span className="sr-only">你的行动：</span>
                      {scene.action}
                    </p>
                    {canWithdraw(index) ? (
                      <button
                        type="button"
                        aria-label="撤回这一句"
                        disabled={sending}
                        onClick={() => withdrawScene(index)}
                        className={`-my-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-xs text-muted transition-opacity hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
                          index === session.scenes.length - 1
                            ? "opacity-70 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100"
                            : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                        }`}
                      >
                        撤回
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <div className="space-y-[1.2em]">
                  {scene.paragraphs.map((paragraph, paragraphIndex) => (
                    <p key={paragraphIndex}>{paragraph}</p>
                  ))}
                </div>
                {scene.advance && !scene.action && canWithdraw(index) ? (
                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      aria-label="撤回这一场"
                      disabled={sending}
                      onClick={() => withdrawScene(index)}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-3 text-xs text-muted transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      撤回
                    </button>
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>

        {finished ? (
          <section className="mt-12 border-t border-line pt-6">
            <p className="text-[1.05rem] leading-[1.8] text-ink">
              故事到这里结束。
            </p>
            {session.endingReason ? (
              <p className="mt-2 text-sm leading-relaxed text-muted">
                {session.endingReason}
              </p>
            ) : null}
            <Link
              href="/create"
              className="mt-6 inline-flex min-h-[44px] items-center rounded-md border border-line px-4 text-sm text-ink transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
            >
              重新开始
            </Link>
          </section>
        ) : null}

        <div ref={bottomRef} />
      </article>

      {finished ? null : (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-canvas/95 backdrop-blur sm:left-16">
          <form
            onSubmit={handleSubmit}
            className="mx-auto w-full max-w-[32em] px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
          >
            {error ? (
              <p
                role="alert"
                className="mb-2 text-sm leading-relaxed text-red-300"
              >
                {error}
              </p>
            ) : null}

            <div className="relative">
              <textarea
                ref={inputRef}
                aria-label="这一回合想做什么"
                rows={2}
                maxLength={SESSION_LIMITS.inputChars}
                value={input}
                disabled={sending}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={currentHint !== "" ? currentHint : "我想……"}
                className="min-h-[64px] w-full resize-none rounded-md border border-line bg-surface px-3 py-2 pr-16 pb-7 text-[1rem] leading-relaxed text-ink placeholder:text-muted focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-70"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-3 bottom-2 text-xs text-muted"
              >
                {input.length}/{SESSION_LIMITS.inputChars}
              </span>
            </div>

            <div className="mt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                aria-label="快进到下一个场景"
                disabled={sending}
                onClick={() => void advanceScene()}
                className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-ink transition-colors hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
              >
                快进到下一个场景
              </button>
              <button
                type="submit"
                disabled={sending || input.trim() === ""}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-5 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              >
                {sending ? "正在写…" : "继续"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
