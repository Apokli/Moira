"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import AdviceButton, {
  type AdviceButtonProps,
} from "@/components/AdviceButton";
import {
  adviceLimitFor,
  formatAdviceTarget,
  type AdviceTarget,
} from "@/lib/advice";
import {
  exportLibrary,
  importLibrary,
  listCharacters,
  removeCharacter as removeLibraryCharacter,
  saveCharacter,
  type LibraryCharacter,
} from "@/lib/character-library";
import { saveGenerated } from "@/lib/generated-storage";
import { parseStory, type Story } from "@/lib/story";
import {
  HARSHNESS_LABELS,
  HARSHNESS_LEVELS,
  RELATIONSHIP_KINDS,
  RELATIONSHIP_KIND_LABELS,
  TONES,
  TONE_LABELS,
  WORLD_LIMITS,
  parseWorldBible,
  type Character,
  type Harshness,
  type Relationship,
  type RelationshipKind,
  type StepNumber,
  type Tone,
  type WorldBible,
} from "@/lib/world";
import {
  clearAll,
  loadDraft,
  loadWorld,
  saveDraft,
  saveWorld,
} from "@/lib/world-storage";

const STEP_LABELS: ReadonlyArray<{ step: StepNumber; label: string }> = [
  { step: 1, label: "起点" },
  { step: 2, label: "世界" },
  { step: 3, label: "人物" },
  { step: 4, label: "关系" },
  { step: 5, label: "确认" },
];

type CharacterTextField =
  | "identity"
  | "wants"
  | "fears"
  | "knows"
  | "savesEffort"
  | "body";

type RelationshipTextField = "tension" | "debt";

interface ValidationIssue {
  key: string;
  message: string;
}

function cleanText(value: string): string {
  return value.trim();
}

function cleanRules(items: string[]): { items: string[] } {
  return {
    items: items.map((rule) => rule.trim()).filter((rule) => rule !== ""),
  };
}

function optionalTextDisplay(value: string): string {
  return value.trim() !== "" ? value : "未填";
}

function optionalChoiceDisplay<T extends string>(
  value: T | "",
  labels: Record<T, string>,
): string {
  return value !== "" ? labels[value] : "未填";
}

/** 人物库列表里只露身份的第一行。 */
function firstLine(value: string): string {
  return value.trim().split(/\r?\n/)[0]?.trim() ?? "";
}

/** 可预期错误用自己的中文 message，其余用兜底句。 */
function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim() !== "") {
    return error.message;
  }
  return fallback;
}

function createEmptyCharacter(): Character {
  return {
    id: crypto.randomUUID(),
    name: "",
    identity: "",
    wants: "",
    fears: "",
    knows: "",
    savesEffort: "",
    body: "",
  };
}

function createEmptyBible(): WorldBible {
  const now = new Date().toISOString();
  return {
    version: 1,
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
    oneline: "",
    firstScene: "",
    world: {
      name: "",
      tone: "",
      harshness: "",
      rules: { items: [] },
    },
    characters: [createEmptyCharacter()],
    relationships: { items: [] },
  };
}

function fieldId(key: string): string {
  return `field-${key.replaceAll(".", "-")}`;
}

function characterLabel(character: Character, index: number): string {
  const name = character.name.trim();
  if (name !== "") {
    return name;
  }
  return index === 0 ? "主角" : `人物 ${index + 1}`;
}

function characterSlotLabel(index: number): string {
  return index === 0 ? "主角" : `人物 ${index + 1}`;
}

function validateStep(step: StepNumber, bible: WorldBible): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const { oneline, firstScene, world, characters, relationships } = bible;

  if (step === 1) {
    if (oneline.trim() === "") {
      issues.push({ key: "oneline", message: "一句话设定不能为空。" });
    } else if (oneline.length > WORLD_LIMITS.oneline) {
      issues.push({
        key: "oneline",
        message: `一句话设定最多 ${WORLD_LIMITS.oneline} 字。`,
      });
    }

    if (firstScene.trim() === "") {
      issues.push({ key: "firstScene", message: "第一个场景不能为空。" });
    } else if (firstScene.length > WORLD_LIMITS.firstScene) {
      issues.push({
        key: "firstScene",
        message: `第一个场景最多 ${WORLD_LIMITS.firstScene} 字。`,
      });
    }
  }

  if (step === 2) {
    if (world.name.length > WORLD_LIMITS.worldName) {
      issues.push({
        key: "world.name",
        message: `名字最多 ${WORLD_LIMITS.worldName} 字。`,
      });
    }

    if (world.rules.items.length > WORLD_LIMITS.rules) {
      issues.push({
        key: "world.rules",
        message: `最多 ${WORLD_LIMITS.rules} 条规则。`,
      });
    }
    world.rules.items.forEach((rule, index) => {
      if (rule.length > WORLD_LIMITS.rule) {
        issues.push({
          key: `world.rules.${index}`,
          message: `第 ${index + 1} 条规则最多 ${WORLD_LIMITS.rule} 字。`,
        });
      }
    });
  }

  if (step === 3) {
    if (characters.length === 0) {
      issues.push({ key: "characters", message: "至少要有一个人物。" });
    }
    if (characters.length > WORLD_LIMITS.characters) {
      issues.push({
        key: "characters",
        message: `最多 ${WORLD_LIMITS.characters} 个人物。`,
      });
    }

    const checks: Array<{
      field: CharacterTextField;
      limit: number;
      label: string;
    }> = [
      { field: "identity", limit: WORLD_LIMITS.identity, label: "谁、多大、干什么" },
      { field: "wants", limit: WORLD_LIMITS.wants, label: "想要什么" },
      { field: "fears", limit: WORLD_LIMITS.fears, label: "害怕什么" },
      { field: "knows", limit: WORLD_LIMITS.knows, label: "知道什么" },
      { field: "savesEffort", limit: WORLD_LIMITS.savesEffort, label: "怎么省力" },
      { field: "body", limit: WORLD_LIMITS.body, label: "外形或身体的一句话" },
    ];

    characters.forEach((character, index) => {
      const prefix = `第 ${index + 1} 个人物`;
      if (character.name.trim() === "") {
        issues.push({
          key: `characters.${character.id}.name`,
          message: `${prefix}：名字不能为空。`,
        });
      } else if (character.name.length > WORLD_LIMITS.characterName) {
        issues.push({
          key: `characters.${character.id}.name`,
          message: `${prefix}：名字最多 ${WORLD_LIMITS.characterName} 字。`,
        });
      }

      for (const check of checks) {
        if (character[check.field].length > check.limit) {
          issues.push({
            key: `characters.${character.id}.${check.field}`,
            message: `${prefix}：${check.label}最多 ${check.limit} 字。`,
          });
        }
      }
    });
  }

  if (step === 4) {
    if (relationships.items.length > WORLD_LIMITS.relationships) {
      issues.push({
        key: "relationships",
        message: `最多 ${WORLD_LIMITS.relationships} 条关系。`,
      });
    }

    const characterIds = new Set(characters.map((character) => character.id));
    relationships.items.forEach((relationship, index) => {
      const prefix = `第 ${index + 1} 条关系`;

      if (relationship.fromId === "") {
        issues.push({
          key: `relationships.${relationship.id}.fromId`,
          message: `${prefix}：请选择甲。`,
        });
      } else if (!characterIds.has(relationship.fromId)) {
        issues.push({
          key: `relationships.${relationship.id}.fromId`,
          message: `${prefix}：甲指向的人物不存在。`,
        });
      }

      if (relationship.toId === "") {
        issues.push({
          key: `relationships.${relationship.id}.toId`,
          message: `${prefix}：请选择乙。`,
        });
      } else if (!characterIds.has(relationship.toId)) {
        issues.push({
          key: `relationships.${relationship.id}.toId`,
          message: `${prefix}：乙指向的人物不存在。`,
        });
      }

      if (
        relationship.fromId !== "" &&
        relationship.fromId === relationship.toId
      ) {
        issues.push({
          key: `relationships.${relationship.id}.toId`,
          message: `${prefix}：甲和乙必须是不同的人物。`,
        });
      }

      if (!RELATIONSHIP_KINDS.some((kind) => kind.value === relationship.kind)) {
        issues.push({
          key: `relationships.${relationship.id}.kind`,
          message: `${prefix}：请选择一种关系。`,
        });
      }

      if (relationship.tension.length > WORLD_LIMITS.tension) {
        issues.push({
          key: `relationships.${relationship.id}.tension`,
          message: `${prefix}：一句张力最多 ${WORLD_LIMITS.tension} 字。`,
        });
      }
      if (relationship.debt.length > WORLD_LIMITS.debt) {
        issues.push({
          key: `relationships.${relationship.id}.debt`,
          message: `${prefix}：谁欠谁最多 ${WORLD_LIMITS.debt} 字。`,
        });
      }
    });
  }

  return issues;
}

