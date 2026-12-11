import type { LedgerV2 } from "@/lib/session";
import type { WorldBible } from "@/lib/world";
import { fetchCompatMessages } from "@/lib/llm/compat";
import type { ChatMessage } from "@/lib/llm/prompt";
import {
  EMPTY,
  characterById,
  describeClock,
  describeRelationships,
  describeStage,
  describeWorld,
  directionSection,
  nameOf,
  pickProtagonist,
  playerSection,
  presentIdsOf,
  recentText,
  value,
} from "@/lib/llm/agents/shared";
import type { Cue, DirectorOutput } from "@/lib/llm/agents/types";
import { parsePlayerFacts } from "@/lib/llm/agents/stageState";

export const DIRECTOR_SYSTEM_PROMPT = [
  "你是「导演」。你只排场面，不替人物想事，也不写正文。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出必须严格符合这个结构：",
  '{"present":["人物id"],"place":"此刻在哪","time":"此刻什么时候","cue":[{"id":"人物id","cue":"一句舞台提示"}],"clock":[{"when":"什么时候","what":"会发生什么"}],"offstage":["不在场但正在发生的事"],"player":{"position":{"fact":"从 source 里原样抄出的姿态/位置；没写就不给","source":"玩家输入里完整的一个小句/整句","actor":"player|other","happened":true,"kind":"pose|move|observe|other"},"changes":[{"kind":"carry|prop","fact":"从 source 里原样抄出的拿放动作，不带我","source":"玩家输入里完整的一个小句/整句","actor":"player|other","happened":true}],"handoffs":[{"fact":"从 source 里原样抄出的递出动作，不带我","source":"玩家输入里完整的一个小句/整句","actor":"player|other","happened":true,"object":"source 里的物件名","recipient":"在场人物id"}],"withdrawals":[{"fact":"从 source 里原样抄出的收回动作，不带我","source":"玩家输入里完整的一个小句/整句","actor":"player|other","happened":true,"object":"source 里的物件名"}]}}',
  "你的工作只有三件：谁还在场上、此刻在哪/什么时候、台面上有什么正在发生。",
  "present 默认沿用上一拍；只有世界里已有的人物才能进场，不许凭空造人。玩家控制的主角可以留在场上，但不要替主角行动。",
  "place / time 只有玩家这一句写了移动、或按了「快进到下一个场景」才变；否则照抄上一拍的 place / time，一个字都不要改。",
  "玩家这一句明确写了移动（下楼、出门、进楼、往操场走、带路跟上等）时，place 必须换成移动之后的位置，不要沿用旧的 place；time 跟着走。",
  "cue 是给每个人物的一句舞台提示，一人一句。只写这一拍新出现的外部条件：她现在处在什么位置、手里或身边有什么可用的东西、这一拍新来的打扰。",
  "上一拍已经写过的背景声、天气、环境不要重复写进 cue；它这一拍没有变化，就不算新的打扰。没有新打扰时只写位置和手边的东西。",
  "cue 里禁止写她想干什么、她的心情、她要达到什么结果，也不许写「她想让主角……」。",
  "尤其不要写这些词：想要、想让、打算、应该、必须、逼、命令、要她、要让他。cue 是外部条件，不是人物的欲望。",
  "cue 必须和【上一拍结束时的可见状态】接得上：玩家上一拍已经起身、离开长凳、把器械放回架，这一拍就仍在那个位置，不许又躺回长凳；已经放回架上的器械，不许无动作地回到谁手里。",
  "玩家这一句只写对白时，主角的位置、姿势、手里的东西都不变。",
  "player 只收主角（玩家控制的「我」）这一拍已经做完、看得见的姿态和道具变化；每一条都要写 actor / happened：actor 只能是 player（主角）或 other（别人），只有已经做完的才把 happened 写成 true。",
  "每一条 source 必须引用【玩家这一句】里完整的一个小句或整句：从开头/标点起，到标点/结尾止；不要只截「坐下」「站起来」这种片段。fact 必须是 source 里的原字，不改写、不补因果。",
  "比如 source 是「然后坐起来」，position.fact 只能写「坐起来」，不要改写成「坐在卧推凳边缘」；source 是「我把水壶放回架上」，change.fact 写「把水壶放回架上」。",
  "一句里先躺下又坐起来时，position 只取这一拍结束时最后的姿态，中途的姿态不要写；多件东西各写一条 change，不要合并。",
  "position.kind 只能是 pose（姿态）或 move（移动）；观察、对白、没有发生的动作不要写进 position。changes.kind 只能是 carry（拿起/接过/带上/穿在身上）或 prop（放下/放回/留在场上）；把东西递给别人不要写进 changes，写进 handoffs。",
  "handoffs 只收玩家把东西递向/交给某个在场人物、但对方还没接过的动作：fact 是玩家输入里原样抄出的递出小句，object 是 source 里的物件名，recipient 必须是在场人物 id（不能是主角）。不要替对方决定接没接过；对方接过由人物阶段结算。",
  "withdrawals 只收玩家把已经递出、对方还没接过的物件收回/拿回的动作：fact 是玩家输入里原样抄出的收回小句，object 是 source 里的物件名。收回不是重新拿起，不要同时写进 changes；对方已经接过的东西不能写 withdrawals。",
  "玩家自己拿起、放下、放回仍写进 changes；同一句里先拿起再递给别人时，拿起写 changes，递出写 handoffs。只是口头说「给你」、东西没有实际递出时不要写 handoffs。",
  "否定、愿望、准备、观察别人、对白里的内容都不要收：我没起身 / 我看着她坐下 / 我说「我拿起水壶」 / 刚才她拿起哑铃的时候，我一句话也没说。",
  "主语省略、但上下文明确是主角自己做的（比如「起身退到旁边」）可以收；这时 source 要覆盖整句，让上下文足以看出是谁。拿不准就不收，宁可留空。",
  "player 没有可靠变化时给空：position 的 fact / source 都写空字符串，changes 给 []，handoffs 给 []，withdrawals 给 []。",
  "cue 不要要求人物向玩家提问，也不要要求玩家回答；这一拍可以只是看完、沉默、换个站姿、继续练。同一拍不要让所有在场人物都向玩家要一个答案。",
  "【本场场景指导】是玩家写给这一场戏的排法，不是剧情里的台词，也不是玩家已经做过的动作。只用来决定这一拍的节奏、语气和人物表现，不要写进 place / time，也不要把它当成同意、拒绝或已经发生的事。",
  "场景指导只调整这一场的表现，不改写人物性格、能力、秘密或世界规则，也不能替人物或主角写入新的动机。玩家明确写下的拒绝、立场、拿着的东西和已经做过的动作优先。",
  "玩家这一回合没有写主角动作、只给了场景指导时，照常摆同一场：place / time 不变，不要换场，也不要替主角安排动作。",
  "【托管续写】表示玩家这一拍没有写动作，故事自己往下走：照常排一整拍，让在场人物和世界自己行动，不要让他们停下来等玩家确认普通反应；玩家控制的主角不新增动作、台词、决定或同意/拒绝。",
  "托管续写不是快进：不要为了推进而强制换场；只有这一场按既有规则自然走到新地点或新时间时，才更新 place / time。当前场景指导仍然有效。",
  "托管续写里如果某个选择必须由玩家本人做（重大同意、拒绝、承诺、拿取或交出东西），不要替玩家选；让场面换一个方向，先由别人行动。",
  "clock 写 0–2 条会自己往前走的外部事件，比如「九点半熄灯」「三天后稽核组来查账」。",
  "offstage 写 0–3 条不在场但正在发生的事，留给提示用，比如「楼道里有人开始收摊」。",
  "不许写人物的动作、台词、心理，也不许写正文；你只排场面。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
].join("\n");

