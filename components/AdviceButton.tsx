"use client";

import type { MouseEvent } from "react";

export interface AdviceButtonProps {
  /** 字段中文名，用于无障碍名与提示。 */
  label: string;
  /** 这一次请求是否就落在这个字段上。 */
  busy: boolean;
  /** 同一时间只允许一个请求，其它按钮一并禁用。 */
  disabled: boolean;
  error?: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}

/**
 * 每个可代填字段末尾的小按钮。视觉上只有一个短标签，
 * 但点击区保持 44×44，满足触屏最小目标。
 */
export default function AdviceButton({
  label,
  busy,
  disabled,
  error,
  onClick,
}: AdviceButtonProps) {
  const accessibleName = `让 AI 写这一格（${label}）`;

  return (
    <div className="mt-1.5">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-busy={busy}
          aria-label={accessibleName}
          title={accessibleName}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line px-2.5 text-[0.68rem] leading-none text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "正在写…" : "AI"}
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-sm leading-relaxed text-red-300">
          {error}
        </p>
      ) : null}
    </div>
  );
}
