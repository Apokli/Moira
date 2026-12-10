"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useCharacterLibrary } from "@/components/CharacterLibraryContext";
import CharacterThumbnail from "@/components/CharacterThumbnail";
import {
  exportLibrary,
  importLibrary,
  removeCharacter,
  type LibraryCharacter,
} from "@/lib/character-library";

/** 列表里只露身份的第一行。 */
function firstLine(value: string): string {
  return value.trim().split(/\r?\n/)[0]?.trim() ?? "";
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim() !== "") {
    return error.message;
  }
  return fallback;
}

/**
 * 左侧滑出的人物库抽屉。状态来自 CharacterLibraryContext，
 * 取用会交给当前注册的处理函数（只有向导第 3 步才有）。
 */
export default function CharacterLibraryDrawer() {
  const {
    characters,
    refresh,
    closeDrawer,
    isOpen,
    applyEntry,
    canApply,
    targetLabel,
  } = useCharacterLibrary();
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [panel, setPanel] = useState<"export" | "import" | null>(null);
  const [exportText, setExportText] = useState("");
  const [importText, setImportText] = useState("");
  const [importResult, setImportResult] = useState<{
    added: number;
    skipped: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const exportRef = useRef<HTMLTextAreaElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // 打开时记住触发按钮、把焦点移到关闭按钮、锁 body 滚动；Esc 关闭。
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeDrawer();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocusRef.current?.focus();
    };
  }, [isOpen, closeDrawer]);

  // 关闭后清掉一次性的确认与面板状态，下次打开是干净的。
  useEffect(() => {
    if (isOpen) {
      return;
    }
    setDeleteId(null);
    setPanel(null);
    setImportResult(null);
    setError(null);
  }, [isOpen]);

  // 导出面板打开时重新生成快照。
  useEffect(() => {
    if (!isOpen || panel !== "export") {
      return;
    }
    try {
      setExportText(exportLibrary());
      setError(null);
    } catch (exportError) {
      setExportText("");
      setError(errorText(exportError, "导出人物库失败。"));
    }
  }, [isOpen, panel, characters]);

  // 只读框打开后直接全选，方便复制。
  useEffect(() => {
    if (panel !== "export" || !exportRef.current) {
      return;
    }
    exportRef.current.focus();
    exportRef.current.select();
  }, [panel, exportText]);

  function useCharacter(entry: LibraryCharacter) {
    if (applyEntry(entry)) {
      closeDrawer();
    }
  }

  function deleteCharacter(id: string) {
    if (deleteId !== id) {
      setDeleteId(id);
      return;
    }
    try {
      removeCharacter(id);
      setDeleteId(null);
      refresh();
      setError(null);
    } catch (deleteError) {
      setError(errorText(deleteError, "删除人物失败。"));
    }
  }

  function togglePanel(next: "export" | "import") {
    setPanel((current) => (current === next ? null : next));
    setDeleteId(null);
    setImportResult(null);
    setError(null);
  }

  function runImport() {
    try {
      const result = importLibrary(importText);
      setImportResult(result);
      setError(null);
      refresh();
    } catch (importError) {
      setImportResult(null);
      setError(errorText(importError, "导入人物库失败。"));
    }
  }

  return (
    <>
      {isOpen ? (
        <div
          aria-hidden="true"
          onClick={closeDrawer}
          className="fixed inset-0 z-30 bg-black/50"
        />
      ) : null}

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="character-library-title"
        aria-hidden={!isOpen}
        inert={!isOpen}
        className={`fixed inset-y-0 left-0 z-40 flex w-80 max-w-[calc(100vw-3rem)] flex-col border-r border-line bg-canvas shadow-2xl transition-transform duration-200 ease-out ${
          isOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2
              id="character-library-title"
              className="font-serif text-base text-ink"
            >
              人物库（{characters.length}）
            </h2>
            <Link
              href="/characters"
              onClick={closeDrawer}
              className="mt-1 inline-block text-xs text-muted underline decoration-line underline-offset-4 transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
            >
              打开完整人物库 →
            </Link>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={closeDrawer}
            aria-label="关闭人物库"
            title="关闭人物库"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md border border-line px-3 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
          >
            关闭
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          <p className="text-xs leading-relaxed text-muted">
            取用会覆盖这张卡里已写的内容，人物库里的那份不受影响。
          </p>
          {canApply ? (
            <p
              aria-live="polite"
              className="mt-1 text-xs leading-relaxed text-ink"
            >
              将导入到：<span className="text-accent">{targetLabel ?? "当前人物"}</span>
            </p>
          ) : null}
          {!canApply ? (
            <p className="mt-1 text-xs leading-relaxed text-muted">
              到向导第 3 步「人物」才能取用
            </p>
          ) : null}

          {error ? (
            <p role="alert" className="mt-2 text-sm text-red-300">
              {error}
            </p>
          ) : null}

          {characters.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              还没有存过人物。写一个，点「存进人物库」。
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-line rounded-md border border-line">
              {characters.map((entry) => (
                <li key={entry.id} className="flex items-center gap-2 px-3 py-2">
                  <CharacterThumbnail
                    image={entry.image}
                    name={entry.name}
                    className="h-12 w-12 rounded-lg"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-ink">{entry.name}</p>
                    <p className="truncate text-xs text-muted">
                      {firstLine(entry.personality) || "（还没写性格）"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => useCharacter(entry)}
                    disabled={!canApply}
                    title={
                      canApply ? undefined : "在第 3 步「人物」里才能取用"
                    }
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md border border-line px-3 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    取用
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteCharacter(entry.id)}
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md border border-line px-3 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                  >
                    {deleteId === entry.id ? "确认删除" : "删除"}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 border-t border-line pt-4">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-expanded={panel === "export"}
                onClick={() => togglePanel("export")}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
              >
                导出
              </button>
              <button
                type="button"
                aria-expanded={panel === "import"}
                onClick={() => togglePanel("import")}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
              >
                导入
              </button>
            </div>

            {panel === "export" ? (
              <div className="mt-3 space-y-2">
                <label
                  htmlFor="field-character-library-export"
                  className="block text-sm text-ink"
                >
                  导出
                </label>
                <textarea
                  id="field-character-library-export"
                  ref={exportRef}
                  readOnly
                  spellCheck={false}
                  value={exportText}
                  rows={6}
                  className="w-full resize-y rounded-md border border-line bg-canvas px-3 py-2 font-mono text-xs leading-relaxed text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                />
                <p className="text-xs leading-relaxed text-muted">
                  复制这段文字就是备份
                </p>
              </div>
            ) : null}

            {panel === "import" ? (
              <div className="mt-3 space-y-2">
                <label
                  htmlFor="field-character-library-import"
                  className="block text-sm text-ink"
                >
                  导入
                </label>
                <textarea
                  id="field-character-library-import"
                  onChange={(event) => {
                    setImportText(event.target.value);
                    setImportResult(null);
                    setError(null);
                  }}
                  spellCheck={false}
                  value={importText}
                  rows={6}
                  placeholder="粘贴导出的人物库文字"
                  className="w-full resize-y rounded-md border border-line bg-canvas px-3 py-2 font-mono text-xs leading-relaxed text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                />
                <button
                  type="button"
                  onClick={runImport}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-4 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
                >
                  导入
                </button>
                {importResult ? (
                  <p role="status" className="text-sm text-accent">
                    已加入 {importResult.added} 条，跳过 {importResult.skipped}{" "}
                    条
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </aside>
    </>
  );
}
