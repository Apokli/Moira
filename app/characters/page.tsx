"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from "react";

import AdviceDialog from "@/components/AdviceDialog";
import { useCharacterLibrary } from "@/components/CharacterLibraryContext";
import CharacterThumbnail from "@/components/CharacterThumbnail";
import {
  CHARACTER_BRIEF_MAX_LENGTH,
  CHARACTER_FIELDS,
  CHARACTER_FIELD_KEYS,
  CHARACTER_FIELD_LIMITS,
  type CharacterField,
  type CharacterGenerateField,
} from "@/lib/character-fields";
import {
  compressImageFile,
  IMAGE_URL_FAILED_MESSAGE,
  IMAGE_URL_INVALID_MESSAGE,
  isHttpImageUrl,
} from "@/lib/character-image";
import {
  exportLibrary,
  importLibrary,
  removeCharacter,
  saveCharacter,
  type ImportResult,
  type LibraryCharacter,
} from "@/lib/character-library";
import { WORLD_LIMITS, type Gender } from "@/lib/world";

const GENDER_LABELS: Record<Gender, string> = {
  "": "未指定",
  female: "女",
  male: "男",
};

const EMPTY_EDITOR_ERROR = "先给这个人物起个名字。";
const DROP_NOT_IMAGE = "拖一张图片进来";
const PASTE_NOT_IMAGE = "粘贴的内容里没有图片";
const IMAGE_TOO_BIG_FALLBACK = "这张图太大，换一张小一点的";

/** 列表里只露身份的第一行。 */
function firstLine(value: string): string {
  return value.trim().split(/\r?\n/)[0]?.trim() ?? "";
}

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim() !== "") {
    return error.message;
  }
  return fallback;
}

interface EditorForm extends Record<CharacterField, string> {
  id?: string;
  name: string;
  gender: Gender;
  brief: string;
  image?: string | null;
}

function emptyForm(): EditorForm {
  return {
    name: "",
    gender: "",
    brief: "",
    personality: "",
    looks: "",
    abilities: "",
    likes: "",
    weaknesses: "",
    secrets: "",
  };
}

function formFor(entry: LibraryCharacter): EditorForm {
  return {
    id: entry.id,
    name: entry.name,
    gender: entry.gender,
    brief: entry.brief ?? "",
    personality: entry.personality,
    looks: entry.looks,
    abilities: entry.abilities,
    likes: entry.likes,
    weaknesses: entry.weaknesses,
    secrets: entry.secrets,
    image: entry.image,
  };
}

/** 只读取界面认识的字段，其它一律忽略。 */
function readSuggestedFields(
  raw: unknown,
): Partial<Record<CharacterField, string>> {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const record = raw as Record<string, unknown>;
  const result: Partial<Record<CharacterField, string>> = {};
  for (const field of CHARACTER_FIELD_KEYS) {
    const value = record[field];
    if (typeof value === "string" && value.trim() !== "") {
      result[field] = value.trim().slice(0, CHARACTER_FIELD_LIMITS[field]);
    }
  }
  return result;
}

function readError(payload: unknown): string | null {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof (payload as { error?: unknown }).error === "string"
  ) {
    return (payload as { error: string }).error;
  }
  return null;
}

/** 只读取生成模式返回的名字 / 性别 / 六栏。 */
function readGeneratedPatch(
  raw: unknown,
  fields: readonly CharacterGenerateField[],
): Partial<Record<CharacterGenerateField, string>> {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const record = raw as Record<string, unknown>;
  const patch: Partial<Record<CharacterGenerateField, string>> = {};
  for (const field of fields) {
    const value = record[field];
    if (typeof value !== "string") {
      continue;
    }
    if (field === "name") {
      const name = value.trim().slice(0, WORLD_LIMITS.characterName);
      if (name !== "") {
        patch.name = name;
      }
      continue;
    }
    if (field === "gender") {
      if (value === "female" || value === "male") {
        patch.gender = value;
      }
      continue;
    }
    const text = value.trim();
    if (text !== "") {
      patch[field] = text.slice(0, CHARACTER_FIELD_LIMITS[field]);
    }
  }
  return patch;
}

const fieldClass =
  "mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-[0.95rem] leading-relaxed text-ink placeholder:text-muted/60 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none";

const buttonClass =
  "flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40";

/**
 * 人物库独立页：列表、同页编辑、AI 补全、导入导出都在这。
 * 数据只在浏览器 localStorage 里，刷新后由 Provider 重新读。
 */
