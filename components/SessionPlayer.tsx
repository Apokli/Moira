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
  cloneLedgerV2,
  lastScenes,
  parseLedgerV2,
  parseParagraphs,
  parseSession,
  saveSession,
  truncateHint,
  type BeatThought,
  type GameSession,
  type SessionScene,
} from "@/lib/session";
import { selectPlayerAnchor } from "@/lib/llm/agents/playerAnchor";
import {
  parseTurnInput,
  restoreTurnInput,
} from "@/lib/llm/agents/playerInput";
import { suppressEnding } from "@/lib/story-ending-policy";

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

type TurnOutcome =
  | { status: "ok"; session: GameSession }
  | { status: "error"; error: string }
  | { status: "aborted" };

interface TurnRequestOptions {
  advance: boolean;
  auto: boolean;
  player: string;
  direction: string;
  signal?: AbortSignal;
  /** 托管请求在真正保存前再确认一次：卸载/换 run 后不再落盘。 */
  shouldCommit?: () => boolean;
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
  const [phase, setPhase] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const [autoActive, setAutoActive] = useState(false);
  const [autoInterrupting, setAutoInterrupting] = useState(false);
  const [autoNotice, setAutoNotice] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);
  const takeoverRef = useRef<HTMLButtonElement | null>(null);
  const shouldScroll = useRef(false);
  // 托管只活在当前页面：刷新/关闭后不会自动恢复，也不留后台计时器。
  const autoActiveRef = useRef(false);
  const autoInterruptRef = useRef(false);
  const autoInFlightRef = useRef(false);
  const autoRunRef = useRef(0);
  const autoAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  // v2 没有总回合硬停：只有被明确标记结束的会话才收起输入。
  const finished = session.ended;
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

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      autoActiveRef.current = false;
      autoInterruptRef.current = true;
      autoRunRef.current += 1;
      autoAbortRef.current?.abort();
    };
  }, []);

  // 开始托管后把焦点交给「接管」，键盘用户也能马上收回输入。
  useEffect(() => {
    if (autoActive && !autoInterrupting) {
      takeoverRef.current?.focus();
    }
  }, [autoActive, autoInterrupting]);

  // 只读抽屉：打开时锁 body 滚动、先把焦点放到关闭按钮，Esc 关闭。
  useEffect(() => {
    if (!drawerOpen) {
      return;
    }
    drawerCloseRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setDrawerOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [drawerOpen]);

  /** 这一场能不能撤回：需要它自己的结束快照；旧会话只有最后一场有。 */
  function canWithdraw(index: number): boolean {
    return index >= 1 && session.scenes[index]?.ledger !== undefined;
  }

  function withdrawScene(index: number) {
    if (sending || autoActiveRef.current || index < 1) {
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
    // 没有更早的快照时退到唯一确定的初始态。
    const nextLedger = cloneLedgerV2(restore ?? session.initialLedger);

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
    // 撤回后把这回合写过的两条通道放回输入框：主角动作和导演指导都还原。
    setInput(restoreTurnInput(scene));
    setFocusTick((tick) => tick + 1);
  }

  /**
   * 一次 /api/turn 请求 + 校验 + 落盘。手动、快进和托管共用同一条正常 API；
   * auto 时请求里只有 auto:true 与历史锚点，没有主角动作或新指导。
   */
  async function requestTurn(
    base: GameSession,
    options: TurnRequestOptions,
  ): Promise<TurnOutcome> {
    const { advance, auto, player: text, direction } = options;
    const playerAnchor = selectPlayerAnchor(
      base.scenes,
      auto ? "" : text,
      advance,
    ).text;

    try {
      const response = await fetch("/api/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          advance
            ? {
                bible: base.bible,
                ledger: base.ledger,
                recent: lastScenes(base, 3),
                advance: true,
                ...(playerAnchor === "" ? {} : { playerAnchor }),
              }
            : auto
              ? {
                  bible: base.bible,
                  ledger: base.ledger,
                  recent: lastScenes(base, 3),
                  auto: true,
                  ...(playerAnchor === "" ? {} : { playerAnchor }),
                }
              : {
                  bible: base.bible,
                  ledger: base.ledger,
                  recent: lastScenes(base, 3),
                  input: text,
                  ...(direction === "" ? {} : { direction }),
                  ...(playerAnchor === "" ? {} : { playerAnchor }),
                },
        ),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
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
        return {
          status: "error",
          error:
            readServerError(payload) ??
            `这一回合没写成（${response.status}），再试一次。`,
        };
      }

      const paragraphs = parseParagraphs(record?.paragraphs);
      const ledger = parseLedgerV2(record?.ledger, base.bible);
      // 临时策略：服务端或旧客户端给出的 ending 都不再关闭故事。
      const endingText = suppressEnding(
        typeof record?.ending === "string" && record.ending.trim() !== ""
          ? record.ending.trim()
          : null,
      );
      const rawHint =
        typeof record?.hint === "string" ? record.hint.trim() : "";
      const hintText = rawHint === "" ? undefined : truncateHint(rawHint);
      const thoughts =
        typeof record?.thoughts === "object" &&
        record.thoughts !== null &&
        !Array.isArray(record.thoughts)
          ? (record.thoughts as Record<string, BeatThought>)
          : undefined;

      const nextSession: GameSession = {
        ...base,
        ledger,
        scenes: [
          ...base.scenes,
          {
            id: `turn-${base.scenes.length}`,
            paragraphs,
            ledger: cloneLedgerV2(ledger),
            ...(hintText === undefined ? {} : { hint: hintText }),
            ...(thoughts === undefined ? {} : { thoughts }),
            ...(auto
              ? { auto: true }
              : advance
                ? { action: "", advance: true }
                : {
                    action: text,
                    ...(direction === "" ? {} : { direction }),
                  }),
          },
        ],
        ended: endingText !== null,
        ...(endingText !== null ? { endingReason: endingText } : {}),
        updatedAt: new Date().toISOString(),
      };
      const validated = parseSession(nextSession);

      if (options.shouldCommit !== undefined && !options.shouldCommit()) {
        return { status: "aborted" };
      }
      if (!saveSession(validated)) {
        return {
          status: "error",
          error: "浏览器不允许写入本地存储，这一回合没能保存。",
        };
      }

      return { status: "ok", session: validated };
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") {
        return { status: "aborted" };
      }
      return {
        status: "error",
        error:
          caught instanceof Error &&
          caught.message.startsWith("会话数据校验失败")
            ? "模型这次没写出能用的内容，再点一次试试。"
            : "网络中断，这一回合没写成，再试一次。",
      };
    }
  }

  async function sendTurn(advance: boolean) {
    const parsed = parseTurnInput(input);
    const text = parsed.player;
    const direction = parsed.direction;
    // 方向句也能单独提交：没有主角动作时仍走普通同场一拍，不伪造动作。
    const hasContent = text !== "" || direction !== "";
    if (
      sending ||
      finished ||
      autoActiveRef.current ||
      (!advance && !hasContent)
    ) {
      return;
    }

    setSending(true);
    setError(null);
    setAutoNotice(null);
    setPhase("在摆场");
    const mindTimer = window.setTimeout(() => setPhase("她们在想"), 3200);
    const writerTimer = window.setTimeout(() => setPhase("在写"), 8000);

    try {
      const outcome = await requestTurn(session, {
        advance,
        auto: false,
        player: text,
        direction,
      });
      if (outcome.status === "ok") {
        shouldScroll.current = true;
        setSession(outcome.session);
        // 快进不动输入框：玩家写了一半的字留着，下一次普通回合还能用。
        if (!advance) {
          setInput("");
        }
      } else if (outcome.status === "error") {
        setError(outcome.error);
      }
    } finally {
      window.clearTimeout(mindTimer);
      window.clearTimeout(writerTimer);
      setPhase(null);
      setSending(false);
    }
  }

  async function requestAutoTurn(base: GameSession, runId: number) {
    const controller = new AbortController();
    autoAbortRef.current = controller;
    autoInFlightRef.current = true;
    setSending(true);
    try {
      return await requestTurn(base, {
        advance: false,
        auto: true,
        player: "",
        direction: "",
        signal: controller.signal,
        shouldCommit: () =>
          mountedRef.current &&
          autoActiveRef.current &&
          autoRunRef.current === runId,
      });
    } finally {
      autoInFlightRef.current = false;
      if (autoAbortRef.current === controller) {
        autoAbortRef.current = null;
      }
      if (mountedRef.current) {
        setSending(false);
      }
    }
  }

  /**
   * 托管循环：一次只发一个请求，下一次永远基于刚提交的会话。
   * 点击「接管」只标记中断，让在途请求写完并保存一次；不会立刻再发下一拍。
   */
  async function runAuto(initial: GameSession) {
    const runId = autoRunRef.current + 1;
    autoRunRef.current = runId;
    autoActiveRef.current = true;
    autoInterruptRef.current = false;
    setAutoActive(true);
    setAutoInterrupting(false);
    setAutoNotice(null);
    setError(null);

    let base = initial;
    try {
      while (
        mountedRef.current &&
        autoActiveRef.current &&
        autoRunRef.current === runId
      ) {
        if (autoInterruptRef.current) {
          break;
        }
        const outcome = await requestAutoTurn(base, runId);
        if (!mountedRef.current || autoRunRef.current !== runId) {
          return;
        }
        if (outcome.status === "aborted") {
          return;
        }
        if (outcome.status === "error") {
          autoActiveRef.current = false;
          setAutoActive(false);
          setAutoInterrupting(false);
          setAutoNotice("托管已暂停，已回到手动。");
          setError(
            `${outcome.error} 托管已暂停，最新成功的状态仍然保留。`,
          );
          return;
        }
        base = outcome.session;
        shouldScroll.current = true;
        setSession(base);
        // 在途时点过「接管」：这一拍已经落盘，这里交回输入，不再发下一拍。
        if (autoInterruptRef.current) {
          break;
        }
      }
    } finally {
      if (autoRunRef.current === runId) {
        const interrupted = autoInterruptRef.current;
        autoActiveRef.current = false;
        autoInterruptRef.current = false;
        if (mountedRef.current) {
          setAutoActive(false);
          setAutoInterrupting(false);
          setSending(false);
          if (interrupted) {
            setAutoNotice("已接管，已回到手动。");
          }
          setFocusTick((tick) => tick + 1);
        }
      }
    }
  }

  function startAuto() {
    if (autoActiveRef.current || sending || finished) {
      return;
    }
    // 没发出的草稿既不能丢掉，也不能被当成「同意」交给托管。
    if (input.trim() !== "") {
      setError("输入框里还有没发送的内容；先发送或清空，再开始托管。");
      return;
    }
    setError(null);
    setAutoNotice(null);
    void runAuto(session);
  }

  function takeOver() {
    if (!autoActiveRef.current) {
      return;
    }
    if (autoInFlightRef.current) {
      if (autoInterruptRef.current) {
        return;
      }
      autoInterruptRef.current = true;
      setAutoInterrupting(true);
      return;
    }
    autoActiveRef.current = false;
    setAutoActive(false);
    setAutoInterrupting(false);
    setAutoNotice("已接管，已回到手动。");
    setSending(false);
    setFocusTick((tick) => tick + 1);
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

  const latestScene = session.scenes[session.scenes.length - 1];
  const protagonistId = session.bible.characters[0]?.id ?? null;
  const presentIds =
    session.ledger.present.length > 0
      ? session.ledger.present
      : session.bible.characters.map((character) => character.id);
  const autoStatus = autoActive
    ? autoInterrupting
      ? "接管中：等这一拍写完，就交回输入。"
      : "托管中：AI 正在续写下一拍。"
    : autoNotice ??
      (finished ? null : sending ? null : "手动：下一拍由你决定。");

  return (
    <main className="flex min-h-dvh w-full justify-center px-5 pt-6 pb-48 sm:pt-20 sm:pb-44">
      <article className="w-full max-w-[32em]">
        <header className="mb-10 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-serif text-[1.3rem] leading-snug font-semibold tracking-wide text-ink">
              {title}
            </h1>
            <div className="mt-4 h-px w-10 bg-line" aria-hidden="true" />
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex min-h-[44px] shrink-0 items-center justify-center rounded-md border border-line px-3 text-xs text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
          >
            他们在想什么
          </button>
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
                {scene.auto ? (
                  <p className="mb-4 text-center text-xs tracking-[0.2em] text-muted">
                    托管续写 · 主角由 AI 扮演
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
                        disabled={sending || autoActive}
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
                {(scene.advance || scene.direction || scene.auto) &&
                !scene.action &&
                canWithdraw(index) ? (
                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      aria-label="撤回这一场"
                      disabled={sending || autoActive}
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
            aria-busy={sending}
            className="mx-auto w-full max-w-[32em] px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
          >
            {autoStatus ? (
              <p
                role="status"
                aria-live="polite"
                className={`mb-2 text-sm leading-relaxed ${
                  autoActive ? "text-accent" : "text-muted"
                }`}
              >
                {autoStatus}
              </p>
            ) : null}

            {sending && !autoActive ? (
              <p
                aria-live="polite"
                className="mb-2 text-sm leading-relaxed text-muted"
              >
                正在：{phase ?? "在写"}…
              </p>
            ) : null}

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
                disabled={sending || autoActive}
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

            {autoActive ? (
              <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                <button
                  ref={takeoverRef}
                  type="button"
                  onClick={takeOver}
                  disabled={autoInterrupting}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-5 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {autoInterrupting ? "接管中…" : "接管"}
                </button>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  aria-label="开始托管：由 AI 继续扮演主角，直到你接管"
                  disabled={sending}
                  onClick={startAuto}
                  className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-ink transition-colors hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
                >
                  开始托管
                </button>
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
                  {sending ? phase ?? "在写" : "继续"}
                </button>
              </div>
            )}
          </form>
        </div>
      )}

      {drawerOpen ? (
        <div
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
          className="fixed inset-0 z-30 bg-black/50"
        />
      ) : null}

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="mind-drawer-title"
        aria-hidden={!drawerOpen}
        inert={!drawerOpen}
        className={`fixed inset-y-0 right-0 z-40 flex w-80 max-w-[calc(100vw-3rem)] flex-col border-l border-line bg-canvas shadow-2xl transition-transform duration-200 ease-out ${
          drawerOpen ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2
              id="mind-drawer-title"
              className="font-serif text-base text-ink"
            >
              他们在想什么
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              只读。每个人的记忆只由她自己的那一次调用写。
            </p>
          </div>
          <button
            ref={drawerCloseRef}
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="关闭他们在想什么"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md border border-line px-3 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
          >
            关闭
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {presentIds.length === 0 ? (
            <p className="text-sm text-muted">这一拍场上没有人。</p>
          ) : (
            <ul className="space-y-5">
              {presentIds.map((id) => {
                const character = session.bible.characters.find(
                  (item) => item.id === id,
                );
                if (character === undefined) {
                  return null;
                }
                const thought = latestScene?.thoughts?.[id];
                const mind = session.ledger.minds[id];
                const isYou = id === protagonistId;
                const aiControlled =
                  isYou &&
                  latestScene?.auto === true &&
                  thought?.origin === "ai";
                const sections: Array<[string, string[]]> = [
                  ["她怎么看主角", mind?.view ?? []],
                  ["她知道、会影响她行动的事", mind?.knows ?? []],
                  ["她欠谁的 / 谁欠她的", mind?.owes ?? []],
                  ["她自己的处境", mind?.state ?? []],
                  ["她下一步想要什么", mind?.wanted ?? []],
                ];
                return (
                  <li
                    key={id}
                    className="rounded-md border border-line bg-surface/40 px-3 py-3"
                  >
                    <p className="text-sm font-medium text-ink">
                      {character.name}
                      {isYou ? (
                        <span className="ml-2 text-xs font-normal text-accent">
                          {aiControlled ? "托管中由 AI 扮演" : "你控制的角色"}
                        </span>
                      ) : null}
                    </p>
                    {isYou ? (
                      <p className="mt-2 text-xs leading-relaxed text-muted">
                        {aiControlled
                          ? "这一拍的动作和台词由 AI 按人物设定完成，已经写在正文里；点击「接管」后，下一拍仍由你决定。"
                          : "这一拍由你决定；这里不替你想。"}
                      </p>
                    ) : (
                      <>
                        <p className="mt-2 text-sm leading-relaxed text-ink">
                          <span className="text-muted">心情：</span>
                          {mind?.mood.trim()
                            ? mind.mood
                            : thought?.mood.trim()
                              ? thought.mood
                              : "（这一拍没有留下）"}
                        </p>
                        <p className="mt-1 text-sm leading-relaxed text-ink">
                          <span className="text-muted">在哪：</span>
                          {mind?.whereabouts.trim()
                            ? mind.whereabouts
                            : "（还没有）"}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-muted">
                          上次更新：第 {mind?.lastSeen ?? 0} 分钟
                        </p>
                        <div className="mt-3 space-y-2 border-t border-line pt-2">
                          {sections.map(([label, items]) => (
                            <div key={label}>
                              <p className="text-xs text-muted">{label}</p>
                              {items.length === 0 ? (
                                <p className="text-xs leading-relaxed text-muted">
                                  （还没有）
                                </p>
                              ) : (
                                <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-ink">
                                  {items.map((item) => (
                                    <li key={item}>{item}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </main>
  );
}