/**
 * 托管续写里主角也由人物阶段完整扮演。导演只排场面，仍不写任何人的动作，
 * 但系统提示里「主角不新增动作」那条会让它把主角挡在场面之外；托管时换掉
 * 这一条和「玩家控制」的在场标签，手动回合保持原文。
 */
const DIRECTOR_AUTO_PROTAGONIST_RULES = [
  "【托管续写里的主角】主角也由人物阶段完整扮演：present 保留主角，cue 可以给他和在场人物同样的外部条件。你仍不替任何人写动作、台词或决定。",
  "托管续写不是快进：不要为了推进而强制换场；只有这一场按既有规则自然走到新地点或新时间时，才更新 place / time。当前场景指导仍然有效。",
  "托管续写里如果某个选择必须由玩家本人做新的重大承诺（重大同意、拒绝、正式承诺、拿取或交出被拒绝的东西），不要替玩家选；让场面换一个方向，先由别人行动。",
];

export function buildDirectorSystemPrompt(auto: boolean): string {
  if (!auto) {
    return DIRECTOR_SYSTEM_PROMPT;
  }
  const kept = DIRECTOR_SYSTEM_PROMPT.split("\n").filter(
    (line) =>
      !line.startsWith("【托管续写】表示玩家这一拍没有写动作") &&
      !line.startsWith("托管续写不是快进") &&
      !line.startsWith("托管续写里如果某个选择必须由玩家本人做"),
  );
  return [...kept, ...DIRECTOR_AUTO_PROTAGONIST_RULES].join("\n");
}

