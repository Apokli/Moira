export type SceneId = string;

export interface Choice {
  id: string;
  label: string;
  next: SceneId;
}

export interface Scene {
  id: SceneId;
  text: string[];
  choices: Choice[];
}

export interface Story {
  id: string;
  title: string;
  /** 故事自身的语言，例如 "zh"。 */
  language: string;
  start: SceneId;
  scenes: Record<SceneId, Scene>;
}

/** 校验失败时抛出的开发期错误，消息统一带“故事数据校验失败”前缀。 */
function fail(path: string, reason: string): never {
  throw new Error(`故事数据校验失败：${path} ${reason}`);
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(path, "必须是一个对象。");
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) {
    fail(path, "必须是数组。");
  }
  return value;
}

function asString(
  value: unknown,
  path: string,
  options: { allowEmpty?: boolean } = {},
): string {
  if (typeof value !== "string") {
    fail(path, "必须是字符串。");
  }
  if (!options.allowEmpty && value.trim() === "") {
    fail(path, "不能是空字符串。");
  }
  return value;
}

function parseChoice(raw: unknown, path: string): Choice {
  const record = asRecord(raw, path);
  return {
    id: asString(record.id, `${path}.id`),
    label: asString(record.label, `${path}.label`),
    next: asString(record.next, `${path}.next`),
  };
}

/**
 * 把任意 JSON 收窄为 Story。逐项校验类型，并校验：
 * - start 指向存在的场景；
 * - 场景的 id 与它所在的键一致；
 * - 每个 choice.next 指向存在的场景；
 * - choice.id 在整个故事内唯一。
 * 任何一条不满足都会抛出带中文说明的 Error（第 1 周只在开发期触发）。
 */
export function parseStory(raw: unknown): Story {
  const root = asRecord(raw, "根对象");

  const id = asString(root.id, "id");
  const title = asString(root.title, "title");
  const language = asString(root.language, "language");
  const start = asString(root.start, "start");
  const rawScenes = asRecord(root.scenes, "scenes");
  const sceneEntries = Object.entries(rawScenes);

  if (sceneEntries.length === 0) {
    fail("scenes", "至少要包含一个场景。");
  }

  const parsedScenes: Array<[SceneId, Scene]> = [];
  const choiceRefs: Array<{ path: string; choice: Choice }> = [];

  for (const [key, value] of sceneEntries) {
    if (key.trim() === "") {
      fail("scenes", "存在空的场景键名。");
    }

    const scenePath = `scenes.${key}`;
    const sceneRecord = asRecord(value, scenePath);
    const sceneId = asString(sceneRecord.id, `${scenePath}.id`);

    if (sceneId !== key) {
      fail(
        `${scenePath}.id`,
        `必须与它所在的键名 "${key}" 一致，实际是 "${sceneId}"。`,
      );
    }

    const rawParagraphs = asArray(sceneRecord.text, `${scenePath}.text`);
    const text = rawParagraphs.map((paragraph, index) =>
      asString(paragraph, `${scenePath}.text[${index}]`, { allowEmpty: true }),
    );

    const rawChoices = asArray(sceneRecord.choices, `${scenePath}.choices`);
    const choices = rawChoices.map((rawChoice, index) => {
      const choicePath = `${scenePath}.choices[${index}]`;
      const choice = parseChoice(rawChoice, choicePath);
      choiceRefs.push({ path: choicePath, choice });
      return choice;
    });

    parsedScenes.push([sceneId, { id: sceneId, text, choices }]);
  }

  const scenes = Object.fromEntries(parsedScenes) as Record<SceneId, Scene>;

  if (!Object.hasOwn(scenes, start)) {
    fail("start", `指向的场景 "${start}" 不存在。`);
  }

  const seenChoiceIds = new Set<string>();
  for (const { path, choice } of choiceRefs) {
    if (seenChoiceIds.has(choice.id)) {
      fail(`${path}.id`, `与其他选项重复，选项 id "${choice.id}" 必须唯一。`);
    }
    seenChoiceIds.add(choice.id);

    if (!Object.hasOwn(scenes, choice.next)) {
      fail(`${path}.next`, `指向的场景 "${choice.next}" 不存在。`);
    }
  }

  return { id, title, language, start, scenes };
}
