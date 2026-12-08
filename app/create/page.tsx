"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import {
  RELATIONSHIP_KINDS,
  RELATIONSHIP_KIND_LABELS,
  TONES,
  TONE_LABELS,
  WORLD_LIMITS,
  parseWorldBible,
  type Character,
  type Relationship,
  type RelationshipKind,
  type StepNumber,
  type Tone,
  type WorldBible,
  type WorldMeta,
} from "@/lib/world";
import {
  clearAll,
  loadDraft,
  loadWorld,
  saveDraft,
  saveWorld,
} from "@/lib/world-storage";

const STEP_LABELS: ReadonlyArray<{ step: StepNumber; label: string }> = [
  { step: 1, label: "世界" },
  { step: 2, label: "人物" },
  { step: 3, label: "关系" },
  { step: 4, label: "确认" },
];

interface ValidationIssue {
  key: string;
  message: string;
}

function createEmptyCharacter(): Character {
  return {
    id: crypto.randomUUID(),
    name: "",
    position: "",
    wants: "",
    fears: "",
    secret: "",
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
    world: { name: "", premise: "", tone: "cold", rules: [] },
    characters: [createEmptyCharacter()],
    relationships: [],
  };
}

function fieldId(key: string): string {
  return `field-${key.replaceAll(".", "-")}`;
}

function characterLabel(character: Character, index: number): string {
  const name = character.name.trim();
  return name === "" ? `人物 ${index + 1}` : name;
}

function validateStep(step: StepNumber, bible: WorldBible): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const { world, characters, relationships } = bible;

  if (step === 1) {
    if (world.name.trim() === "") {
      issues.push({ key: "world.name", message: "名字不能为空。" });
    } else if (world.name.length > WORLD_LIMITS.worldName) {
      issues.push({
        key: "world.name",
        message: `名字最多 ${WORLD_LIMITS.worldName} 字。`,
      });
    }

    if (world.premise.trim() === "") {
      issues.push({ key: "world.premise", message: "一句话前提不能为空。" });
    } else if (world.premise.length > WORLD_LIMITS.premise) {
      issues.push({
        key: "world.premise",
        message: `一句话前提最多 ${WORLD_LIMITS.premise} 字。`,
      });
    }

    if (!TONES.some((tone) => tone.value === world.tone)) {
      issues.push({ key: "world.tone", message: "请选择一个基调。" });
    }

    if (world.rules.length > WORLD_LIMITS.rules) {
      issues.push({
        key: "world.rules",
        message: `最多 ${WORLD_LIMITS.rules} 条规则。`,
      });
    }
    world.rules.forEach((rule, index) => {
      if (rule.length > WORLD_LIMITS.rule) {
        issues.push({
          key: `world.rules.${index}`,
          message: `第 ${index + 1} 条规则最多 ${WORLD_LIMITS.rule} 字。`,
        });
      }
    });
  }

  if (step === 2) {
    if (characters.length === 0) {
      issues.push({ key: "characters", message: "至少要有一个人物。" });
    }
    if (characters.length > WORLD_LIMITS.characters) {
      issues.push({
        key: "characters",
        message: `最多 ${WORLD_LIMITS.characters} 个人物。`,
      });
    }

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

      const checks: Array<{
        field: "position" | "wants" | "fears" | "secret" | "body";
        limit: number;
        label: string;
      }> = [
        { field: "position", limit: WORLD_LIMITS.position, label: "身份或位置" },
        { field: "wants", limit: WORLD_LIMITS.wants, label: "想要什么" },
        { field: "fears", limit: WORLD_LIMITS.fears, label: "害怕什么" },
        { field: "secret", limit: WORLD_LIMITS.secret, label: "一个秘密" },
        { field: "body", limit: WORLD_LIMITS.body, label: "外形或身体的一句话" },
      ];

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

  if (step === 3) {
    if (relationships.length > WORLD_LIMITS.relationships) {
      issues.push({
        key: "relationships",
        message: `最多 ${WORLD_LIMITS.relationships} 条关系。`,
      });
    }

    const characterIds = new Set(characters.map((character) => character.id));
    relationships.forEach((relationship, index) => {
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
    });
  }

  return issues;
}