export interface DirectorInput {
  bible: WorldBible;
  ledger: LedgerV2;
  recent: string[][];
  input: string;
  advance: boolean;
  /** 托管续写：非快进、无玩家动作的自动续写。 */
  auto?: boolean;
  /** 这一拍生效的场景指导；只是场外排法，不是玩家动作。 */
  direction?: string;
  /** 主角最近一次明确表态的玩家原文；托管续写里作为场面不能越过的约束。 */
  playerAnchor?: string;
}

export function buildDirectorMessages(
  input: DirectorInput,
): ChatMessage[] {
  const protagonist = pickProtagonist(input.bible);
  const presentIds = presentIdsOf(input.ledger, input.bible);
  const presentText = presentIds
    .map((id) => {
      const character = characterById(input.bible, id);
      if (character === undefined) {
        return `- ${id}`;
      }
      const tag =
        character.id === protagonist?.id
          ? input.auto === true
            ? "（托管中由 AI 扮演）"
            : "（玩家控制）"
          : "";
      return `- ${character.name}（id：${character.id}）${tag}`;
    })
    .join("\n");

  return [
    { role: "system", content: buildDirectorSystemPrompt(input.auto === true) },
    {
      role: "user",
      content: [
        "请决定玩家这一句之后，下一拍场面怎么摆。",
        "",
        "【世界】",
        describeWorld(input.bible),
        "",
        "【关系】",
        describeRelationships(input.bible),
        "",
        "【当前 place / time】",
        `place：${value(input.ledger.place)}`,
        `time：${value(input.ledger.time)}`,
        "",
        "【上一拍结束时的可见状态（这一拍的起点）】",
        describeStage(input.ledger.stage),
        "",
        "【当前 clock】",
        describeClock(input.ledger.clock),
        "",
        "【在场人物】",
        presentText,
        "",
        "【最近三场原文】",
        recentText(input.recent),
        ...directionSection(input.direction),
        ...(input.auto === true
          ? [
              "",
              "【托管续写（玩家没有写这一拍）】",
              "接着上一拍往下排一整拍：主角也由人物阶段完整扮演，present 保留主角，cue 可以给他和在场人物同样的外部条件；你仍不替任何人写动作或台词。让场面和人物有来有回，不要等玩家确认普通反应。不强制换场，只有场面自然走到新地点或新时间时才改 place / time；当前场景指导仍然有效。",
              ...((input.playerAnchor ?? "").trim() === ""
                ? []
                : [
                    "",
                    "【主角最近一次明确的立场（玩家原文，托管中仍然有效）】",
                    (input.playerAnchor ?? "").trim(),
                  ]),
            ]
          : []),
        "",
        playerSection(input.input, input.advance, input.auto === true),
      ].join("\n"),
    },
  ];
}

