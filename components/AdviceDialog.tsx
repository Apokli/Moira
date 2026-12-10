"use client";

import { useEffect, useRef, type ChangeEvent } from "react";

export interface AdviceDialogProps {
  /** 字段名，用在标题里。 */
  title: string;
  /** 整句标题；传了就完全替换默认的「给「…」写一段」。 */
  heading?: string;
  /** 这一格是否已经有内容。 */
  hasExisting: boolean;
  /** 生成中的按钮文案；默认「正在写……」。 */
  pendingLabel?: string;
  direction: string;
  pending: boolean;
  error: string | null;
  onDirectionChange: (value: string) => void;
  onGenerate: () => void;
  onCancel: () => void;
  onClose: () => void;
}

const DIRECTION_LIMIT = 200;

/** 点 AI 键后先问方向；生成成功才写字段，失败留在对话框里重试。 */
export default function AdviceDialog({
  title,
  heading,
  hasExisting,
  direction,
  pending,
  error,
  pendingLabel = "正在写……",
  onDirectionChange,
  onGenerate,
  onCancel,
  onClose,
}: AdviceDialogProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [onClose]);

  function handleOverlay(event: React.MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    onDirectionChange(event.target.value.slice(0, DIRECTION_LIMIT));
  }

  return (
    <div
      role="presentation"
      onMouseDown={handleOverlay}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4 py-6"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="advice-dialog-title"
        className="max-h-[80vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-lg border border-line bg-canvas p-5 shadow-2xl"
      >
        <h2
          id="advice-dialog-title"
          className="font-serif text-[1.05rem] leading-snug font-semibold text-ink"
        >
          {heading ?? `给「${title}」写一段`}
        </h2>

        <label htmlFor="advice-direction" className="sr-only">
          你想要什么方向
        </label>
        <textarea
          id="advice-direction"
          ref={textareaRef}
          rows={3}
          maxLength={DIRECTION_LIMIT}
          value={direction}
          disabled={pending}
          onChange={handleChange}
          placeholder="我想要……（比如：架空未来，有太空战斗和宇宙飞船）"
          className="mt-4 min-h-[88px] w-full resize-none rounded-md border border-line bg-surface px-3 py-2 font-serif text-[0.95rem] leading-relaxed text-ink placeholder:text-muted/60 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-70"
        />

        <div className="mt-1 flex min-h-[1.25rem] items-start justify-between gap-3 text-xs leading-relaxed text-muted">
          <span>
            {hasExisting ? "会保留你写过的意思，写得更丰满。" : ""}
          </span>
          {direction.length > 150 ? (
            <span className="shrink-0">
              {direction.length}/{DIRECTION_LIMIT}
            </span>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="mt-3 text-sm leading-relaxed text-red-300">
            {error}
          </p>
        ) : null}

        <div className="mt-4 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-ink transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onGenerate}
            disabled={pending}
            className="flex min-h-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-5 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? pendingLabel : "生成"}
          </button>
        </div>
      </div>
    </div>
  );
}