function validateEverything(bible: WorldBible): ValidationIssue[] {
  return [
    ...validateStep(1, bible),
    ...validateStep(2, bible),
    ...validateStep(3, bible),
  ];
}

function stepForKey(key: string): StepNumber {
  if (key.startsWith("world")) {
    return 1;
  }
  if (key.startsWith("characters")) {
    return 2;
  }
  if (key.startsWith("relationships")) {
    return 3;
  }
  return 4;
}

/** 输入框与文本域的共用样式：surface 底、line 边、accent 聚焦环。 */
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
}: FieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [hint ? hintId : null, error ? errorId : null]
      .filter((item): item is string => item !== null)
      .join(" ") || undefined;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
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
    <div className="grid grid-cols-[5.5rem_1fr] gap-3">
      <dt className="text-xs leading-6 text-muted">{label}</dt>
      <dd className="text-sm leading-6 whitespace-pre-wrap text-ink">
        {children}
      </dd>
    </div>
  );
}

export default function CreatePage() {
  const [bible, setBible] = useState<WorldBible | null>(null);
  const [step, setStepState] = useState<StepNumber>(1);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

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

  function markDirty() {
    setSaved(false);
    setFormError(null);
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

  function updateWorld(patch: Partial<WorldMeta>) {
    setBible((previous) =>
      previous ? { ...previous, world: { ...previous.world, ...patch } } : previous,
    );
    markDirty();
  }

  function updateRules(rules: string[]) {
    setBible((previous) =>
      previous
        ? { ...previous, world: { ...previous.world, rules } }
        : previous,
    );
    markDirty();
  }

  function updateCharacter(
    id: string,
    patch: Partial<Omit<Character, "id">>,
  ) {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            characters: previous.characters.map((character) =>
              character.id === id ? { ...character, ...patch } : character,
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
      return {
        ...previous,
        characters: previous.characters.filter(
          (character) => character.id !== id,
        ),
        relationships: previous.relationships.filter(
          (relationship) =>
            relationship.fromId !== id && relationship.toId !== id,
        ),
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

  function updateRelationship(
    id: string,
    patch: Partial<Omit<Relationship, "id">>,
  ) {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            relationships: previous.relationships.map((relationship) =>
              relationship.id === id
                ? { ...relationship, ...patch }
                : relationship,
            ),
          }
        : previous,
    );
    markDirty();
  }

  function addRelationship() {
    setBible((previous) => {
      if (
        !previous ||
        previous.relationships.length >= WORLD_LIMITS.relationships ||
        previous.characters.length < 2
      ) {
        return previous;
      }
      return {
        ...previous,
        relationships: [
          ...previous.relationships,
          {
            id: crypto.randomUUID(),
            fromId: previous.characters[0].id,
            toId: previous.characters[1].id,
            kind: "opposed",
            tension: "",
          },
        ],
      };
    });
    markDirty();
  }

  function removeRelationship(id: string) {
    setBible((previous) =>
      previous
        ? {
            ...previous,
            relationships: previous.relationships.filter(
              (relationship) => relationship.id !== id,
            ),
          }
        : previous,
    );
    markDirty();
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
    if (step === 4) {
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

  function handleSave() {
    if (!bible) {
      return;
    }

    const cleaned: WorldBible = {
      ...bible,
      updatedAt: new Date().toISOString(),
      world: {
        ...bible.world,
        name: bible.world.name.trim(),
        premise: bible.world.premise.trim(),
        rules: bible.world.rules
          .map((rule) => rule.trim())
          .filter((rule) => rule !== ""),
      },
      characters: bible.characters.map((character) => ({
        ...character,
        name: character.name.trim(),
        position: character.position.trim(),
        wants: character.wants.trim(),
        fears: character.fears.trim(),
        secret: character.secret.trim(),
        body: character.body.trim(),
      })),
      relationships: bible.relationships.map((relationship) => ({
        ...relationship,
        tension: relationship.tension.trim(),
      })),
    };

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

  const { world, characters, relationships } = bible;
  const canAddCharacter = characters.length < WORLD_LIMITS.characters;
  const canAddRelationship =
    characters.length >= 2 &&
    relationships.length < WORLD_LIMITS.relationships;

  function renderWorldStep() {
    return (
      <section aria-labelledby="step-1-title" className="mt-8 space-y-6">
        <StepHeading
          number={1}
          title="世界"
          hint="先定下这个世界的名字、正在发生什么，以及它容不下什么。"
        />

        <Field
          id="field-world-name"
          label="名字"
          value={world.name}
          maxLength={WORLD_LIMITS.worldName}
          required
          placeholder="给这个世界起一个名字"
          error={errors["world.name"]}
          onChange={(value) => {
            updateWorld({ name: value });
            clearError("world.name");
          }}
        />

        <Field
          id="field-world-premise"
          label="一句话前提"
          value={world.premise}
          maxLength={WORLD_LIMITS.premise}
          required
          multiline
          rows={4}
          hint="这个世界里正在发生什么。"
          placeholder="例如：一条街在同一个夜晚重复了三次。"
          error={errors["world.premise"]}
          onChange={(value) => {
            updateWorld({ premise: value });
            clearError("world.premise");
          }}
        />

        <fieldset id="field-world-tone" tabIndex={-1} className="rounded-md focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none">
          <legend className="text-sm text-ink/90">
            基调
            <span className="ml-1 text-accent" aria-hidden="true">
              *
            </span>
          </legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {TONES.map((tone) => (
              <label key={tone.value} className="cursor-pointer">
                <input
                  type="radio"
                  name="tone"
                  value={tone.value}
                  checked={world.tone === tone.value}
                  onChange={() => {
                    updateWorld({ tone: tone.value as Tone });
                    clearError("world.tone");
                  }}
                  className="peer sr-only"
                />
                <span className="inline-flex min-h-[44px] min-w-[4.5rem] items-center justify-center rounded-md border border-line bg-surface px-4 text-sm text-muted transition-colors peer-checked:border-accent peer-checked:text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent/40 peer-focus-visible:outline-none">
                  {tone.label}
                </span>
              </label>
            ))}
          </div>
          {errors["world.tone"] ? (
            <p role="alert" className="mt-1.5 text-sm text-red-300">
              {errors["world.tone"]}
            </p>
          ) : null}
        </fieldset>

        <fieldset
          id="field-world-rules"
          tabIndex={-1}
          className="rounded-md focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
        >
          <legend className="text-sm text-ink/90">规则（可选）</legend>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            最多 {WORLD_LIMITS.rules} 条，每条 {WORLD_LIMITS.rule} 字。写这个世界里不可能的事，或一旦发生就不会回头的事。
          </p>

          <div className="mt-3 space-y-2">
            {world.rules.map((rule, index) => {
              const key = `world.rules.${index}`;
              return (
                <div key={index}>
                  <div className="flex items-start gap-2">
                    <label htmlFor={`field-world-rules-${index}`} className="sr-only">
                      第 {index + 1} 条规则
                    </label>
                    <input
                      id={`field-world-rules-${index}`}
                      type="text"
                      value={rule}
                      maxLength={WORLD_LIMITS.rule}
                      aria-invalid={errors[key] ? true : undefined}
                      aria-describedby={errors[key] ? `field-world-rules-${index}-error` : undefined}
                      placeholder="例如：说出死者的名字，就会听见回答。"
                      onChange={(event) => {
                        const next = world.rules.map((item, itemIndex) =>
                          itemIndex === index ? event.target.value : item,
                        );
                        updateRules(next);
                        clearError(key);
                      }}
                      className={`${fieldClassName(Boolean(errors[key]))} flex-1`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        updateRules(
                          world.rules.filter((_, itemIndex) => itemIndex !== index),
                        );
                        setErrors((previous) =>
                          Object.fromEntries(
                            Object.entries(previous).filter(
                              ([errorKey]) => !errorKey.startsWith("world.rules."),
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
              disabled={world.rules.length >= WORLD_LIMITS.rules}
              title={
                world.rules.length >= WORLD_LIMITS.rules
                  ? `最多 ${WORLD_LIMITS.rules} 条规则`
                  : undefined
              }
              onClick={() => {
                if (world.rules.length >= WORLD_LIMITS.rules) {
                  return;
                }
                updateRules([...world.rules, ""]);
                markDirty();
              }}
              className="flex min-h-[44px] items-center justify-center rounded-md border border-line px-4 text-sm text-muted transition-colors hover:border-accent/60 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              ＋ 添加规则（{world.rules.length}/{WORLD_LIMITS.rules}）
            </button>
            {errors["world.rules"] ? (
              <p role="alert" className="text-sm text-red-300">
                {errors["world.rules"]}
              </p>
            ) : null}
          </div>
        </fieldset>
      </section>
    );
  }

  function renderCharacterStep() {
    return (
      <section aria-labelledby="step-2-title" className="mt-8 space-y-6">
        <StepHeading
          number={2}
          title="人物"
          hint="先放进来一两个人。名字之外都可以慢慢补，想要和害怕最能让人物站起来。"
        />

        <div className="space-y-4">
          {characters.map((character, index) => {
            const isCollapsed = collapsed.has(character.id);
            const heading = characterLabel(character, index);
            return (
              <article
                key={character.id}
                className="rounded-md border border-line bg-surface/50"
              >
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => toggleCharacter(character.id)}
                    aria-expanded={!isCollapsed}
                    aria-controls={`character-body-${character.id}`}
                    className="flex min-h-[48px] flex-1 items-center justify-between gap-3 rounded-md px-4 py-2 text-left transition-colors hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                  >
                    <span className="text-sm text-muted">人物 {index + 1}</span>
                    <span className="truncate text-sm text-ink">{heading}</span>
                    <span aria-hidden="true" className="text-muted">
                      {isCollapsed ? "展开" : "收起"}
                    </span>
                  </button>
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
                        updateCharacter(character.id, { name: value });
                        clearError(`characters.${character.id}.name`);
                      }}
                    />

                    <Field
                      id={fieldId(`characters.${character.id}.position`)}
                      label="身份或位置"
                      value={character.position}
                      maxLength={WORLD_LIMITS.position}
                      hint="例如：她住在这里 / 管着这条街。"
                      error={errors[`characters.${character.id}.position`]}
                      onChange={(value) => {
                        updateCharacter(character.id, { position: value });
                        clearError(`characters.${character.id}.position`);
                      }}
                    />

                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        id={fieldId(`characters.${character.id}.wants`)}
                        label="想要什么"
                        value={character.wants}
                        maxLength={WORLD_LIMITS.wants}
                        error={errors[`characters.${character.id}.wants`]}
                        onChange={(value) => {
                          updateCharacter(character.id, { wants: value });
                          clearError(`characters.${character.id}.wants`);
                        }}
                      />
                      <Field
                        id={fieldId(`characters.${character.id}.fears`)}
                        label="害怕什么"
                        value={character.fears}
                        maxLength={WORLD_LIMITS.fears}
                        error={errors[`characters.${character.id}.fears`]}
                        onChange={(value) => {
                          updateCharacter(character.id, { fears: value });
                          clearError(`characters.${character.id}.fears`);
                        }}
                      />
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        id={fieldId(`characters.${character.id}.secret`)}
                        label="一个秘密"
                        value={character.secret}
                        maxLength={WORLD_LIMITS.secret}
                        error={errors[`characters.${character.id}.secret`]}
                        onChange={(value) => {
                          updateCharacter(character.id, { secret: value });
                          clearError(`characters.${character.id}.secret`);
                        }}
                      />
                      <Field
                        id={fieldId(`characters.${character.id}.body`)}
                        label="外形或身体的一句话"
                        value={character.body}
                        maxLength={WORLD_LIMITS.body}
                        hint="可留空。"
                        error={errors[`characters.${character.id}.body`]}
                        onChange={(value) => {
                          updateCharacter(character.id, { body: value });
                          clearError(`characters.${character.id}.body`);
                        }}
                      />
                    </div>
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
      </section>
    );
  }

  function renderRelationshipStep() {
    return (
      <section aria-labelledby="step-3-title" className="mt-8 space-y-6">
        <StepHeading
          number={3}
          title="关系"
          hint="把人物两两连起来，写下他们之间最紧的那根线。"
        />

        <p className="rounded-md border border-accent/30 bg-surface px-4 py-3 text-sm leading-relaxed text-muted">
          可以跳过：不加关系也可以开始。
        </p>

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

                    <div className="mt-4">
                      <Field
                        id={fieldId(`relationships.${relationship.id}.tension`)}
                        label="一句张力"
                        value={relationship.tension}
                        maxLength={WORLD_LIMITS.tension}
                        hint="可留空。写他们之间最不能说破的那句话。"
                        error={errors[`relationships.${relationship.id}.tension`]}
                        onChange={(value) => {
                          updateRelationship(relationship.id, {
                            tension: value,
                          });
                          clearError(
                            `relationships.${relationship.id}.tension`,
                          );
                        }}
                      />
                    </div>

                    <p className="mt-3 text-xs text-muted">
                      {fromName ? characterLabel(fromName, characters.indexOf(fromName)) : "甲未选择"}
                      {" — "}
                      {RELATIONSHIP_KIND_LABELS[relationship.kind]}
                      {" — "}
                      {toName ? characterLabel(toName, characters.indexOf(toName)) : "乙未选择"}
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
      <section aria-labelledby="step-4-title" className="mt-8 space-y-6">
        <StepHeading
          number={4}
          title="确认"
          hint="回看一下。保存后资料会留在这一台设备的浏览器里。"
        />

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

        <section
          aria-labelledby="summary-world-heading"
          className="rounded-md border border-line bg-surface/50 p-4"
        >
          <h3
            id="summary-world-heading"
            className="text-sm font-semibold text-ink"
          >
            世界
          </h3>
          <dl className="mt-3 space-y-2">
            <SummaryRow label="名字">
              {world.name.trim() === "" ? "未填写" : world.name}
            </SummaryRow>
            <SummaryRow label="前提">
              {world.premise.trim() === "" ? "未填写" : world.premise}
            </SummaryRow>
            <SummaryRow label="基调">{TONE_LABELS[world.tone]}</SummaryRow>
            <SummaryRow label="规则">
              {world.rules.filter((rule) => rule.trim() !== "").length === 0 ? (
                "没有添加规则"
              ) : (
                <ol className="list-decimal space-y-1 pl-4">
                  {world.rules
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
                  {character.position.trim() !== "" ? (
                    <span className="text-muted"> · {character.position}</span>
                  ) : null}
                </p>
                <dl className="mt-1.5 space-y-1">
                  {character.wants.trim() !== "" ? (
                    <SummaryRow label="想要">{character.wants}</SummaryRow>
                  ) : null}
                  {character.fears.trim() !== "" ? (
                    <SummaryRow label="害怕">{character.fears}</SummaryRow>
                  ) : null}
                  {character.secret.trim() !== "" ? (
                    <SummaryRow label="秘密">{character.secret}</SummaryRow>
                  ) : null}
                  {character.body.trim() !== "" ? (
                    <SummaryRow label="外形">{character.body}</SummaryRow>
                  ) : null}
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
            <p className="mt-3 text-sm text-muted">
              没有添加关系（可以跳过）。
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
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
                    <span>
                      {fromName} — {RELATIONSHIP_KIND_LABELS[relationship.kind]} —{" "}
                      {toName}
                    </span>
                    {relationship.tension.trim() !== "" ? (
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        {relationship.tension}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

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
            先造世界，再放人进去。每一步都可以停下来，草稿会自动留在浏览器里。
          </p>
        </header>

        <Progress step={step} />

        {step === 1 ? renderWorldStep() : null}
        {step === 2 ? renderCharacterStep() : null}
        {step === 3 ? renderRelationshipStep() : null}
        {step === 4 ? renderConfirmStep() : null}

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
              {step === 4 ? "保存" : "下一步"}
            </button>
          </div>
        </div>
      </form>
    </main>
  );
}