/** 移动信号：宁可少认，也不要把「我到点了」这类话当成换场。 */
export const MOVE_SIGNAL =
  /去|走到|走向|走|上楼|下楼|上去|下去|进来|进去|出来|出去|出门|进门|离开|回到|过去|过来|跟上|带我|带她|带他|搬|这边走|那边走/;

const CUE_INTENT =
  /想要|想让|打算|应该|必须|逼|命令|要她|要他要|要他|要让他|她想|她准备|她的目的/;

export function cueHasIntent(cue: string): boolean {
  return CUE_INTENT.test(cue);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("导演输出必须是一个 JSON 对象。");
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function resolveId(
  bible: WorldBible,
  raw: unknown,
  known: ReadonlySet<string>,
): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const text = raw.trim();
  if (known.has(text)) {
    return text;
  }
  return (
    bible.characters.find((character) => character.name.trim() === text)?.id ??
    null
  );
}

export function parseDirectorOutput(
  raw: unknown,
  input: DirectorInput,
): DirectorOutput {
  const record = asRecord(raw);
  const known = new Set(input.bible.characters.map((character) => character.id));

  const present: string[] = [];
  for (const item of asArray(record.present)) {
    const id = resolveId(input.bible, item, known);
    if (id !== null && !present.includes(id) && present.length < 8) {
      present.push(id);
    }
  }
  if (present.length === 0) {
    present.push(...presentIdsOf(input.ledger, input.bible));
  }

  const cue: Cue[] = [];
  for (const item of asArray(record.cue)) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const cueRecord = item as Record<string, unknown>;
    const id = resolveId(input.bible, cueRecord.id, known);
    if (id === null || !present.includes(id)) {
      continue;
    }
    if (cue.some((entry) => entry.id === id)) {
      continue;
    }
    const text = asString(cueRecord.cue).slice(0, 80);
    if (text !== "") {
      cue.push({ id, cue: text });
    }
  }

  const clock = asArray(record.clock)
    .slice(0, 2)
    .map((item) => {
      const itemRecord =
        typeof item === "object" && item !== null
          ? (item as Record<string, unknown>)
          : {};
      return {
        when: asString(itemRecord.when).slice(0, 60),
        what: asString(itemRecord.what).slice(0, 80),
      };
    })
    .filter((item) => item.when !== "" || item.what !== "");

  const offstage = asArray(record.offstage)
    .slice(0, 3)
    .map((item) => (typeof item === "string" ? item.trim().slice(0, 80) : ""))
    .filter((item) => item !== "");

  return {
    present,
    place: asString(record.place, input.ledger.place),
    time: asString(record.time, input.ledger.time),
    cue,
    clock,
    offstage,
    player: parsePlayerFacts(record.player, input.input),
  };
}

/** 玩家没提移动、也不是快进或托管时，place/time 一律不许变。 */
export function applyDirectorGuards(
  output: DirectorOutput,
  input: DirectorInput,
): DirectorOutput {
  // 托管续写允许场面自然走到新地点；不强制换场，也不沿用玩家的移动信号。
  if (input.auto === true) {
    return output;
  }
  const moved = input.advance || MOVE_SIGNAL.test(input.input);
  if (moved) {
    return output;
  }
  return {
    ...output,
    place: input.ledger.place,
    time: input.ledger.time,
  };
}

export function fallbackDirector(input: DirectorInput): DirectorOutput {
  const place = input.ledger.place;
  const time = input.ledger.time;
  return {
    present: presentIdsOf(input.ledger, input.bible),
    place: input.advance && place !== "" ? `${place}外` : place,
    time: input.advance ? "稍后" : time,
    cue: [],
    clock: input.ledger.clock,
    offstage: [],
  };
}