export default function CharactersPage() {
  const { characters, refresh } = useCharacterLibrary();
  const [form, setForm] = useState<EditorForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [panel, setPanel] = useState<"export" | "import" | null>(null);
  const [exportText, setExportText] = useState("");
  const [importText, setImportText] = useState("");
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [suggestions, setSuggestions] = useState<
    Partial<Record<CharacterField, string>>
  >({});
  const [polishTarget, setPolishTarget] = useState<{
    fields: CharacterField[];
    heading: string;
  } | null>(null);
  const [direction, setDirection] = useState("");
  const [polishing, setPolishing] = useState(false);
  const [polishError, setPolishError] = useState<string | null>(null);
  const [generatingBrief, setGeneratingBrief] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);

  const editorHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const exportRef = useRef<HTMLTextAreaElement | null>(null);
  const polishAbortRef = useRef<AbortController | null>(null);

  const closePolishDialog = useCallback(() => {
    polishAbortRef.current?.abort();
    polishAbortRef.current = null;
    setPolishTarget(null);
    setDirection("");
    setPolishError(null);
    setPolishing(false);
  }, []);

  // 导出面板打开时重新生成快照。
  useEffect(() => {
    if (panel !== "export") {
      return;
    }
    try {
      setExportText(exportLibrary());
      setListError(null);
    } catch (error) {
      setExportText("");
      setListError(messageOf(error, "导出人物库失败。"));
    }
  }, [panel, characters]);

  // 只读框打开后直接全选，方便复制。
  useEffect(() => {
    if (panel !== "export" || !exportRef.current) {
      return;
    }
    exportRef.current.focus();
    exportRef.current.select();
  }, [panel, exportText]);

  function focusEditor() {
    requestAnimationFrame(() => editorHeadingRef.current?.focus());
  }

  function clearImageState() {
    setUrlInput("");
    setFailedUrl(null);
    setImageError(null);
    setDragging(false);
  }

  function startCreate() {
    closePolishDialog();
    setForm(emptyForm());
    setSuggestions({});
    setFormError(null);
    setListError(null);
    setBriefError(null);
    setGeneratingBrief(false);
    clearImageState();
    setDeleteId(null);
    focusEditor();
  }

  function startEdit(entry: LibraryCharacter) {
    closePolishDialog();
    setForm(formFor(entry));
    setSuggestions({});
    setFormError(null);
    setListError(null);
    setBriefError(null);
    setGeneratingBrief(false);
    setUrlInput(entry.image && isHttpImageUrl(entry.image) ? entry.image : "");
    setFailedUrl(null);
    setImageError(null);
    setDragging(false);
    setDeleteId(null);
    focusEditor();
  }

  function cancelEditor() {
    closePolishDialog();
    setForm(null);
    setSuggestions({});
    setFormError(null);
    setBriefError(null);
    setGeneratingBrief(false);
    clearImageState();
  }

  function updateField<K extends keyof EditorForm>(
    key: K,
    value: EditorForm[K],
  ) {
    setForm((previous) =>
      previous ? { ...previous, [key]: value } : previous,
    );
    setFormError(null);
  }

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) {
      return;
    }
    if (form.name.trim() === "") {
      setFormError(EMPTY_EDITOR_ERROR);
      return;
    }

    try {
      saveCharacter({
        id: form.id,
        name: form.name,
        gender: form.gender,
        personality: form.personality,
        looks: form.looks,
        abilities: form.abilities,
        likes: form.likes,
        weaknesses: form.weaknesses,
        secrets: form.secrets,
        image: form.image,
        brief: form.brief,
      });
      refresh();
      cancelEditor();
      setListError(null);
      setDeleteId(null);
    } catch (error) {
      setFormError(messageOf(error, "保存失败，请再试一次。"));
    }
  }

  function handleDelete(entry: LibraryCharacter) {
    if (deleteId !== entry.id) {
      setDeleteId(entry.id);
      setListError(null);
      return;
    }
    try {
      removeCharacter(entry.id);
      refresh();
      if (form?.id === entry.id) {
        cancelEditor();
      }
      setDeleteId(null);
      setListError(null);
    } catch (error) {
      setListError(messageOf(error, "删除人物失败。"));
    }
  }

  async function applyImageFile(file: File, source: "file" | "drop") {
    if (!file.type.startsWith("image/")) {
      setImageError(source === "drop" ? DROP_NOT_IMAGE : "选一张图片进来");
      return;
    }
    setImageError(null);
    setDragging(false);
    try {
      const data = await compressImageFile(file);
      setForm((previous) =>
        previous ? { ...previous, image: data } : previous,
      );
      setUrlInput("");
      setFailedUrl(null);
    } catch (error) {
      // 失败时不动已有图片。
      setImageError(messageOf(error, IMAGE_TOO_BIG_FALLBACK));
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // 清空 value，重复选同一张图也能触发 change。
    event.target.value = "";
    if (!file) {
      return;
    }
    void applyImageFile(file, "file");
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    // 只有真正离开整块图片区时才收起高亮。
    if (
      event.currentTarget.contains(
        event.relatedTarget instanceof Node ? event.relatedTarget : null,
      )
    ) {
      return;
    }
    setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) {
      setImageError(DROP_NOT_IMAGE);
      return;
    }
    void applyImageFile(file, "drop");
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    const items = Array.from(event.clipboardData?.items ?? []);
    const imageItem = items.find(
      (item) => item.kind === "file" && item.type.startsWith("image/"),
    );
    const file = imageItem?.getAsFile();
    if (!file) {
      // 没有图片就交还给默认粘贴，不抢别处的文字。
      setImageError(PASTE_NOT_IMAGE);
      return;
    }
    event.preventDefault();
    void applyImageFile(file, "file");
  }

  function handleUrlChange(value: string) {
    setUrlInput(value);
    setFailedUrl(null);
    const trimmed = value.trim();
    if (trimmed === "") {
      setImageError(null);
      return;
    }
    setImageError(isHttpImageUrl(trimmed) ? null : IMAGE_URL_INVALID_MESSAGE);
  }

  function removeImage() {
    setForm((previous) =>
      previous ? { ...previous, image: null } : previous,
    );
    clearImageState();
  }

  const urlCandidate =
    isHttpImageUrl(urlInput) && urlInput.trim() !== failedUrl
      ? urlInput.trim()
      : "";
  const previewSource =
    urlCandidate !== ""
      ? urlCandidate
      : typeof form?.image === "string"
        ? form.image
        : undefined;

  function handlePreviewLoad() {
    if (urlCandidate === "") {
      return;
    }
    setForm((previous) =>
      previous ? { ...previous, image: urlCandidate } : previous,
    );
    setImageError(null);
  }

  function handlePreviewError() {
    if (urlCandidate === "") {
      return;
    }
    setFailedUrl(urlCandidate);
    setImageError(IMAGE_URL_FAILED_MESSAGE);
  }

  const briefText = form?.brief.trim() ?? "";
  const briefTooShort = briefText.length < 4;

  /**
   * 懒人路径：只补当前为空的栏位；已填的一个字都不动，也不自动保存。
   * 请求里的 fields 由客户端算好，不需要方向弹窗。
   */
  async function generateFromBrief() {
    if (!form || generatingBrief) {
      return;
    }
    const snippet = form.brief.trim().slice(0, CHARACTER_BRIEF_MAX_LENGTH);
    if (snippet.length < 4) {
      return;
    }

    const emptyFields: CharacterGenerateField[] = [];
    if (form.name.trim() === "") {
      emptyFields.push("name");
    }
    if (form.gender === "") {
      emptyFields.push("gender");
    }
    for (const field of CHARACTER_FIELD_KEYS) {
      if (form[field].trim() === "") {
        emptyFields.push(field);
      }
    }
    if (emptyFields.length === 0) {
      setBriefError("每一栏都写好了，不用再生成。");
      return;
    }

    setGeneratingBrief(true);
    setBriefError(null);
    try {
      const response = await fetch("/api/polish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          character: {
            name: form.name,
            gender: form.gender,
            personality: form.personality,
            looks: form.looks,
            abilities: form.abilities,
            likes: form.likes,
            weaknesses: form.weaknesses,
            secrets: form.secrets,
          },
          fields: emptyFields,
          brief: snippet,
        }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(readError(payload) ?? "生成失败，请再试一次。");
      }

      const rawFields =
        typeof payload === "object" &&
        payload !== null &&
        "fields" in payload
          ? (payload as { fields: unknown }).fields
          : {};
      const patch = readGeneratedPatch(rawFields, emptyFields);
      if (Object.keys(patch).length === 0) {
        throw new Error("模型没有给出可用的设定，请再试一次。");
      }

      setForm((previous) => {
        if (!previous) {
          return previous;
        }
        const next = { ...previous };
        if (patch.name !== undefined && next.name.trim() === "") {
          next.name = patch.name;
        }
        if (patch.gender !== undefined && next.gender === "") {
          next.gender = patch.gender as Gender;
        }
        for (const field of CHARACTER_FIELD_KEYS) {
          const value = patch[field];
          if (value !== undefined && next[field].trim() === "") {
            next[field] = value;
          }
        }
        return next;
      });
    } catch (error) {
      setBriefError(messageOf(error, "生成失败，请再试一次。"));
    } finally {
      setGeneratingBrief(false);
    }
  }

  const canPolishAll =
    form !== null &&
    (form.name.trim() !== "" || form.personality.trim() !== "");

  function openPolishAll() {
    if (!form || !canPolishAll || polishing || generatingBrief) {
      return;
    }
    setPolishError(null);
    setDirection("");
    setPolishTarget({
      fields: [...CHARACTER_FIELD_KEYS],
      heading: "想让这个人物朝哪个方向补？",
    });
  }

  function openPolishField(field: CharacterField) {
    if (!form || polishing || generatingBrief) {
      return;
    }
    // 该字段和名字都空时禁用。
    if (form[field].trim() === "" && form.name.trim() === "") {
      return;
    }
    const label = CHARACTER_FIELDS.find((item) => item.field === field)?.label;
    setPolishError(null);
    setDirection("");
    setPolishTarget({
      fields: [field],
      heading: `想让「${label ?? field}」往哪个方向补？`,
    });
  }

  async function submitPolish() {
    if (!form || polishTarget === null || polishing || generatingBrief) {
      return;
    }
    const target = polishTarget;
    const trimmedDirection = direction.trim().slice(0, 200);
    const controller = new AbortController();
    polishAbortRef.current = controller;
    setPolishing(true);
    setPolishError(null);

    try {
      const response = await fetch("/api/polish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          character: {
            name: form.name,
            gender: form.gender,
            personality: form.personality,
            looks: form.looks,
            abilities: form.abilities,
            likes: form.likes,
            weaknesses: form.weaknesses,
            secrets: form.secrets,
          },
          fields: target.fields,
          ...(trimmedDirection !== "" ? { direction: trimmedDirection } : {}),
        }),
        signal: controller.signal,
      });
      const payload: unknown = await response.json().catch(() => null);
      if (polishAbortRef.current !== controller) {
        return;
      }
      if (!response.ok) {
        throw new Error(readError(payload) ?? "补全失败，请再试一次。");
      }

      const fields =
        typeof payload === "object" &&
        payload !== null &&
        "fields" in payload
          ? readSuggestedFields((payload as { fields: unknown }).fields)
          : {};
      if (Object.keys(fields).length === 0) {
        throw new Error("模型没有给出可用的设定，请再试一次。");
      }

      if (target.fields.length === 1) {
        // 单栏：直接写进输入框，不自动保存。
        const field = target.fields[0];
        const value = fields[field];
        if (value !== undefined) {
          setForm((previous) =>
            previous ? { ...previous, [field]: value } : previous,
          );
        }
        setPolishTarget(null);
        setDirection("");
        setPolishError(null);
      } else {
        setSuggestions(fields);
        setPolishTarget(null);
        setDirection("");
        setPolishError(null);
      }
    } catch (error) {
      if (
        polishAbortRef.current !== controller ||
        (error instanceof DOMException && error.name === "AbortError")
      ) {
        return;
      }
      setPolishError(messageOf(error, "补全失败，请再试一次。"));
    } finally {
      if (polishAbortRef.current === controller) {
        polishAbortRef.current = null;
        setPolishing(false);
      }
    }
  }

  const suggestionFields = CHARACTER_FIELDS.filter(
    (item) => suggestions[item.field] !== undefined,
  );

  function applySuggestion(field: CharacterField) {
    const value = suggestions[field];
    if (value === undefined) {
      return;
    }
    setForm((previous) =>
      previous ? { ...previous, [field]: value } : previous,
    );
    setSuggestions((previous) => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  function skipSuggestion(field: CharacterField) {
    setSuggestions((previous) => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  function applyAllSuggestions() {
    setForm((previous) =>
      previous ? { ...previous, ...suggestions } : previous,
    );
    setSuggestions({});
  }

  function togglePanel(next: "export" | "import") {
    setPanel((current) => (current === next ? null : next));
    setDeleteId(null);
    setImportResult(null);
    setListError(null);
  }

  function runImport() {
    try {
      const result = importLibrary(importText);
      setImportResult(result);
      setListError(null);
      refresh();
    } catch (error) {
      setImportResult(null);
      setListError(messageOf(error, "导入人物库失败。"));
    }
  }

  return (
    <main className="mx-auto w-full max-w-[64rem] px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-serif text-2xl text-ink">人物库</h1>
          <p className="mt-1 text-sm text-muted">
            共 {characters.length} 个人物
          </p>
        </div>
        <button
          type="button"
          onClick={startCreate}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-4 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
        >
          新建人物
        </button>
      </header>

      {form ? (
        <section
          aria-labelledby="character-editor-title"
          className="mt-6 rounded-lg border border-accent/40 bg-surface/40 p-4 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id="character-editor-title"
              ref={editorHeadingRef}
              tabIndex={-1}
              className="font-serif text-lg text-ink focus:outline-none"
            >
              {form.id ? "编辑人物" : "新建人物"}
            </h2>
            <button
              type="button"
              onClick={openPolishAll}
              disabled={!canPolishAll || polishing || generatingBrief}
              title={canPolishAll ? undefined : "先写名字或身份，再让 AI 补"}
              className="flex min-h-[44px] items-center justify-center rounded-md border border-accent/60 bg-accent/10 px-4 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
            >
              {polishing && polishTarget !== null && polishTarget.fields.length > 1
                ? "正在补…"
                : "AI 补全整个人物"}
            </button>
          </div>

          {!canPolishAll ? (
            <p className="mt-2 text-xs leading-relaxed text-muted">
              先写名字或身份，再让 AI 补
            </p>
          ) : null}

          {suggestionFields.length > 0 ? (
            <section
              aria-labelledby="character-suggestions-title"
              className="mt-4 rounded-md border border-accent/40 bg-canvas/60 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3
                  id="character-suggestions-title"
                  className="text-sm text-ink"
                >
                  AI 的建议
                </h3>
                <button
                  type="button"
                  onClick={applyAllSuggestions}
                  className="flex min-h-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-4 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
                >
                  全部采用
                </button>
              </div>
              <ul className="mt-3 space-y-3">
                {suggestionFields.map((item) => (
                  <li
                    key={item.field}
                    className="rounded-md border border-line bg-surface/40 p-3"
                  >
                    <p className="text-sm text-ink">{item.label}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      原文：{form[item.field].trim() || "（空）"}
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-ink">
                      建议：{suggestions[item.field]}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => applySuggestion(item.field)}
                        className={buttonClass}
                      >
                        用这个
                      </button>
                      <button
                        type="button"
                        onClick={() => skipSuggestion(item.field)}
                        className={buttonClass}
                      >
                        跳过
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <form onSubmit={handleSave} className="mt-4 space-y-4" noValidate>
            <div>
              <label
                htmlFor="character-brief"
                className="text-sm text-ink/90"
              >
                一句话设定
              </label>
              <textarea
                id="character-brief"
                aria-label="一句话设定"
                rows={2}
                value={form.brief}
                maxLength={CHARACTER_BRIEF_MAX_LENGTH}
                onChange={(event) => {
                  updateField("brief", event.target.value);
                  setBriefError(null);
                }}
                className={fieldClass}
                placeholder="一句话说清这个人：多大、干什么的、什么样子、什么脾气"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void generateFromBrief();
                  }}
                  disabled={briefTooShort || generatingBrief || polishing}
                  className="flex min-h-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-4 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {generatingBrief ? "正在生成…" : "按这句话补全人物"}
                </button>
                {briefTooShort ? (
                  <p className="text-xs leading-relaxed text-muted">
                    先写一句话
                  </p>
                ) : null}
              </div>
              {briefError ? (
                <p role="alert" className="mt-2 text-sm text-red-300">
                  {briefError}
                </p>
              ) : null}
            </div>

            <div className="grid gap-4 min-[480px]:grid-cols-2">
              <div className="min-w-0">
                <label
                  htmlFor="character-name"
                  className="text-sm text-ink/90"
                >
                  名字
                </label>
                <input
                  id="character-name"
                  value={form.name}
                  maxLength={WORLD_LIMITS.characterName}
                  onChange={(event) =>
                    updateField("name", event.target.value)
                  }
                  className={fieldClass}
                  required
                />
              </div>
              <div className="min-w-0">
                <label
                  htmlFor="character-gender"
                  className="text-sm text-ink/90"
                >
                  性别
                </label>
                <select
                  id="character-gender"
                  value={form.gender}
                  onChange={(event) =>
                    updateField("gender", event.target.value as Gender)
                  }
                  className={fieldClass}
                >
                  <option value="">不指定</option>
                  <option value="female">女</option>
                  <option value="male">男</option>
                </select>
              </div>
            </div>

            {CHARACTER_FIELDS.map((item) => {
              const field = item.field;
              const fieldEmpty = form[field].trim() === "";
              const fieldPolishDisabled =
                polishing || generatingBrief || (fieldEmpty && form.name.trim() === "");
              return (
                <div key={field}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={`character-${field}`}
                      className="text-sm text-ink/90"
                    >
                      {item.label}
                    </label>
                    <button
                      type="button"
                      onClick={() => openPolishField(field)}
                      disabled={fieldPolishDisabled}
                      aria-label={`让 AI 补这个字段：${item.label}`}
                      title={
                        fieldPolishDisabled
                          ? "先写这个字段或名字，再让 AI 补"
                          : `让 AI 补这个字段：${item.label}`
                      }
                      className="flex min-h-[44px] items-center justify-center rounded-full border border-line px-3 text-[0.72rem] leading-none text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      AI
                    </button>
                  </div>
                  <textarea
                    id={`character-${field}`}
                    rows={field === "personality" || field === "looks" ? 3 : 2}
                    value={form[field]}
                    maxLength={item.limit}
                    onChange={(event) =>
                      updateField(field, event.target.value)
                    }
                    className={fieldClass}
                    placeholder={item.placeholder}
                    aria-describedby={
                      item.hint === "" ? undefined : `character-${field}-hint`
                    }
                  />
                  {item.hint === "" ? null : (
                    <p
                      id={`character-${field}-hint`}
                      className="mt-1 text-xs leading-relaxed text-muted"
                    >
                      {item.hint}
                    </p>
                  )}
                </div>
              );
            })}

            <fieldset className="rounded-md border border-line bg-canvas/40 p-3">
              <legend className="px-1 text-sm text-ink">图片（可选）</legend>
              <div
                role="group"
                aria-label="图片区：可以拖入图片，或聚焦后按 Ctrl+V 粘贴"
                tabIndex={0}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onPaste={handlePaste}
                className={`rounded-md border border-dashed p-3 transition-colors focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none ${
                  dragging
                    ? "border-accent bg-accent/10"
                    : "border-line bg-canvas/20"
                }`}
              >
                <div className="flex flex-wrap items-center gap-3">
                  <CharacterThumbnail
                    image={previewSource}
                    name={form.name}
                    className="h-16 w-16 rounded-xl text-lg"
                    onLoad={handlePreviewLoad}
                    onError={handlePreviewError}
                  />
                  <div className="min-w-0 flex-1">
                    <label className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-within:ring-2 focus-within:ring-accent/40">
                      选择图片
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleFileChange}
                        className="sr-only"
                      />
                    </label>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      {dragging
                        ? "松手就加上"
                        : "也可以把图片拖到这里，或聚焦这块按 Ctrl+V 粘贴。"}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      长边会自动压到 512 以内，存成 JPEG。
                    </p>
                  </div>
                </div>
              </div>

              <label
                htmlFor="character-image-url"
                className="mt-3 block text-sm text-ink/90"
              >
                粘贴图片地址
              </label>
              <input
                id="character-image-url"
                type="text"
                inputMode="url"
                value={urlInput}
                onChange={(event) => handleUrlChange(event.target.value)}
                placeholder="https://…"
                spellCheck={false}
                className={fieldClass}
              />

              {imageError ? (
                <p role="alert" className="mt-2 text-sm text-red-300">
                  {imageError}
                </p>
              ) : null}

              <div className="mt-3">
                <button
                  type="button"
                  onClick={removeImage}
                  disabled={typeof form.image !== "string"}
                  className={buttonClass}
                >
                  移除图片
                </button>
              </div>
            </fieldset>

            {formError ? (
              <p role="alert" className="text-sm text-red-300">
                {formError}
              </p>
            ) : null}

            <div className="flex flex-wrap justify-end gap-3">
              <button
                type="button"
                onClick={cancelEditor}
                className={buttonClass}
              >
                取消
              </button>
              <button
                type="submit"
                className="flex min-h-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-5 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
              >
                保存
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {listError ? (
        <p role="alert" className="mt-4 text-sm text-red-300">
          {listError}
        </p>
      ) : null}

      {characters.length === 0 ? (
        <p className="mt-8 rounded-md border border-line bg-surface/40 px-4 py-6 text-sm leading-relaxed text-muted">
          还没有人物。先建一个，之后写故事时可以直接取用。
        </p>
      ) : (
        <ul className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {characters.map((entry) => (
            <li key={entry.id} className="min-w-0">
              <article className="flex h-full flex-col gap-3 rounded-lg border border-line bg-surface/40 p-4">
                <div className="flex min-w-0 items-start gap-3">
                  <CharacterThumbnail
                    image={entry.image}
                    name={entry.name}
                    className="h-14 w-14 rounded-xl text-lg"
                  />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate font-serif text-[1.05rem] text-ink">
                      {entry.name}
                    </h2>
                    <p className="mt-0.5 text-xs text-muted">
                      {GENDER_LABELS[entry.gender]}
                    </p>
                    <p className="mt-1 truncate text-sm text-muted">
                      {firstLine(entry.personality) || "（还没写性格）"}
                    </p>
                  </div>
                </div>
                <div className="mt-auto flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => startEdit(entry)}
                    aria-label={`编辑 ${entry.name}`}
                    className={buttonClass}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(entry)}
                    aria-label={
                      deleteId === entry.id
                        ? `确认删除 ${entry.name}`
                        : `删除 ${entry.name}`
                    }
                    className={buttonClass}
                  >
                    {deleteId === entry.id ? "确认删除" : "删除"}
                  </button>
                </div>
              </article>
            </li>
          ))}
        </ul>
      )}

      <section
        aria-labelledby="library-transfer-title"
        className="mt-10 border-t border-line pt-6"
      >
        <h2
          id="library-transfer-title"
          className="font-serif text-base text-ink"
        >
          导入 / 导出
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          导出是一段 JSON；导入没有图片的旧备份也能用。
        </p>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            aria-expanded={panel === "export"}
            onClick={() => togglePanel("export")}
            className={buttonClass}
          >
            导出
          </button>
          <button
            type="button"
            aria-expanded={panel === "import"}
            onClick={() => togglePanel("import")}
            className={buttonClass}
          >
            导入
          </button>
        </div>

        {panel === "export" ? (
          <div className="mt-3 space-y-2">
            <label
              htmlFor="characters-export"
              className="block text-sm text-ink"
            >
              导出
            </label>
            <textarea
              id="characters-export"
              ref={exportRef}
              readOnly
              spellCheck={false}
              value={exportText}
              rows={8}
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
              htmlFor="characters-import"
              className="block text-sm text-ink"
            >
              导入
            </label>
            <textarea
              id="characters-import"
              onChange={(event) => {
                setImportText(event.target.value);
                setImportResult(null);
                setListError(null);
              }}
              spellCheck={false}
              value={importText}
              rows={8}
              placeholder="粘贴导出的人物库文字"
              className="w-full resize-y rounded-md border border-line bg-canvas px-3 py-2 font-mono text-xs leading-relaxed text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
            />
            <button
              type="button"
              onClick={runImport}
              className="flex min-h-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-4 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
            >
              导入
            </button>
            {importResult ? (
              <p role="status" className="text-sm text-accent">
                已加入 {importResult.added} 条，跳过 {importResult.skipped} 条
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      <p className="mt-8 text-sm text-muted">
        <Link
          href="/create"
          className="underline decoration-line underline-offset-4 hover:text-ink"
        >
          回到创建故事 →
        </Link>
      </p>

      {polishTarget ? (
        <AdviceDialog
          title="人物设定"
          heading={polishTarget.heading}
          hasExisting={polishTarget.fields.some(
            (field) => form !== null && form[field].trim() !== "",
          )}
          pendingLabel="正在补…"
          direction={direction}
          pending={polishing}
          error={polishError}
          onDirectionChange={(value) => setDirection(value.slice(0, 200))}
          onGenerate={() => {
            void submitPolish();
          }}
          onCancel={closePolishDialog}
          onClose={closePolishDialog}
        />
      ) : null}
    </main>
  );
}