function validateEverything(bible: WorldBible): ValidationIssue[] {
  return [
    ...validateStep(1, bible),
    ...validateStep(2, bible),
    ...validateStep(3, bible),
    ...validateStep(4, bible),
  ];
}

function stepForKey(key: string): StepNumber {
  if (key === "oneline" || key === "firstScene") {
    return 1;
  }
  if (key.startsWith("world")) {
    return 2;
  }
  if (key.startsWith("characters")) {
    return 3;
  }
  if (key.startsWith("relationships")) {
    return 4;
  }
  return 5;
}

function readServerError(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const error = (payload as { error?: unknown }).error;
  return typeof error === "string" && error.trim() !== "" ? error : null;
}

/** 建议里的 target 对象转成线上字符串；结构不对时返回 null。 */
function adviceWireOf(target: unknown): string | null {
  if (typeof target !== "object" || target === null) {
    return null;
  }
  const record = target as Record<string, unknown>;
  switch (record.kind) {
    case "oneline":
      return "oneline";
    case "firstScene":
      return "firstScene";
    case "worldName":
      return "world.name";
    case "worldRule":
      return typeof record.index === "number" && Number.isInteger(record.index)
        ? `world.rules[${record.index}]`
        : null;
    case "character":
      return typeof record.characterId === "string" &&
        typeof record.field === "string"
        ? `character:${record.characterId}:${record.field}`
        : null;
    case "relationship":
      return typeof record.relationshipId === "string" &&
        typeof record.field === "string"
        ? `relationship:${record.relationshipId}:${record.field}`
        : null;
    default:
      return null;
  }
}

/** 顾问接口里落在指定字段上的第一条建议；没有就返回空字符串。 */
function firstProposal(payload: unknown, wire: string): string {
  if (typeof payload !== "object" || payload === null) {
    return "";
  }
  const suggestions = (payload as { suggestions?: unknown }).suggestions;
  if (!Array.isArray(suggestions)) {
    return "";
  }
  for (const suggestion of suggestions) {
    if (typeof suggestion !== "object" || suggestion === null) {
      continue;
    }
    const record = suggestion as Record<string, unknown>;
    if (adviceWireOf(record.target) !== wire) {
      continue;
    }
    return typeof record.proposal === "string" ? record.proposal.trim() : "";
  }
  return "";
}

function fieldClassName(invalid: boolean): string {
  return [
    "w-full min-h-[44px] rounded-md border bg-surface px-3 py-2.5 font-serif text-[0.95rem] leading-relaxed text-ink transition-colors",
    "placeholder:text-muted/60 focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none",
    invalid ? "border-red-400/70" : "border-line",
  ].join(" ");
}

interface FieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  required?: boolean;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  hint?: string;
  error?: string;
  advice?: AdviceButtonProps;
}

function Field({
  id,
  label,
  value,
  onChange,
  maxLength,
  required = false,
  multiline = false,
  rows = 4,
  placeholder,
  hint,
  error,
  advice,
}: FieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [hint ? hintId : null, error ? errorId : null]
      .filter((item): item is string => item !== null)
      .join(" ") || undefined;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <label htmlFor={id} className="text-sm text-ink/90">
          {label}
          {required ? (
            <span className="ml-1 text-accent" aria-hidden="true">
              *
            </span>
          ) : null}
        </label>
        <span className="shrink-0 text-[0.7rem] text-muted" aria-hidden="true">
          {value.length}/{maxLength}
        </span>
      </div>
      {hint ? (
        <p id={hintId} className="mt-1 text-xs leading-relaxed text-muted">
          {hint}
        </p>
      ) : null}
      {multiline ? (
        <textarea
          id={id}
          rows={rows}
          value={value}
          maxLength={maxLength}
          required={required}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
          className={`${fieldClassName(Boolean(error))} mt-2 min-h-[7rem] resize-y`}
        />
      ) : (
        <input
          id={id}
          type="text"
          value={value}
          maxLength={maxLength}
          required={required}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
          className={`${fieldClassName(Boolean(error))} mt-2`}
        />
      )}
      {advice ? <AdviceButton {...advice} /> : null}
      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 text-sm text-red-300">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface OptionalChipsProps<T extends string> {
  id: string;
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | "";
  onChange: (value: T | "") => void;
  hint?: string;
  error?: string;
}