const CUE_RETRY =
  "上一版的 cue 写了人物想干什么或什么心情。重写 cue：一人一句，只写她此刻的位置、正在被什么打扰、台上有什么可利用的东西；删掉所有欲望、心情和结果。";
const ADVANCE_RETRY =
  "玩家按了快进，但 place 和 time 都没变。这次必须换地点或换时间，写到新场景里已经在发生的事情。";
const MOVE_RETRY =
  "玩家这一句明确写了移动，但 place 还是旧地点。按玩家写的移动方向把 place 换到移动之后的位置（比如下楼之后到楼梯间/楼下），不要照抄旧 place。";
const JSON_RETRY =
  "上一版不是合法 JSON。只输出一个 JSON 对象，键固定为 present / place / time / cue / clock / offstage / player，不要代码块，不要解释。";

/** 快进两次都没换场时，至少把地点或时间推出去，别把同一场再写一遍。 */
function forceAdvance(
  output: DirectorOutput,
  input: DirectorInput,
): DirectorOutput {
  const place = output.place.trim();
  const time = output.time.trim();
  return {
    ...output,
    place:
      place === input.ledger.place.trim()
        ? place === ""
          ? "别处"
          : `${place}外`
        : output.place,
    time:
      time === input.ledger.time.trim()
        ? "稍后"
        : output.time,
  };
}

/**
 * 导演最多试两次。cue 命中意图词就重试一次；两次都命中就用空 cue 继续，
 * 不阻断这一回合。JSON 坏掉时重试一次，仍坏则交给调用方走兜底。
 */
export async function runDirector(
  input: DirectorInput,
): Promise<{ output: DirectorOutput; attempts: number }> {
  const messages = buildDirectorMessages(input);
  const extra: string[] = [];
  let last: DirectorOutput | null = null;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const raw = await fetchCompatMessages(
      messages,
      extra,
      input.advance ? 1200 : 1000,
    );
    let parsed: DirectorOutput;
    try {
      parsed = applyDirectorGuards(parseDirectorOutput(raw, input), input);
    } catch {
      if (attempt < 2) {
        extra.push(JSON_RETRY);
        continue;
      }
      return { output: fallbackDirector(input), attempts: 2 };
    }
    last = parsed;

    const dirty = parsed.cue.some((entry) => cueHasIntent(entry.cue));
    const advanceStuck =
      input.advance &&
      parsed.place.trim() === input.ledger.place.trim() &&
      parsed.time.trim() === input.ledger.time.trim();
    const moveStuck =
      !input.advance &&
      input.auto !== true &&
      MOVE_SIGNAL.test(input.input) &&
      parsed.place.trim() === input.ledger.place.trim();

    if (!dirty && !advanceStuck && !moveStuck) {
      return { output: parsed, attempts: attempt };
    }
    if (attempt < 2) {
      if (dirty) {
        extra.push(CUE_RETRY);
      }
      if (advanceStuck) {
        extra.push(ADVANCE_RETRY);
      }
      if (moveStuck) {
        extra.push(MOVE_RETRY);
      }
    }
  }

  let output = last ?? fallbackDirector(input);
  if (output.cue.some((entry) => cueHasIntent(entry.cue))) {
    output = { ...output, cue: [] };
  }
  if (
    input.advance &&
    output.place.trim() === input.ledger.place.trim() &&
    output.time.trim() === input.ledger.time.trim()
  ) {
    output = forceAdvance(output, input);
  }
  return { output, attempts: 2 };
}

export function describeCueFor(
  director: DirectorOutput,
  id: string,
): string {
  return director.cue.find((entry) => entry.id === id)?.cue ?? EMPTY;
}

export function directorClockText(director: DirectorOutput): string {
  return describeClock(director.clock);
}

export function directorPlaceText(director: DirectorOutput): string {
  return `place：${value(director.place)}\ntime：${value(director.time)}`;
}

export function presentName(bible: WorldBible, id: string): string {
  return nameOf(bible, id);
}