function OptionalChips<T extends string>({
  id,
  label,
  options,
  value,
  onChange,
  hint,
  error,
}: OptionalChipsProps<T>) {
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [hint ? hintId : null, error ? errorId : null]
      .filter((item): item is string => item !== null)
      .join(" ") || undefined;

  return (
    <div
      id={id}
      role="group"
      aria-labelledby={labelId}
      aria-describedby={describedBy}
      tabIndex={-1}
      className="rounded-md focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span id={labelId} className="text-sm text-ink/90">
          {label}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              title={selected ? "再点一次留空" : undefined}
              onClick={() => onChange(selected ? "" : option.value)}
              className={`inline-flex min-h-[44px] min-w-[4.5rem] items-center justify-center rounded-md border px-4 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none ${
                selected
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-line bg-surface text-muted hover:text-ink"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      {hint ? (
        <p id={hintId} className="mt-1 text-xs leading-relaxed text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 text-sm text-red-300">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function StepHeading({
  number,
  title,
  hint,
}: {
  number: StepNumber;
  title: string;
  hint: string;
}) {
  return (
    <div>
      <p className="text-xs tracking-[0.2em] text-muted">第 {number} 步</p>
      <h2
        id={`step-${number}-title`}
        className="mt-1 font-serif text-[1.35rem] leading-snug font-semibold tracking-wide text-ink"
      >
        {title}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">{hint}</p>
    </div>
  );
}

function Progress({ step }: { step: StepNumber }) {
  return (
    <nav aria-label="创建步骤" className="mt-6">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        {STEP_LABELS.map((item, index) => (
          <li key={item.step} className="flex items-center gap-2">
            {index > 0 ? (
              <span aria-hidden="true" className="text-line">
                ·
              </span>
            ) : null}
            <span
              aria-current={step === item.step ? "step" : undefined}
              className={
                step === item.step
                  ? "font-semibold text-accent"
                  : step > item.step
                    ? "text-ink/70"
                    : "text-muted"
              }
            >
              {item.step} {item.label}
            </span>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6rem_1fr] gap-3">
      <dt className="text-xs leading-6 text-muted">{label}</dt>
      <dd className="text-sm leading-6 whitespace-pre-wrap text-ink">
        {children}
      </dd>
    </div>
  );
}

export default function CreatePage() {
  const router = useRouter();
  const [bible, setBible] = useState<WorldBible | null>(null);
  const [step, setStepState] = useState<StepNumber>(1);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [advicePending, setAdvicePending] = useState<string | null>(null);
  const [adviceErrors, setAdviceErrors] = useState<Record<string, string>>({});
  const [library, setLibrary] = useState<LibraryCharacter[]>([]);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [libraryNotice, setLibraryNotice] = useState<
    Record<string, string | null>
  >({});
  const [librarySaved, setLibrarySaved] = useState<Record<string, boolean>>({});
  const [libraryFlashId, setLibraryFlashId] = useState<string | null>(null);
  const [libraryDeleteId, setLibraryDeleteId] = useState<string | null>(null);
  const [libraryPanel, setLibraryPanel] = useState<"export" | "import" | null>(
    null,
  );
  const [libraryExportText, setLibraryExportText] = useState("");
  const [libraryImportText, setLibraryImportText] = useState("");
  const [libraryImportResult, setLibraryImportResult] = useState<{
    added: number;
    skipped: number;
  } | null>(null);
  const [libraryImportError, setLibraryImportError] = useState<string | null>(
    null,
  );
  const libraryExportRef = useRef<HTMLTextAreaElement | null>(null);

  // 挂载后再读存储，避免服务端渲染与客户端生成的 id 不一致。
  useEffect(() => {
    const draft = loadDraft();
    if (draft) {
      setBible(draft.bible);
      setStepState(draft.step);
      return;
    }

    const storedWorld = loadWorld();
    if (storedWorld) {
      setBible(storedWorld);
      return;
    }

    setBible(createEmptyBible());
  }, []);

  // 任何一步的修改都自动写回草稿，刷新后连步骤号一起恢复。
  useEffect(() => {
    if (!bible) {
      return;
    }
    saveDraft(bible, step);
  }, [bible, step]);

  // 人物库同样只在挂载后读取；存储不可用时只留一行中文提示。
  useEffect(() => {
    try {
      setLibrary(listCharacters());
    } catch (error) {
      setLibrary([]);
      setLibraryError(errorText(error, "人物库读取失败。"));
    }
  }, []);

  // 导出面板打开时重新生成快照，并把文本全选，方便直接复制。
  useEffect(() => {
    if (libraryPanel !== "export") {
      return;
    }
    try {
      setLibraryExportText(exportLibrary());
      setLibraryError(null);
    } catch (error) {
      setLibraryExportText("");
      setLibraryError(errorText(error, "导出人物库失败。"));
    }
  }, [libraryPanel, library]);

  useEffect(() => {
    if (libraryPanel !== "export" || !libraryExportRef.current) {
      return;
    }
    libraryExportRef.current.focus();
    libraryExportRef.current.select();
  }, [libraryPanel, libraryExportText]);

  function markDirty() {
    setSaved(false);
    setFormError(null);
    setGenerateError(null);
  }

  function clearError(key: string) {
    setErrors((previous) => {
      if (!(key in previous)) {
        return previous;
      }
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }

  function updateOneline(value: string) {
    setBible((previous) =>
      previous ? { ...previous, oneline: value } : previous,
    );
    markDirty();
  }

  function updateFirstScene(value: string) {
    setBible((previous) =>
      previous ? { ...previous, firstScene: value } : previous,
    );
    markDirty();
  }

  function updateWorldName(value: string) {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            world: {
              ...previous.world,
              name: value,
            },
          }
        : previous,
    );
    markDirty();
  }

  function updateTone(value: Tone | "") {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            world: {
              ...previous.world,
              tone: value,
            },
          }
        : previous,
    );
    markDirty();
  }

  function updateHarshness(value: Harshness | "") {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            world: {
              ...previous.world,
              harshness: value,
            },
          }
        : previous,
    );
    markDirty();
  }

  function updateRules(items: string[]) {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            world: { ...previous.world, rules: { items } },
          }
        : previous,
    );
    markDirty();
  }

  function applyRuleProposal(index: number, proposal: string) {
    setBible((previous) => {
      if (!previous || index < 0) {
        return previous;
      }
      const rules = previous.world.rules.items;
      if (index < rules.length) {
        return {
          ...previous,
          world: {
            ...previous.world,
            rules: {
              items: rules.map((rule, ruleIndex) =>
                ruleIndex === index ? proposal : rule,
              ),
            },
          },
        };
      }
      if (index === rules.length && rules.length < WORLD_LIMITS.rules) {
        return {
          ...previous,
          world: {
            ...previous.world,
            rules: { items: [...rules, proposal] },
          },
        };
      }
      return previous;
    });
    markDirty();
  }

  function updateCharacterName(id: string, name: string) {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            characters: previous.characters.map((character) =>
              character.id === id ? { ...character, name } : character,
            ),
          }
        : previous,
    );
    markDirty();
  }

  function updateCharacterText(
    id: string,
    field: CharacterTextField,
    value: string,
  ) {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            characters: previous.characters.map((character) =>
              character.id === id
                ? ({ ...character, [field]: value } as Character)
                : character,
            ),
          }
        : previous,
    );
    markDirty();
  }

  function addCharacter() {
    setBible((previous) => {
      if (!previous || previous.characters.length >= WORLD_LIMITS.characters) {
        return previous;
      }
      return {
        ...previous,
        characters: [...previous.characters, createEmptyCharacter()],
      };
    });
    markDirty();
  }

  function removeCharacter(id: string) {
    setBible((previous) => {
      if (!previous || previous.characters.length <= 1) {
        return previous;
      }
      const remainingRelationships = previous.relationships.items.filter(
        (relationship) =>
          relationship.fromId !== id && relationship.toId !== id,
      );
      return {
        ...previous,
        characters: previous.characters.filter(
          (character) => character.id !== id,
        ),
        relationships: { items: remainingRelationships },
      };
    });
    setCollapsed((previous) => {
      if (!previous.has(id)) {
        return previous;
      }
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
    markDirty();
  }

  function refreshLibrary() {
    try {
      setLibrary(listCharacters());
      setLibraryError(null);
    } catch (error) {
      setLibrary([]);
      setLibraryError(errorText(error, "人物库读取失败。"));
    }
  }

  function saveToLibrary(character: Character) {
    if (character.name.trim() === "") {
      setLibraryNotice((previous) => ({
        ...previous,
        [character.id]: "先给这个人物起个名字",
      }));
      return;
    }

    try {
      const saved = saveCharacter({
        id: character.libraryId,
        name: character.name,
        identity: character.identity,
        wants: character.wants,
        fears: character.fears,
        knows: character.knows,
        savesEffort: character.savesEffort,
        body: character.body,
      });
      refreshLibrary();
      // 记住库里的 id：之后再存就是覆盖同一条，而不是新增。
      setBible((previous) =>
        previous
          ? {
              ...previous,
              characters: previous.characters.map((item) =>
                item.id === character.id
                  ? { ...item, libraryId: saved.id }
                  : item,
              ),
            }
          : previous,
      );
      markDirty();
      setLibraryNotice((previous) => ({ ...previous, [character.id]: null }));
      setLibrarySaved((previous) => ({ ...previous, [character.id]: true }));
      window.setTimeout(() => {
        setLibrarySaved((previous) => ({
          ...previous,
          [character.id]: false,
        }));
      }, 1200);
    } catch (error) {
      setLibraryNotice((previous) => ({
        ...previous,
        [character.id]: errorText(error, "存进人物库失败。"),
      }));
    }
  }

  function applyLibraryCharacter(entry: LibraryCharacter) {
    if (!bible) {
      return;
    }
    const target =
      bible.characters.find((character) => !collapsed.has(character.id)) ??
      bible.characters[0];
    if (!target) {
      return;
    }

    setBible((previous) =>
      previous
        ? {
            ...previous,
            characters: previous.characters.map((character) =>
              character.id === target.id
                ? {
                    ...character,
                    name: entry.name,
                    identity: entry.identity,
                    wants: entry.wants,
                    fears: entry.fears,
                    knows: entry.knows,
                    savesEffort: entry.savesEffort,
                    body: entry.body,
                    // 记住来源；卡片自己的 id 不变，两张卡可以指向同一条。
                    libraryId: entry.id,
                  }
                : character,
            ),
          }
        : previous,
    );
    markDirty();
    setLibraryDeleteId(null);
    setErrors((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(
          ([key]) => !key.startsWith(`characters.${target.id}.`),
        ),
      ),
    );
    setLibraryFlashId(target.id);
    window.setTimeout(() => {
      setLibraryFlashId((current) => (current === target.id ? null : current));
    }, 1200);
  }

  function deleteLibraryCharacter(id: string) {
    if (libraryDeleteId !== id) {
      setLibraryDeleteId(id);
      return;
    }
    try {
      removeLibraryCharacter(id);
      setLibraryDeleteId(null);
      refreshLibrary();
      setLibraryError(null);
    } catch (error) {
      setLibraryError(errorText(error, "删除人物失败。"));
    }
  }

  function toggleLibraryPanel(panel: "export" | "import") {
    setLibraryPanel((current) => (current === panel ? null : panel));
    setLibraryDeleteId(null);
    setLibraryImportResult(null);
    setLibraryImportError(null);
  }

  function handleLibraryImport() {
    try {
      const result = importLibrary(libraryImportText);
      setLibraryImportResult(result);
      setLibraryImportError(null);
      refreshLibrary();
    } catch (error) {
      setLibraryImportResult(null);
      setLibraryImportError(errorText(error, "导入人物库失败。"));
    }
  }

  function updateRelationship(
    id: string,
    patch: Partial<Pick<Relationship, "fromId" | "toId" | "kind">>,
  ) {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            relationships: {
              ...previous.relationships,
              items: previous.relationships.items.map((relationship) =>
                relationship.id === id
                  ? { ...relationship, ...patch }
                  : relationship,
              ),
            },
          }
        : previous,
    );
    markDirty();
  }

  function updateRelationshipText(
    id: string,
    field: RelationshipTextField,
    value: string,
  ) {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            relationships: {
              ...previous.relationships,
              items: previous.relationships.items.map((relationship) =>
                relationship.id === id
                  ? {
                      ...relationship,
                      [field]: value,
                    }
                  : relationship,
              ),
            },
          }
        : previous,
    );
    markDirty();
  }

  function addRelationship() {
    setBible((previous) => {
      if (
        !previous ||
        previous.relationships.items.length >= WORLD_LIMITS.relationships ||
        previous.characters.length < 2
      ) {
        return previous;
      }
      return {
        ...previous,
        relationships: {
          items: [
            ...previous.relationships.items,
            {
              id: crypto.randomUUID(),
              fromId: previous.characters[0].id,
              toId: previous.characters[1].id,
              kind: "opposed",
              tension: "",
              debt: "",
            },
          ],
        },
      };
    });
    markDirty();
  }

  function removeRelationship(id: string) {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            relationships: {
              items: previous.relationships.items.filter(
                (relationship) => relationship.id !== id,
              ),
            },
          }
        : previous,
    );
    markDirty();
  }

  /** 把建议写进目标字段；目标已不存在时静默忽略。 */
  function writeAdvice(target: AdviceTarget, proposal: string) {
    switch (target.kind) {
      case "oneline":
        updateOneline(proposal);
        clearError("oneline");
        break;
      case "firstScene":
        updateFirstScene(proposal);
        clearError("firstScene");
        break;
      case "worldName":
        updateWorldName(proposal);
        clearError("world.name");
        break;
      case "worldRule":
        applyRuleProposal(target.index, proposal);
        clearError(`world.rules.${target.index}`);
        break;
      case "character":
        updateCharacterText(target.characterId, target.field, proposal);
        clearError(`characters.${target.characterId}.${target.field}`);
        break;
      case "relationship":
        updateRelationshipText(target.relationshipId, target.field, proposal);
        clearError(`relationships.${target.relationshipId}.${target.field}`);
        break;
    }
  }

  /** 建议写入的输入元素 id；目标不存在时查不到元素，调用方跳过。 */
  function adviceFieldId(target: AdviceTarget): string {
    switch (target.kind) {
      case "oneline":
        return "field-oneline";
      case "firstScene":
        return "field-firstScene";
      case "worldName":
        return "field-world-name";
      case "worldRule":
        return `field-world-rules-${target.index}`;
      case "character":
        return fieldId(`characters.${target.characterId}.${target.field}`);
      case "relationship":
        return fieldId(
          `relationships.${target.relationshipId}.${target.field}`,
        );
    }
  }

  /** 写入后让这一格短暂描边，玩家能看到刚才改的是哪里。 */
  function flashAdviceField(id: string) {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const element = document.getElementById(id);
        if (!element) {
          return;
        }
        element.classList.add("ring-2", "ring-accent/60");
        window.setTimeout(() => {
          element.classList.remove("ring-2", "ring-accent/60");
        }, 1200);
      });
    });
  }

  async function requestAdvice(target: AdviceTarget) {
    if (!bible || advicePending !== null) {
      return;
    }

    const key = formatAdviceTarget(target);
    setAdvicePending(key);
    setAdviceErrors((previous) => {
      if (!(key in previous)) {
        return previous;
      }
      const next = { ...previous };
      delete next[key];
      return next;
    });

    try {
      const response = await fetch("/api/advise", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bible, focus: key }),
      });

      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!response.ok) {
        throw new Error(
          readServerError(payload) ?? `请求失败（${response.status}），请稍后再试。`,
        );
      }

      const proposal = firstProposal(payload, key).slice(
        0,
        adviceLimitFor(target),
      );
      if (proposal.trim() === "") {
        throw new Error("模型没有给出可用的内容，请再试一次。");
      }

      writeAdvice(target, proposal);
      flashAdviceField(adviceFieldId(target));
    } catch (error) {
      setAdviceErrors((previous) => ({
        ...previous,
        [key]:
          error instanceof Error && error.message.trim() !== ""
            ? error.message
            : "请求失败，请稍后再试。",
      }));
    } finally {
      setAdvicePending(null);
    }
  }

  function adviceButtonProps(
    target: AdviceTarget,
    label: string,
  ): AdviceButtonProps {
    const key = formatAdviceTarget(target);
    return {
      label,
      busy: advicePending === key,
      disabled: advicePending !== null,
      error: adviceErrors[key],
      onClick: () => {
        void requestAdvice(target);
      },
    };
  }

  /** 规则列表为空也能一键让 AI 写：先补一条空规则，再请求这一条。 */
  function addRuleWithAdvice() {
    if (!bible || advicePending !== null) {
      return;
    }
    const rules = bible.world.rules.items;
    if (rules.length >= WORLD_LIMITS.rules) {
      return;
    }
    updateRules([...rules, ""]);
    void requestAdvice({ kind: "worldRule", index: rules.length });
  }

  function toggleCharacter(id: string) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function focusField(key: string) {
    const id = fieldId(key);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const element = document.getElementById(id);
        if (!element) {
          return;
        }
        element.scrollIntoView({ block: "center" });
        if (element instanceof HTMLElement) {
          element.focus({ preventScroll: true });
        }
      });
    });
  }

  function showIssues(issues: ValidationIssue[]) {
    const next: Record<string, string> = {};
    for (const issue of issues) {
      if (!(issue.key in next)) {
        next[issue.key] = issue.message;
      }
    }
    setErrors(next);

    const first = issues[0];
    if (first.key.startsWith("characters.")) {
      const characterId = first.key.split(".")[1];
      setCollapsed((previous) => {
        if (!previous.has(characterId)) {
          return previous;
        }
        const nextCollapsed = new Set(previous);
        nextCollapsed.delete(characterId);
        return nextCollapsed;
      });
    }
    focusField(first.key);
  }

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!bible) {
      return;
    }
    if (step === 5) {
      handleSave();
      return;
    }

    const issues = validateStep(step, bible);
    if (issues.length > 0) {
      showIssues(issues);
      return;
    }

    setErrors({});
    setFormError(null);
    setStepState((step + 1) as StepNumber);
    scrollToTop();
  }

  function handleBack() {
    if (step === 1) {
      return;
    }
    setErrors({});
    setFormError(null);
    setStepState((step - 1) as StepNumber);
    scrollToTop();
  }

  function buildCleanBible(source: WorldBible): WorldBible {
    return {
      ...source,
      updatedAt: new Date().toISOString(),
      oneline: source.oneline.trim(),
      firstScene: source.firstScene.trim(),
      world: {
        name: cleanText(source.world.name),
        tone: source.world.tone,
        harshness: source.world.harshness,
        rules: cleanRules(source.world.rules.items),
      },
      characters: source.characters.map((character) => ({
        ...character,
        name: character.name.trim(),
        identity: cleanText(character.identity),
        wants: cleanText(character.wants),
        fears: cleanText(character.fears),
        knows: cleanText(character.knows),
        savesEffort: cleanText(character.savesEffort),
        body: cleanText(character.body),
      })),
      relationships: {
        items: source.relationships.items.map((relationship) => ({
          ...relationship,
          tension: cleanText(relationship.tension),
          debt: cleanText(relationship.debt),
        })),
      },
    };
  }

  function handleSave() {
    if (!bible) {
      return;
    }

    const cleaned = buildCleanBible(bible);

    const issues = validateEverything(cleaned);
    if (issues.length > 0) {
      setStepState(stepForKey(issues[0].key));
      showIssues(issues);
      return;
    }

    try {
      const validated = parseWorldBible(cleaned);
      if (!saveWorld(validated)) {
        setFormError("浏览器不允许写入本地存储，保存失败。草稿仍会尽量保留。");
        return;
      }
      setBible(validated);
      setErrors({});
      setFormError(null);
      setSaved(true);
      scrollToTop();
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "保存时遇到未知错误。",
      );
    }
  }

  async function handleGenerate() {
    if (!bible || generating) {
      return;
    }

    const cleaned = buildCleanBible(bible);

    const issues = validateEverything(cleaned);
    if (issues.length > 0) {
      setStepState(stepForKey(issues[0].key));
      showIssues(issues);
      return;
    }

    let validated: WorldBible;
    try {
      validated = parseWorldBible(cleaned);
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "世界数据校验失败。",
      );
      return;
    }

    setGenerating(true);
    setGenerateError(null);
    setFormError(null);
    setSaved(false);

    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bible: validated }),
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
        setGenerateError(
          readServerError(payload) ??
            `生成失败（${response.status}），请稍后再试。`,
        );
        return;
      }

      let story: Story;
      try {
        story = parseStory(record?.story);
      } catch {
        setGenerateError("生成的数据不完整，请稍后再试。");
        return;
      }

      if (!saveGenerated(story)) {
        setGenerateError("浏览器不允许写入本地存储，无法保存生成的故事。");
        return;
      }

      router.push(
        record?.provider === "mock" ? "/play?provider=mock" : "/play",
      );
    } catch {
      setGenerateError("网络中断，生成失败，请稍后再试。");
    } finally {
      setGenerating(false);
    }
  }

  function handleClear() {
    clearAll();
    setBible(createEmptyBible());
    setStepState(1);
    setErrors({});
    setFormError(null);
    setCollapsed(new Set());
    setSaved(false);
    setConfirmClear(false);
    scrollToTop();
  }

  if (!bible) {
    return (
      <main className="flex min-h-dvh w-full justify-center px-5 py-10 sm:py-20">
        <div className="w-full max-w-[32em]">
          <p className="text-sm text-muted">正在载入草稿…</p>
        </div>
      </main>
    );
  }

  const { world, characters } = bible;
  const relationships = bible.relationships.items;
  const canAddCharacter = characters.length < WORLD_LIMITS.characters;
  const canAddRelationship =
    characters.length >= 2 &&
    relationships.length < WORLD_LIMITS.relationships;

  function renderOriginStep() {
    return (
      <section aria-labelledby="step-1-title" className="mt-8 space-y-6">
        <StepHeading
          number={1}
          title="起点"
          hint="这是唯一必填的一步。一句话设定决定「这是谁的故事」，第一个场景决定故事的焦距。"
        />

        <Field
          id="field-oneline"
          label="一句话设定"
          value={bible!.oneline}
          maxLength={WORLD_LIMITS.oneline}
          required
          hint="这部小说，用一句话说，是谁想要什么？写不出就先写你现在最想看到的一个场面，我替你压成一句。"
          placeholder="例如：一个守夜人想留住第三次重复的夜晚。"
          error={errors.oneline}
          advice={adviceButtonProps({ kind: "oneline" }, "一句话设定")}
          onChange={(value) => {
            updateOneline(value);
            clearError("oneline");
          }}
        />

        <Field
          id="field-firstScene"
          label="第一个场景"
          value={bible!.firstScene}
          maxLength={WORLD_LIMITS.firstScene}
          required
          multiline
          rows={5}
          hint="你脑子里最先有的那个画面是什么？谁在哪、在做什么？"
          placeholder="例如：凌晨三点，她站在街口的雨里，等一个不会来的人。"
          error={errors.firstScene}
          advice={adviceButtonProps({ kind: "firstScene" }, "第一个场景")}
          onChange={(value) => {
            updateFirstScene(value);
            clearError("firstScene");
          }}
        />
      </section>
    );
  }

  function renderWorldStep() {
    return (
      <section aria-labelledby="step-2-title" className="mt-8 space-y-7">
        <StepHeading
          number={2}
          title="世界"
          hint="从这里开始没有必填项。留空的地方由模型决定。"
        />

        <Field
          id="field-world-name"
          label="名字"
          value={world.name}
          maxLength={WORLD_LIMITS.worldName}
          placeholder="留空就显示「未命名世界」"
          advice={adviceButtonProps({ kind: "worldName" }, "世界名字")}
          error={errors["world.name"]}
          onChange={(value) => {
            updateWorldName(value);
            clearError("world.name");
          }}
        />

        <OptionalChips
          id="field-world-tone"
          label="基调"
          options={TONES}
          value={world.tone}
          onChange={(value) => {
            updateTone(value);
            clearError("world.tone");
          }}
          hint="再点一次已选中的选项可以留空。"
          error={errors["world.tone"]}
        />

        <OptionalChips
          id="field-world-harshness"
          label="世界恶劣度"
          options={HARSHNESS_LEVELS}
          value={world.harshness}
          onChange={(value) => {
            updateHarshness(value);
            clearError("world.harshness");
          }}
          hint="冲突从哪来、代价有多真。再点一次可留空。"
          error={errors["world.harshness"]}
        />

        <div
          id="field-world-rules"
          role="group"
          aria-labelledby="world-rules-label"
          tabIndex={-1}
          className="rounded-md focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
        >
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span id="world-rules-label" className="text-sm text-ink/90">
              规则（可选）
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            最多 {WORLD_LIMITS.rules} 条，每条 {WORLD_LIMITS.rule} 字。写这个世界里不可能的事，或一旦发生就不会回头的事。
          </p>

          <div className="mt-3 space-y-2">
            {world.rules.items.map((rule, index) => {
              const key = `world.rules.${index}`;
              return (
                <div key={index}>
                  <label htmlFor={`field-world-rules-${index}`} className="sr-only">
                    第 {index + 1} 条规则
                  </label>
                  <input
                    id={`field-world-rules-${index}`}
                    type="text"
                    value={rule}
                    maxLength={WORLD_LIMITS.rule}
                    aria-invalid={errors[key] ? true : undefined}
                    aria-describedby={
                      errors[key] ? `field-world-rules-${index}-error` : undefined
                    }
                    placeholder="例如：说出死者的名字，就会听见回答。"
                    onChange={(event) => {
                      updateRules(
                        world.rules.items.map((item, itemIndex) =>
                          itemIndex === index ? event.target.value : item,
                        ),
                      );
                      clearError(key);
                    }}
                    className={fieldClassName(Boolean(errors[key]))}
                  />
                  <div className="mt-1.5 flex flex-wrap items-start justify-end gap-2">
                    <AdviceButton
                      {...adviceButtonProps(
                        { kind: "worldRule", index },
                        `规则 ${index + 1}`,
                      )}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        updateRules(
                          world.rules.items.filter(
                            (_, itemIndex) => itemIndex !== index,
                          ),
                        );
                        setErrors((previous) =>
                          Object.fromEntries(
                            Object.entries(previous).filter(
                              ([errorKey]) =>
                                !errorKey.startsWith("world.rules."),
                            ),
                          ),
                        );
                      }}
                      title="删除这条规则"
                      className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md border border-line px-3 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                    >
                      删除
                    </button>
                  </div>
                  {errors[key] ? (
                    <p
                      id={`field-world-rules-${index}-error`}
                      role="alert"
                      className="mt-1.5 text-sm text-red-300"
                    >
                      {errors[key]}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={world.rules.items.length >= WORLD_LIMITS.rules}
              title={
                world.rules.items.length >= WORLD_LIMITS.rules
                  ? `最多 ${WORLD_LIMITS.rules} 条规则`
                  : undefined
              }
              onClick={() => {
                if (world.rules.items.length >= WORLD_LIMITS.rules) {
                  return;
                }
                updateRules([...world.rules.items, ""]);
                markDirty();
              }}
              className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              ＋ 添加规则（{world.rules.items.length}/{WORLD_LIMITS.rules}）
            </button>
            {world.rules.items.length < WORLD_LIMITS.rules ? (
              <AdviceButton
                label="世界 · 规则（新增）"
                busy={
                  advicePending ===
                  formatAdviceTarget({
                    kind: "worldRule",
                    index: world.rules.items.length,
                  })
                }
                disabled={advicePending !== null}
                onClick={addRuleWithAdvice}
              />
            ) : null}
            {errors["world.rules"] ? (
              <p role="alert" className="text-sm text-red-300">
                {errors["world.rules"]}
              </p>
            ) : null}
          </div>
        </div>
      </section>
    );
  }

  function renderCharacterStep() {
    return (
      <section aria-labelledby="step-3-title" className="mt-8 space-y-6">
        <StepHeading
          number={3}
          title="人物"
          hint="第一个是主角，也就是用户操控的那个人。名字必填；其他字段可以空着，留空由模型决定。"
        />

        <div className="space-y-4">
          {characters.map((character, index) => {
            const isCollapsed = collapsed.has(character.id);
            const heading = characterLabel(character, index);
            return (
              <article
                key={character.id}
                className={`rounded-md border bg-surface/50 ${
                  libraryFlashId === character.id
                    ? "border-accent/60 ring-2 ring-accent/60"
                    : "border-line"
                }`}
              >
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => toggleCharacter(character.id)}
                    aria-expanded={!isCollapsed}
                    aria-controls={`character-body-${character.id}`}
                    className="flex min-h-[48px] min-w-0 flex-1 items-center justify-between gap-3 rounded-md px-4 py-2 text-left transition-colors hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                  >
                    <span className="text-sm text-muted">
                      {characterSlotLabel(index)}
                    </span>
                    <span className="truncate text-sm text-ink">{heading}</span>
                    <span aria-hidden="true" className="text-muted">
                      {isCollapsed ? "展开" : "收起"}
                    </span>
                  </button>
                  <div className="flex items-center gap-1">
                    {librarySaved[character.id] ? (
                      <span role="status" className="text-xs text-accent">
                        已存入
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => saveToLibrary(character)}
                      className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-3 text-xs text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                    >
                      存进人物库
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={characters.length <= 1}
                    title={
                      characters.length <= 1
                        ? "至少保留一个人物"
                        : "删除这个人物"
                    }
                    aria-label={
                      characters.length <= 1
                        ? `删除${heading}（至少保留一个人物）`
                        : `删除${heading}`
                    }
                    onClick={() => {
                      removeCharacter(character.id);
                      setErrors((previous) =>
                        Object.fromEntries(
                          Object.entries(previous).filter(
                            ([key]) => !key.includes(character.id),
                          ),
                        ),
                      );
                    }}
                    className="mr-2 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-line px-3 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    删除
                  </button>
                </div>

                {libraryNotice[character.id] ? (
                  <p
                    role="alert"
                    className="border-t border-line px-4 py-2 text-sm text-red-300"
                  >
                    {libraryNotice[character.id]}
                  </p>
                ) : null}

                {!isCollapsed ? (
                  <div
                    id={`character-body-${character.id}`}
                    className="space-y-4 border-t border-line px-4 py-4"
                  >
                    <Field
                      id={fieldId(`characters.${character.id}.name`)}
                      label="名字"
                      value={character.name}
                      maxLength={WORLD_LIMITS.characterName}
                      required
                      placeholder="这个人叫什么"
                      error={errors[`characters.${character.id}.name`]}
                      onChange={(value) => {
                        updateCharacterName(character.id, value);
                        clearError(`characters.${character.id}.name`);
                        setLibraryNotice((previous) =>
                          previous[character.id]
                            ? { ...previous, [character.id]: null }
                            : previous,
                        );
                      }}
                    />

                    <Field
                      id={fieldId(`characters.${character.id}.identity`)}
                      label="谁、多大、干什么"
                      value={character.identity}
                      maxLength={WORLD_LIMITS.identity}
                      advice={adviceButtonProps(
                        {
                          kind: "character",
                          characterId: character.id,
                          field: "identity",
                        },
                        "谁、多大、干什么",
                      )}
                      error={errors[`characters.${character.id}.identity`]}
                      onChange={(value) => {
                        updateCharacterText(
                          character.id,
                          "identity",
                          value,
                        );
                        clearError(`characters.${character.id}.identity`);
                      }}
                    />

                    <div className="space-y-4">
                      <Field
                        id={fieldId(`characters.${character.id}.wants`)}
                        label="想要什么"
                        value={character.wants}
                        maxLength={WORLD_LIMITS.wants}
                        advice={adviceButtonProps(
                          {
                            kind: "character",
                            characterId: character.id,
                            field: "wants",
                          },
                          "想要什么",
                        )}
                        error={errors[`characters.${character.id}.wants`]}
                        onChange={(value) => {
                          updateCharacterText(character.id, "wants", value);
                          clearError(`characters.${character.id}.wants`);
                        }}
                      />
                      <Field
                        id={fieldId(`characters.${character.id}.fears`)}
                        label="害怕什么"
                        value={character.fears}
                        maxLength={WORLD_LIMITS.fears}
                        hint="怕什么可以跳过。"
                        advice={adviceButtonProps(
                          {
                            kind: "character",
                            characterId: character.id,
                            field: "fears",
                          },
                          "害怕什么",
                        )}
                        error={errors[`characters.${character.id}.fears`]}
                        onChange={(value) => {
                          updateCharacterText(character.id, "fears", value);
                          clearError(`characters.${character.id}.fears`);
                        }}
                      />
                    </div>

                    <div className="space-y-4">
                      <Field
                        id={fieldId(`characters.${character.id}.knows`)}
                        label="知道什么"
                        value={character.knows}
                        maxLength={WORLD_LIMITS.knows}
                        hint="他知道谁的名字、不知道哪件事、误以为什么。"
                        advice={adviceButtonProps(
                          {
                            kind: "character",
                            characterId: character.id,
                            field: "knows",
                          },
                          "知道什么",
                        )}
                        error={errors[`characters.${character.id}.knows`]}
                        onChange={(value) => {
                          updateCharacterText(character.id, "knows", value);
                          clearError(`characters.${character.id}.knows`);
                        }}
                      />
                      <Field
                        id={fieldId(`characters.${character.id}.savesEffort`)}
                        label="怎么省力"
                        value={character.savesEffort}
                        maxLength={WORLD_LIMITS.savesEffort}
                        hint="她怎么省掉犹豫，比如「用已经想好了省掉犹豫」。"
                        advice={adviceButtonProps(
                          {
                            kind: "character",
                            characterId: character.id,
                            field: "savesEffort",
                          },
                          "怎么省力",
                        )}
                        error={errors[`characters.${character.id}.savesEffort`]}
                        onChange={(value) => {
                          updateCharacterText(
                            character.id,
                            "savesEffort",
                            value,
                          );
                          clearError(
                            `characters.${character.id}.savesEffort`,
                          );
                        }}
                      />
                    </div>

                    <Field
                      id={fieldId(`characters.${character.id}.body`)}
                      label="外形或身体的一句话"
                      value={character.body}
                      maxLength={WORLD_LIMITS.body}
                      hint="只说会反复用到的：身高、比例、穿什么、什么质感。"
                      advice={adviceButtonProps(
                        {
                          kind: "character",
                          characterId: character.id,
                          field: "body",
                        },
                        "外形或身体的一句话",
                      )}
                      error={errors[`characters.${character.id}.body`]}
                      onChange={(value) => {
                        updateCharacterText(character.id, "body", value);
                        clearError(`characters.${character.id}.body`);
                      }}
                    />
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={!canAddCharacter}
            title={
              canAddCharacter
                ? undefined
                : `最多 ${WORLD_LIMITS.characters} 个人物`
            }
            onClick={addCharacter}
            className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          >
            ＋ 添加人物（{characters.length}/{WORLD_LIMITS.characters}）
          </button>
          <p className="text-xs leading-relaxed text-muted">
            至少 1 个，最多 {WORLD_LIMITS.characters} 个。只剩一个人物时不能删除。
          </p>
        </div>

        {errors["characters"] ? (
          <p
            id="field-characters"
            tabIndex={-1}
            role="alert"
            className="text-sm text-red-300 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
          >
            {errors["characters"]}
          </p>
        ) : null}

        <section
          aria-labelledby="character-library-heading"
          className="rounded-md border border-line bg-surface/50 p-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 id="character-library-heading" className="text-sm text-ink">
              人物库（{library.length}）
            </h3>
            <span className="text-xs text-muted">只存在这台设备上</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            取用会覆盖这张卡里已写的内容，人物库里的那份不受影响
          </p>

          {libraryError ? (
            <p role="alert" className="mt-2 text-sm text-red-300">
              {libraryError}
            </p>
          ) : null}

          {library.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              还没有存过人物。写一个，点「存进人物库」。
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-line rounded-md border border-line">
              {library.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center gap-2 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-ink">{entry.name}</p>
                    <p className="truncate text-xs text-muted">
                      {firstLine(entry.identity) || "（还没写身份）"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => applyLibraryCharacter(entry)}
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md border border-line px-3 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                  >
                    取用
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteLibraryCharacter(entry.id)}
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md border border-line px-3 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                  >
                    {libraryDeleteId === entry.id ? "确认删除" : "删除"}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              aria-expanded={libraryPanel === "export"}
              onClick={() => toggleLibraryPanel("export")}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
            >
              导出
            </button>
            <button
              type="button"
              aria-expanded={libraryPanel === "import"}
              onClick={() => toggleLibraryPanel("import")}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
            >
              导入
            </button>
          </div>

          {libraryPanel === "export" ? (
            <div className="mt-3 space-y-2">
              <label
                htmlFor="field-character-library-export"
                className="block text-sm text-ink"
              >
                导出
              </label>
              <textarea
                id="field-character-library-export"
                ref={libraryExportRef}
                readOnly
                spellCheck={false}
                value={libraryExportText}
                rows={6}
                className="w-full resize-y rounded-md border border-line bg-canvas px-3 py-2 font-mono text-xs leading-relaxed text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
              />
              <p className="text-xs leading-relaxed text-muted">
                复制这段文字就是备份
              </p>
            </div>
          ) : null}

          {libraryPanel === "import" ? (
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
                  setLibraryImportText(event.target.value);
                  setLibraryImportResult(null);
                  setLibraryImportError(null);
                }}
                spellCheck={false}
                value={libraryImportText}
                rows={6}
                placeholder="粘贴导出的人物库文字"
                className="w-full resize-y rounded-md border border-line bg-canvas px-3 py-2 font-mono text-xs leading-relaxed text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
              />
              <button
                type="button"
                onClick={handleLibraryImport}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-4 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
              >
                导入
              </button>
              {libraryImportResult ? (
                <p role="status" className="text-sm text-accent">
                  已加入 {libraryImportResult.added} 条，跳过{" "}
                  {libraryImportResult.skipped} 条
                </p>
              ) : null}
              {libraryImportError ? (
                <p role="alert" className="text-sm text-red-300">
                  {libraryImportError}
                </p>
              ) : null}
            </div>
          ) : null}
        </section>
      </section>
    );
  }

  function renderRelationshipStep() {
    return (
      <section aria-labelledby="step-4-title" className="mt-8 space-y-6">
        <StepHeading
          number={4}
          title="关系"
          hint="把人物两两连起来，写下他们之间最紧的那根线。"
        />

        <div className="rounded-md border border-accent/30 bg-surface px-4 py-3">
          <p className="text-sm leading-relaxed text-muted">
            可以跳过：不加关系也可以开始。
          </p>
        </div>

        {characters.length < 2 ? (
          <p className="text-sm leading-relaxed text-muted">
            至少需要两个人物才能添加关系。你可以直接进入下一步。
          </p>
        ) : (
          <>
            <div className="space-y-4">
              {relationships.map((relationship, index) => {
                const fromName = characters.find(
                  (character) => character.id === relationship.fromId,
                );
                const toName = characters.find(
                  (character) => character.id === relationship.toId,
                );
                return (
                  <article
                    key={relationship.id}
                    className="rounded-md border border-line bg-surface/50 p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-sm text-ink">关系 {index + 1}</h3>
                      <button
                        type="button"
                        onClick={() => {
                          removeRelationship(relationship.id);
                          setErrors((previous) =>
                            Object.fromEntries(
                              Object.entries(previous).filter(
                                ([key]) => !key.includes(relationship.id),
                              ),
                            ),
                          );
                        }}
                        title="删除这条关系"
                        className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-line px-3 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                      >
                        删除
                      </button>
                    </div>

                    <div className="mt-3 grid gap-4 min-[480px]:grid-cols-2">
                      <div>
                        <label
                          htmlFor={fieldId(`relationships.${relationship.id}.fromId`)}
                          className="text-sm text-ink/90"
                        >
                          甲
                        </label>
                        <select
                          id={fieldId(`relationships.${relationship.id}.fromId`)}
                          value={relationship.fromId}
                          aria-invalid={
                            errors[`relationships.${relationship.id}.fromId`]
                              ? true
                              : undefined
                          }
                          onChange={(event) => {
                            updateRelationship(relationship.id, {
                              fromId: event.target.value,
                            });
                            clearError(
                              `relationships.${relationship.id}.fromId`,
                            );
                          }}
                          className={`${fieldClassName(
                            Boolean(
                              errors[`relationships.${relationship.id}.fromId`],
                            ),
                          )} mt-2`}
                        >
                          <option value="">请选择</option>
                          {characters.map((character, characterIndex) => (
                            <option key={character.id} value={character.id}>
                              {characterLabel(character, characterIndex)}
                            </option>
                          ))}
                        </select>
                        {errors[`relationships.${relationship.id}.fromId`] ? (
                          <p role="alert" className="mt-1.5 text-sm text-red-300">
                            {errors[`relationships.${relationship.id}.fromId`]}
                          </p>
                        ) : null}
                      </div>

                      <div>
                        <label
                          htmlFor={fieldId(`relationships.${relationship.id}.toId`)}
                          className="text-sm text-ink/90"
                        >
                          乙
                        </label>
                        <select
                          id={fieldId(`relationships.${relationship.id}.toId`)}
                          value={relationship.toId}
                          aria-invalid={
                            errors[`relationships.${relationship.id}.toId`]
                              ? true
                              : undefined
                          }
                          onChange={(event) => {
                            updateRelationship(relationship.id, {
                              toId: event.target.value,
                            });
                            clearError(
                              `relationships.${relationship.id}.toId`,
                            );
                          }}
                          className={`${fieldClassName(
                            Boolean(
                              errors[`relationships.${relationship.id}.toId`],
                            ),
                          )} mt-2`}
                        >
                          <option value="">请选择</option>
                          {characters.map((character, characterIndex) => (
                            <option key={character.id} value={character.id}>
                              {characterLabel(character, characterIndex)}
                            </option>
                          ))}
                        </select>
                        {errors[`relationships.${relationship.id}.toId`] ? (
                          <p role="alert" className="mt-1.5 text-sm text-red-300">
                            {errors[`relationships.${relationship.id}.toId`]}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <fieldset className="mt-4">
                      <legend className="text-sm text-ink/90">关系</legend>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {RELATIONSHIP_KINDS.map((kind) => (
                          <label key={kind.value} className="cursor-pointer">
                            <input
                              type="radio"
                              name={`kind-${relationship.id}`}
                              value={kind.value}
                              checked={relationship.kind === kind.value}
                              onChange={() => {
                                updateRelationship(relationship.id, {
                                  kind: kind.value as RelationshipKind,
                                });
                                clearError(
                                  `relationships.${relationship.id}.kind`,
                                );
                              }}
                              className="peer sr-only"
                            />
                            <span className="inline-flex min-h-[44px] min-w-[4rem] items-center justify-center rounded-md border border-line bg-surface px-4 text-sm text-muted transition-colors peer-checked:border-accent peer-checked:text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent/40 peer-focus-visible:outline-none">
                              {kind.label}
                            </span>
                          </label>
                        ))}
                      </div>
                    </fieldset>

                    <div className="mt-4 space-y-4">
                      <Field
                        id={fieldId(`relationships.${relationship.id}.tension`)}
                        label="一句张力"
                        value={relationship.tension}
                        maxLength={WORLD_LIMITS.tension}
                        hint="可留空。写他们之间最不能说破的那句话。"
                        advice={adviceButtonProps(
                          {
                            kind: "relationship",
                            relationshipId: relationship.id,
                            field: "tension",
                          },
                          "一句张力",
                        )}
                        error={errors[`relationships.${relationship.id}.tension`]}
                        onChange={(value) => {
                          updateRelationshipText(
                            relationship.id,
                            "tension",
                            value,
                          );
                          clearError(
                            `relationships.${relationship.id}.tension`,
                          );
                        }}
                      />
                      <Field
                        id={fieldId(`relationships.${relationship.id}.debt`)}
                        label="谁欠谁"
                        value={relationship.debt}
                        maxLength={WORLD_LIMITS.debt}
                        hint="一个动作、一句没说出口的话、一次没还的让步。"
                        advice={adviceButtonProps(
                          {
                            kind: "relationship",
                            relationshipId: relationship.id,
                            field: "debt",
                          },
                          "谁欠谁",
                        )}
                        error={errors[`relationships.${relationship.id}.debt`]}
                        onChange={(value) => {
                          updateRelationshipText(
                            relationship.id,
                            "debt",
                            value,
                          );
                          clearError(`relationships.${relationship.id}.debt`);
                        }}
                      />
                    </div>

                    <p className="mt-3 text-xs text-muted">
                      {fromName
                        ? characterLabel(fromName, characters.indexOf(fromName))
                        : "甲未选择"}
                      {" — "}
                      {RELATIONSHIP_KIND_LABELS[relationship.kind]}
                      {" — "}
                      {toName
                        ? characterLabel(toName, characters.indexOf(toName))
                        : "乙未选择"}
                    </p>
                  </article>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={!canAddRelationship}
                title={
                  canAddRelationship
                    ? undefined
                    : `最多 ${WORLD_LIMITS.relationships} 条关系`
                }
                onClick={addRelationship}
                className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              >
                ＋ 添加关系（{relationships.length}/{WORLD_LIMITS.relationships}）
              </button>
              <p className="text-xs leading-relaxed text-muted">
                最多 {WORLD_LIMITS.relationships} 条。
              </p>
            </div>
          </>
        )}

        {errors["relationships"] ? (
          <p
            id="field-relationships"
            tabIndex={-1}
            role="alert"
            className="text-sm text-red-300 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
          >
            {errors["relationships"]}
          </p>
        ) : null}
      </section>
    );
  }

  function renderConfirmStep() {
    return (
      <section aria-labelledby="step-5-title" className="mt-8 space-y-6">
        <StepHeading
          number={5}
          title="确认"
          hint="回看一下。空字段会显示「未填」。"
        />

        <section
          aria-labelledby="summary-origin-heading"
          className="rounded-md border border-line bg-surface/50 p-4"
        >
          <h3 id="summary-origin-heading" className="text-sm font-semibold text-ink">
            起点
          </h3>
          <dl className="mt-3 space-y-2">
            <SummaryRow label="一句话设定">
              {bible!.oneline.trim() === "" ? "未填" : bible!.oneline}
            </SummaryRow>
            <SummaryRow label="第一个场景">
              {bible!.firstScene.trim() === "" ? "未填" : bible!.firstScene}
            </SummaryRow>
          </dl>
        </section>

        <section
          aria-labelledby="summary-world-heading"
          className="rounded-md border border-line bg-surface/50 p-4"
        >
          <h3 id="summary-world-heading" className="text-sm font-semibold text-ink">
            世界
          </h3>
          <dl className="mt-3 space-y-2">
            <SummaryRow label="名字">
              {world.name.trim() !== "" ? world.name : "未填"}
            </SummaryRow>
            <SummaryRow label="基调">
              {optionalChoiceDisplay(world.tone, TONE_LABELS)}
            </SummaryRow>
            <SummaryRow label="恶劣度">
              {optionalChoiceDisplay(world.harshness, HARSHNESS_LABELS)}
            </SummaryRow>
            <SummaryRow label="规则">
              {world.rules.items.filter((rule) => rule.trim() !== "").length ===
              0 ? (
                "未填"
              ) : (
                <ol className="list-decimal space-y-1 pl-4">
                  {world.rules.items
                    .filter((rule) => rule.trim() !== "")
                    .map((rule, index) => (
                      <li key={index}>{rule}</li>
                    ))}
                </ol>
              )}
            </SummaryRow>
          </dl>
        </section>

        <section
          aria-labelledby="summary-characters-heading"
          className="rounded-md border border-line bg-surface/50 p-4"
        >
          <h3
            id="summary-characters-heading"
            className="text-sm font-semibold text-ink"
          >
            人物（{characters.length}）
          </h3>
          <div className="mt-3 space-y-4">
            {characters.map((character, index) => (
              <div
                key={character.id}
                className="border-t border-line pt-3 first:border-t-0 first:pt-0"
              >
                <p className="text-sm text-ink">
                  {index + 1}. {character.name.trim() || "未命名"}
                  <span className="ml-2 text-xs text-muted">
                    {characterSlotLabel(index)}
                  </span>
                </p>
                <dl className="mt-1.5 space-y-1">
                  <SummaryRow label="谁、多大、干什么">
                    {optionalTextDisplay(character.identity)}
                  </SummaryRow>
                  <SummaryRow label="想要什么">
                    {optionalTextDisplay(character.wants)}
                  </SummaryRow>
                  <SummaryRow label="害怕什么">
                    {optionalTextDisplay(character.fears)}
                  </SummaryRow>
                  <SummaryRow label="知道什么">
                    {optionalTextDisplay(character.knows)}
                  </SummaryRow>
                  <SummaryRow label="怎么省力">
                    {optionalTextDisplay(character.savesEffort)}
                  </SummaryRow>
                  <SummaryRow label="外形">
                    {optionalTextDisplay(character.body)}
                  </SummaryRow>
                </dl>
              </div>
            ))}
          </div>
        </section>

        <section
          aria-labelledby="summary-relationships-heading"
          className="rounded-md border border-line bg-surface/50 p-4"
        >
          <h3
            id="summary-relationships-heading"
            className="text-sm font-semibold text-ink"
          >
            关系（{relationships.length}）
          </h3>
          {relationships.length === 0 ? (
            <p className="mt-3 text-sm text-muted">未填（可以跳过）。</p>
          ) : (
            <ul className="mt-3 space-y-4">
              {relationships.map((relationship) => {
                const fromName =
                  characters.find(
                    (character) => character.id === relationship.fromId,
                  )?.name.trim() || "未命名人物";
                const toName =
                  characters.find(
                    (character) => character.id === relationship.toId,
                  )?.name.trim() || "未命名人物";
                return (
                  <li key={relationship.id} className="text-sm text-ink">
                    <p>
                      {fromName} — {RELATIONSHIP_KIND_LABELS[relationship.kind]} —{" "}
                      {toName}
                    </p>
                    <dl className="mt-1.5 space-y-1">
                      <SummaryRow label="一句张力">
                        {optionalTextDisplay(relationship.tension)}
                      </SummaryRow>
                      <SummaryRow label="谁欠谁">
                        {optionalTextDisplay(relationship.debt)}
                      </SummaryRow>
                    </dl>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {saved ? (
          <div
            role="status"
            className="rounded-md border border-accent/40 bg-surface px-4 py-3 text-sm leading-relaxed text-accent"
          >
            已保存到本地。{" "}
            <Link
              href="/"
              className="underline decoration-accent/50 underline-offset-4 hover:decoration-accent focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
            >
              回到故事
            </Link>
          </div>
        ) : null}

        {formError ? (
          <p
            role="alert"
            className="rounded-md border border-red-400/50 bg-surface px-4 py-3 text-sm leading-relaxed text-red-300"
          >
            {formError}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              setStepState(1);
              setErrors({});
              setFormError(null);
              scrollToTop();
            }}
            className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
          >
            返回修改
          </button>

          {confirmClear ? (
            <div className="flex flex-wrap items-center gap-3 rounded-md border border-red-400/50 bg-surface px-3 py-2">
              <p className="text-sm text-red-300">
                会清空草稿和已保存的世界，无法撤销。
              </p>
              <button
                type="button"
                onClick={handleClear}
                className="flex min-h-[44px] items-center justify-center rounded-md border border-red-400/60 px-3 text-sm text-red-300 transition-colors hover:bg-red-400/10 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
              >
                确认清空
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-3 text-sm text-muted transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
            >
              清空重填
            </button>
          )}
        </div>

        <p className="text-xs leading-relaxed text-muted">
          点下方「保存」写入这台设备的浏览器；资料不会上传。
        </p>

        <div className="rounded-md border border-line bg-surface/50 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleGenerate}
              disabled={generating}
              aria-busy={generating}
              className="flex min-h-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-5 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            >
              {generating ? "正在写…" : "生成第一幕"}
            </button>
            <p className="text-xs leading-relaxed text-muted">
              用当前设定让模型写出第一幕，成功后进入播放页。
            </p>
          </div>
          {generating ? (
            <p className="mt-2 text-sm leading-relaxed text-muted">
              正在把世界与人物交给模型，请稍等。
            </p>
          ) : null}
          {generateError ? (
            <p
              role="alert"
              className="mt-3 rounded-md border border-red-400/50 bg-surface px-3 py-2 text-sm leading-relaxed text-red-300"
            >
              {generateError}
            </p>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <main className="flex min-h-dvh w-full justify-center px-5 pt-6 pb-36 sm:pt-20 sm:pb-32">
      <form
        noValidate
        onSubmit={handleSubmit}
        className="w-full max-w-[32em]"
        aria-label="创建故事"
      >
        <header className="mb-2">
          <h1 className="font-serif text-[1.3rem] leading-snug font-semibold tracking-wide text-ink">
            创建故事
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            从起点开始。第 2 步起都可以留空，留空的地方由模型补；草稿会自动留在浏览器里。
          </p>
        </header>

        <Progress step={step} />

        {step === 1 ? renderOriginStep() : null}
        {step === 2 ? renderWorldStep() : null}
        {step === 3 ? renderCharacterStep() : null}
        {step === 4 ? renderRelationshipStep() : null}
        {step === 5 ? renderConfirmStep() : null}

        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-canvas/95 backdrop-blur sm:pl-16">
          <div className="mx-auto flex w-full max-w-[32em] items-center justify-between gap-3 px-5 py-3">
            <button
              type="button"
              onClick={handleBack}
              disabled={step === 1}
              title={step === 1 ? "已经是第一步" : undefined}
              className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-ink transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:border-line/60 disabled:text-muted/50"
            >
              上一步
            </button>
            <button
              type="submit"
              className="flex min-h-[44px] items-center justify-center rounded-md border border-accent/70 bg-accent/10 px-5 text-sm text-accent transition-colors hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
            >
              {step === 5 ? "保存" : "下一步"}
            </button>
          </div>
        </div>
      </form>
    </main>
  );
}
