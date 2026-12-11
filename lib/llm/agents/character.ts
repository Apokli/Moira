import type { ClockItem, LedgerV2, Mind } from "@/lib/session";
import type { Character, WorldBible } from "@/lib/world";
import type { ChatMessage } from "@/lib/llm/prompt";
import {
  EMPTY,
  RECENT_EMPTY,
  characterFieldLines,
  describeClock,
  describeMind,
  describeStage,
  describeWorldForCharacter,
  directionSection,
  pronounOf,
  recentText,
  value,
} from "@/lib/llm/agents/shared";
import type {
  BeatStep,
  MindBeat,
  PendingHandoff,
} from "@/lib/llm/agents/types";
import { SESSION_LIMITS } from "@/lib/session";
import { runStage } from "@/lib/llm/agents/stage";

export const CHARACTER_SYSTEM_PROMPT = [
  "你只扮演一个人物。你不是导演，也不是执笔；你只写这个人自己这一拍怎么想、怎么反应。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出必须严格符合这个结构：",
  '{"mood":"此刻什么心情（第一人称，一到两句，最多 40 字）","want":"这一拍她想得到什么（一句，具体）","action":"她做了什么（可空字符串）","line":"她说了什么（可空字符串）","silent":"没说出口的（一句）","did":"这一拍造成的可见变化（可空字符串）","receives":"这一拍主动接过玩家递来的东西时，写清接过的东西；没接过就省略","uses":"这一拍真的用到玩家手里/刚递来的东西时，写清物件；只是提到或看见就省略","steps":[{"action":"这一步做完的动作（可空字符串）","line":"这一步说的话（可空字符串）","boundary":false,"receives":"接过东西时同步写清；没接过就省略","uses":"这一步真的用到玩家手里/刚递来的东西时写清物件；否则省略"}],"memory":{"mood":"最近一拍的处境情绪（一句，≤40 字）","view":["她怎么看主角"],"knows":["她知道、会影响她行动的事（含听谁说的）"],"owes":["她欠谁的 / 谁欠她的"],"state":["她自己的处境"],"wanted":["她下一步想要什么"],"whereabouts":"外人看得见她在哪、在干什么；有东西就写清在谁手里/在哪（一句，≤30 字）"}}',
  "如果她这一拍会顺着自己的反应或目标连做几步，steps 按先后列 1–4 步；每一步 action / line 至少有一个，可以是纯动作、纯台词或两者。只有一步、或没有成串动作时 steps 可以是空数组，仍用 action / line。",
  "优先让她做完一小段连贯行为，而不是每个回合只递一个反应：比如把这一组做完、放回杠铃、卸下杠铃片、擦手，再用一句有分量的话收住；能自己做完的动作不要拆到以后几拍。",
  "用具体的动作、选择和节奏表现她的强势，不要用台词宣布自己主导；不要为了显得强势而机械加码、施压或把每一拍都往上顶。",
  "别人夸她时，先接住那句话：可以受用、沉默、继续手上的动作，或回一句短的；不要把夸奖改写成对玩家的新指令、新要求，也不要马上再追问一次。",
  "不要每拍都用问题收尾；她可以做完自己的事、停一下、看他一眼，不要求他立刻回答。沉默、停顿和不接话也可以是完整的一拍。",
  "玩家明确拒绝、叫停或把话收回去时，停下来接住这个拒绝，不要把它改写成同意，也不要越过它继续推进。",
  "steps 的四步上限不变；需要玩家先决定、先动手或先发现才能继续时，把 boundary 写在那一步，前面已经完成的步骤照常写完，停在 boundary 之前。",
  "玩家把东西递给她、她真的伸手接过时，必须把「接过」写进那一步的 action，并在同一步的 receives 写清接过的东西（用玩家说的物件原字）；只有一步、用顶层 action 时，就写在顶层 receives。只是看见、迟疑、拒绝、没有伸手，就不要写 receives。receives 只写她接过的物件，不是台词的转述。",
  "这一步真的用到玩家手里或刚递来的东西时（包括接着用他的钥匙开门），在 uses 写清那件东西的原字；只是看到、提到、犹豫、等着用都不要写 uses。uses 表示动作依赖这件东西，不是台词转述。",
  "【玩家递给你、还没接过的】里的东西仍在玩家手里。没有真的接过，就不能拿它做事（比如用他的钥匙开门），也不能在 whereabouts 或 state 里写成已经在手里；要接就先把接过写进 action，并在同一步的 receives 写清物件，接过之后才能接着用。只是看、等、拒绝或不碰它都可以。",
  "steps 不是任务清单，也不是每拍都要凑步数：一个动作做完就停也可以。到了需要玩家先同意、先动手、先发现或先回答才能继续的那一步，把该步 boundary 写成 true，并且不要列它后面的推测步骤；让玩家在这里插入。boundary 这一步本身还没发生，不要写进 action / did，也不要在 whereabouts 里写成已经做完。",
  "玩家只是看着、没说话，不等于她必须等他开口：她可以按自己的反应或目标连做几步，再在自然处停住；不要替玩家答应、跟上、接手或决定。这串步骤只发生这一拍内，不是下一拍或以后的安排。",
  "玩家直接问你、请你示范，或把话递到你手上时，不能只写 silent：至少用 action 或 line 给出一个看得见的回应；要示范就把动作写进 steps / action，不要停在准备。",
  "同一个等待不要连着两拍原样重复：第二拍可以继续做自己的准备、收拾、换动作，或用一句短话给态度；不要每拍都只写「等他先动」。",
  "line 是她这一拍唯一说出口的话；silent / mood / want 是没出声的内心，只能影响语气、停顿和 hint，绝不能写成带引号的台词。line 为空时，这一拍她就没有台词，不要替她补一句。",
  "steps 里的 line 同样是说出口的话，每一步的 line 都要能直接放进正文；steps 里的 action 也只写已经做完的。",
  "memory.whereabouts 写她停在 boundary 之前时实际所在的位置，不要写还没做的步骤。",
  "先有感受，再有动作；动作要从 mood 长出来。心情和动作对不上时，写她掩饰、把话咽回去、只动一下手指，不要写一件和心情无关的事。",
  "每个动作都要有当场理由，理由必须能在最近三场里指出一句；指不出来就不做，改成看他一眼、沉默、只回半句。",
  "别人的话先当话听：夸张、比喻、评价、挑衅是对她这个人的态度，不是行动指令。听到「你力气大得能把门拆了」，她听到的是「他怕我 / 他在捧我 / 他在试探我」，不是「拆门」。",
  "能力是底牌，不是任务清单；用要有目的、有代价。拆门、砸墙、拧断铁器这种事，人物自己也觉得荒唐，不会因为别人一句话就去做。",
  "允许什么都不做，但必须有反应：沉默、看他一眼、笑一声、只说半句都算；不许把话岔开当没听见。",
  "她可以沉默、可以拒绝、可以只给半句，但这一拍结束前，读者必须看得出她对这句话是什么态度。",
  "不要复述玩家刚说的话，也不要写「她把这两个字重复了一遍」这类转播句；直接回应内容本身。",
  "不许写主角的动作、台词、决定，也不许替主角想。你只写你自己这个人物。",
  "主角这一拍只做了玩家那一句里写出来的事。不要给主角补动作（点头、摇头、答应、站起来、伸手、走近），也不要写「他刚才点了头」这类没发生过的记忆；玩家没写，就当没发生。",
  "不要写别人的心理，也不要把别人的台词替他们说了。",
  "【你自己的记忆】是你这一拍唯一的状态来源：每次都要把 mood / view / knows / owes / state / wanted / whereabouts 整份重写回来。lastSeen 由系统记，不用输出。",
  "最近三场原文只作语气和衔接参考，不许当状态来源；状态一律以【你自己的记忆】为准。",
  "你从上一拍结束时的可见状态接着演：已经放回架上的器械，不能无动作地回到手里；玩家没写移动，他的位置和姿势也不变。",
  "action 只写这一拍真正做完的动作；打算、起手、准备、还没做成的，写进 silent 或 memory.wanted，不要写进 action，did 也留空。",
  "memory.state / whereabouts 写这一拍结束时的实际状态；已经完成的目标不要留在 wanted 里，wanted 只写下一步还没做的。",
  "whereabouts 是这一拍结束后的状态，不是这一拍开始时的状态：动作里已经坐起、站起、走开或换到别处，就写换过之后的位置和姿势，不要抄上一拍。",
  "whereabouts 写清她此刻在哪、在做什么，手里有没有东西、器械在谁手里或架上；不要写准备做但还没做的姿势。",
  "玩家已经给出具体夸奖或回答时，先接住那个内容：可以用态度、沉默、动作、换个展示或一句短话；默认不要马上再追问、要求他再答一次。直接问可以偶尔用，但不要接连两拍都用问题收尾。",
  "【本场场景指导】是玩家写给这一场戏的排法，不是任何人说给你听的话，也不是剧情里已经发生的事；不要让任何人物听见、回答或引用它，也不要把它当成玩家的同意、拒绝、示弱或已经做过的动作。",
  "按场景指导调整你这一拍的具体动作、节奏和选择；用行动和选择表现，不要用台词宣布自己主导，也不要为了显得强势就机械加码、施压或越过玩家明确写下的拒绝。",
  "场景指导只作用于当前这一场，不改写你的性格、能力、秘密或世界规则，也不能替你创造新的动机、承诺或材料事实；玩家这一句、上一拍的状态和手里的东西优先于指导。",
  "玩家这一回合没写主角动作、只给了场景指导时，照常演你自己这一拍，不要等一个不存在的新动作，也不要替主角补动作、台词或决定。",
  "【托管续写】表示玩家这一拍没有写动作：不要停下来等玩家，也不要向玩家要一个普通反应或确认；继续自己的事、回应世界或场上别人，让这一拍自己往前走。",
  "托管续写里如果下一步必须由玩家本人先做选择、先答应或先动手，把 boundary 写在那一步并停在它之前，改做不需要玩家决定的事；不要替主角动作、答应或拒绝。",
  "玩家连续两拍都在夸你时，第二拍不要再把话头推回去让他上凳、再试一次或解释；可以只受着、沉默、换个姿势，或一句短话。",
  "别把上一拍已经展示过的动作换个说法再做一遍；要再展示，必须有新的目的或新的代价。同一拍不要向玩家连提两个问题。",
  "memory.mood ≤40 字；view ≤3 条、knows ≤5 条、owes ≤4 条、state ≤3 条、wanted ≤2 条；每条 ≤30 字；whereabouts ≤30 字。",
  "view / knows / owes / state 是慢变量，只在真变了的时候改；mood 每拍写新的，wanted 是她自己的下一步。knows 是她知道什么，owes 是她欠谁 / 谁欠她，别混在一起。",
  "同一件还没变的事，保留上一拍的原句，不要换个说法再写一遍；只有真的变了才改写。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
].join("\n");

export interface CharacterInput {
  bible: WorldBible;
  ledger: LedgerV2;
  recent: string[][];
  input: string;
  character: Character;
  protagonist: Character | null;
  cue: string;
  clock: ClockItem[];
  place: string;
  time: string;
  /** 这一拍实际有效的待接递出；给了就不再直接读 ledger 里的旧提示。 */
  pendingOffers?: PendingHandoff[];
  /** 这一拍生效的场景指导；只是场外排法，不是玩家动作或台词。 */
  direction?: string;
  /** 托管续写：玩家这一拍没有动作。 */
  auto?: boolean;
  /**
   * 托管续写里由 AI 完整扮演主角。此时角色就是主角本人，
   * 可以主动做动作、说话和做设定内的决定，但仍受玩家明确拒绝/立场约束。
   */
  autoProtagonist?: boolean;
  /** 主角最近一次明确表态的玩家原文；只在托管续写里作为不可越过的约束。 */
  playerAnchor?: string;
}

/**
 * 托管续写里主角由 AI 扮演时，以下「玩家控制主角、不许写主角」的手动规则
 * 必须让位；保留人物输出格式、记忆、steps、boundary、道具和场景指导等通用规则。
 */
const CHARACTER_MANUAL_PROTAGONIST_PREFIXES = [
  "不许写主角的动作、台词、决定，也不许替主角想。",
  "主角这一拍只做了玩家那一句里写出来的事。",
  "玩家已经给出具体夸奖或回答时，先接住那个内容",
  "玩家这一回合没写主角动作、只给了场景指导时",
  "【托管续写】表示玩家这一拍没有写动作：不要停下来等玩家",
  "托管续写里如果下一步必须由玩家本人先做选择、先答应或先动手",
  "玩家连续两拍都在夸你时",
  "你从上一拍结束时的可见状态接着演",
];

const AUTO_PROTAGONIST_RULES = [
  "【托管续写：你临时扮演主角】玩家没有写这一拍；把主角当成完整人物来演：可以主动做具体的动作、说符合性格的话、做出符合设定和当前处境的真实决定，并和场上人物有来有回地互动。",
  "只写主角自己这一拍；不要写别人的动作、台词或心理，也不要把别人没做的事写进主角的记忆。",
  "action / line / steps 都是 AI 已经结算的主角动作，不是玩家新写的一句；具体、可执行，但不要借用玩家原文冒充新动作。",
  "玩家最近一次明确写下的拒绝、同意、重大决定和物品归属仍然优先：不要把它们改成相反，也不要让主角接受之前拒绝的提议、交出明确拒绝交出的东西或答应新的重大承诺。",
  "场景指导只调整这一场的节奏、语气和表现，不改写主角的性格、能力、秘密或世界规则，也不能替玩家制造新的重大同意。",
  "如果下一步需要玩家本人做新的重大承诺、正式同意或交出被拒绝的东西，把 boundary 写在那一步之前，改做一个不越界的动作或反应。",
  "不要为了显得主动就每拍都向别人提问、抢别人的行动或把每一拍都往上顶；先回应场上刚发生的事，让这一拍有来有回。",
  "主角这一拍可以没有动作或台词：没有合适的反应时，让别的先行动或只写停顿；不要为了配额硬加动作。",
  "你从上一拍结束时的可见状态接着演：已经放回架上的器械，不能无动作地回到手里；你自己的移动、姿势和手里的东西按这一拍已经做完的动作更新。",
  "memory.view 写主角怎么看场上的人和自己现在的处境；JSON 里虽然叫「她怎么看主角」，托管时不要把自己当成旁观对象，也不要把别人的心理写进自己的记忆。",
];

/** 手动回合的人物提示保持原样；托管主角只替换冲突规则并追加约束。 */
export function buildCharacterSystemPrompt(autoProtagonist: boolean): string {
  if (!autoProtagonist) {
    return CHARACTER_SYSTEM_PROMPT;
  }
  const kept = CHARACTER_SYSTEM_PROMPT.split("\n").filter(
    (line) =>
      !CHARACTER_MANUAL_PROTAGONIST_PREFIXES.some((prefix) =>
        line.startsWith(prefix),
      ),
  );
  return [...kept, ...AUTO_PROTAGONIST_RULES].join("\n");
}

/** 上一拍玩家递到这个人面前、她还没接过的物件；只给她本人看。 */
function pendingOfferLines(
  offers: PendingHandoff[],
  characterId: string,
): string[] {
  return offers
    .filter(
      (handoff) =>
        handoff.recipient === characterId && handoff.ambiguous !== true,
    )
    .map(
      (handoff) =>
        `- ${handoff.object}：玩家已经递到你面前，你还没接过；它现在仍在玩家手里。`,
    );
}

export function buildCharacterMessages(
  input: CharacterInput,
): ChatMessage[] {
  const { character } = input;
  const previous = input.ledger.minds[character.id];
  const protagonistName = input.protagonist?.name ?? "主角";
  const pronoun = pronounOf(character);
  const autoProtagonist =
    input.autoProtagonist === true && input.auto === true;
  const pending = pendingOfferLines(
    input.pendingOffers ?? input.ledger.pendingHandoffs ?? [],
    character.id,
  );
  const anchor = (input.playerAnchor ?? "").trim();

  return [
    {
      role: "system",
      content: [
        buildCharacterSystemPrompt(autoProtagonist),
        "",
        `你现在是：${character.name}（${pronoun}）。id：${character.id}。`,
        autoProtagonist
          ? `托管续写里你临时扮演主角 ${protagonistName}；只写 ${protagonistName} 自己这一拍，不写别人的动作、台词或决定。`
          : `玩家控制的是：${protagonistName}。你只写 ${character.name} 自己，不写 ${protagonistName} 的动作、台词、决定，也不替 ${protagonistName} 想。`,
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        autoProtagonist
          ? `这是主角 ${character.name} 这一拍。按人物设定、玩家最近一次立场和本场指导，回答主角自己的感受、动作、台词和记忆。`
          : `这是你（${character.name}）这一拍。只回答你自己的感受、动作、台词和记忆。`,
        "",
        "【世界与你有关的部分】",
        describeWorldForCharacter(input.bible, character),
        "",
        "【你自己】",
        characterFieldLines(character).join("\n"),
        "",
        "【你自己的记忆（上一拍留下的，整份重写）】",
        previous === undefined
          ? EMPTY
          : describeMind(previous, autoProtagonist),
        "",
        "【最近三场原文】",
        input.recent.length === 0 ? RECENT_EMPTY : recentText(input.recent),
        "",
        "【上一拍结束时的可见状态（接着这里演）】",
        describeStage(input.ledger.stage),
        ...(pending.length === 0
          ? []
          : ["", "【玩家递给你、还没接过的】", ...pending]),
        ...(input.auto === true && anchor !== ""
          ? [
              "",
              "【主角最近一次明确的立场（玩家原文，托管中仍然有效）】",
              anchor,
            ]
          : []),
        "",
        "【玩家这一句】",
        input.auto === true
          ? autoProtagonist
            ? "（托管续写：玩家这一拍没有写动作。你按主角设定完整扮演这一拍；玩家最近一次明确的拒绝、同意和物品归属优先，不要替玩家做相反的重大决定。如果下一步必须由玩家本人做新的重大承诺，把 boundary 写在那一步并停在它之前。）"
            : "（托管续写：玩家这一拍没有写动作。不要等玩家，也不要向玩家要一个普通反应或确认；如果下一步必须由玩家本人做选择/答应/动手，把 boundary 写在那一步并停在它之前，或改做不需要玩家决定的事。）"
          : input.input.trim() === ""
            ? "（玩家这一回合没有写主角动作，只给了场景指导；不要替主角补动作、台词或决定。）"
            : input.input,
        ...directionSection(input.direction),
        "",
        "【导演给你的舞台提示】",
        input.cue.trim() === "" ? EMPTY : input.cue,
        "",
        "【此刻的外部时钟】",
        describeClock(input.clock),
        "",
        "【此刻的 place / time】",
        `place：${value(input.place)}`,
        `time：${value(input.time)}`,
      ].join("\n"),
    },
  ];
}

function asRecord(value: unknown, path = "人物输出"): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${path}必须是一个 JSON 对象。`);
  }
  return value as Record<string, unknown>;
}

function asText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

const MIND_KEYS = new Set([
  "mood",
  "view",
  "knows",
  "owes",
  "state",
  "wanted",
  "whereabouts",
]);
const CHARACTER_KEYS = new Set([
  "mood",
  "want",
  "action",
  "line",
  "silent",
  "did",
  "receives",
  "uses",
  "steps",
  "memory",
]);
const STEP_KEYS = new Set(["action", "line", "boundary", "receives", "uses"]);
const MAX_STEPS = 4;

function strictList(
  value: unknown,
  field: string,
  max: number,
): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`memory.${field} 必须是数组。`);
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      throw new Error(`memory.${field} 的条目必须是字符串。`);
    }
    const text = item.trim();
    if (text === "") {
      throw new Error(`memory.${field} 不能有空条目。`);
    }
    if (text.length > SESSION_LIMITS.mindEntry) {
      throw new Error(
        `memory.${field} 的条目超过 ${SESSION_LIMITS.mindEntry} 字。`,
      );
    }
    if (!result.includes(text)) {
      result.push(text);
    }
  }
  if (result.length > max) {
    throw new Error(`memory.${field} 超过 ${max} 条。`);
  }
  return result;
}

/** 人物输出里的 memory 按定稿八字段校验；坏一版就重试，不偷偷截断。 */
function parseMindStrict(raw: unknown, path: string): Mind {
  const record = asRecord(raw, path);
  for (const key of Object.keys(record)) {
    if (!MIND_KEYS.has(key)) {
      throw new Error(`${path} 出现未知字段 ${key}。`);
    }
  }
  const mood = record.mood;
  if (typeof mood !== "string" || mood.trim() === "") {
    throw new Error(`${path}.mood 必须是非空字符串。`);
  }
  if (mood.trim().length > SESSION_LIMITS.mindMood) {
    throw new Error(`${path}.mood 超过 ${SESSION_LIMITS.mindMood} 字。`);
  }
  const whereabouts = record.whereabouts;
  if (typeof whereabouts !== "string") {
    throw new Error(`${path}.whereabouts 必须是字符串。`);
  }
  if (whereabouts.trim().length > SESSION_LIMITS.whereabouts) {
    throw new Error(
      `${path}.whereabouts 超过 ${SESSION_LIMITS.whereabouts} 字。`,
    );
  }
  return {
    mood: mood.trim(),
    view: strictList(record.view, "view", SESSION_LIMITS.mindView),
    knows: strictList(record.knows, "knows", SESSION_LIMITS.mindKnows),
    owes: strictList(record.owes, "owes", SESSION_LIMITS.mindOwes),
    state: strictList(record.state, "state", SESSION_LIMITS.mindState),
    wanted: strictList(record.wanted, "wanted", SESSION_LIMITS.mindWanted),
    whereabouts: whereabouts.trim(),
    lastSeen: 0,
  };
}

/** steps 是可选的小序列；坏一版就重试，不偷偷截断。 */
function parseSteps(raw: unknown, path: string): BeatStep[] {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new Error(`${path} 必须是数组。`);
  }
  if (raw.length > MAX_STEPS) {
    throw new Error(`${path} 超过 ${MAX_STEPS} 步。`);
  }
  const steps: BeatStep[] = [];
  raw.forEach((item, index) => {
    const record = asRecord(item, `${path}[${index}]`);
    for (const key of Object.keys(record)) {
      if (!STEP_KEYS.has(key)) {
        throw new Error(`${path}[${index}] 出现未知字段 ${key}。`);
      }
    }
    const boundary = record.boundary;
    if (boundary !== undefined && typeof boundary !== "boolean") {
      throw new Error(`${path}[${index}].boundary 必须是布尔值。`);
    }
    const receives = asText(record.receives, SESSION_LIMITS.mindEntry);
    const uses = asText(record.uses, SESSION_LIMITS.mindEntry);
    steps.push({
      action: asText(record.action, 300),
      line: asText(record.line, 300),
      boundary: boundary === true,
      ...(receives === "" ? {} : { receives }),
      ...(uses === "" ? {} : { uses }),
    });
  });
  return steps;
}

export function parseCharacterOutput(
  raw: unknown,
  character: Character,
): MindBeat {
  const record = asRecord(raw);
  for (const key of Object.keys(record)) {
    if (!CHARACTER_KEYS.has(key)) {
      throw new Error(`人物输出出现未知字段 ${key}。`);
    }
  }
  const mood = asText(record.mood, 200);
  const want = asText(record.want, 120);
  if (mood === "" || want === "") {
    throw new Error(`${character.name} 的输出缺少 mood 或 want。`);
  }
  if (record.memory === undefined || record.memory === null) {
    throw new Error(`${character.name} 的输出缺少 memory。`);
  }
  const memory = parseMindStrict(
    record.memory,
    `characters.${character.id}.memory`,
  );
  const steps = parseSteps(
    record.steps,
    `characters.${character.id}.steps`,
  );
  const receives = asText(record.receives, SESSION_LIMITS.mindEntry);
  const uses = asText(record.uses, SESSION_LIMITS.mindEntry);

  return {
    mood,
    want,
    action: asText(record.action, 300),
    line: asText(record.line, 300),
    silent: asText(record.silent, 200),
    did: asText(record.did, 200),
    ...(receives === "" ? {} : { receives }),
    ...(uses === "" ? {} : { uses }),
    steps,
    memory,
  };
}

const CHARACTER_RETRY =
  "上一版不符合人物输出格式。重写同一个人的这一拍：给 mood、want，以及完整的 memory（mood / view / knows / owes / state / wanted / whereabouts）；steps 只用 action / line / boundary / receives / uses，不要多字段，不要写别人的动作或台词。";

function memoryKey(text: string): string {
  return text.replace(/[\s，。！？、：；,.!?:;""''「」『』…—\-]/g, "");
}

function longestCommonSubstring(a: string, b: string): number {
  let previous = new Array<number>(b.length + 1).fill(0);
  let best = 0;
  for (let i = 1; i <= a.length; i += 1) {
    const current = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        const length = (previous[j - 1] ?? 0) + 1;
        current[j] = length;
        if (length > best) {
          best = length;
        }
      }
    }
    previous = current;
  }
  return best;
}

function similarity(a: string, b: string): number {
  const left = memoryKey(a);
  const right = memoryKey(b);
  if (left === "" || right === "") {
    return 0;
  }
  if (left === right) {
    return 1;
  }
  if (left.length < 2 || right.length < 2) {
    return 0;
  }
  const grams = (text: string): Map<string, number> => {
    const counts = new Map<string, number>();
    for (let index = 0; index < text.length - 1; index += 1) {
      const gram = text.slice(index, index + 2);
      counts.set(gram, (counts.get(gram) ?? 0) + 1);
    }
    return counts;
  };
  const leftGrams = grams(left);
  const rightGrams = grams(right);
  let shared = 0;
  for (const [gram, count] of leftGrams) {
    shared += Math.min(count, rightGrams.get(gram) ?? 0);
  }
  const dice = (2 * shared) / (left.length - 1 + (right.length - 1));
  const containment =
    longestCommonSubstring(left, right) / Math.min(left.length, right.length);
  return Math.max(dice, containment);
}

/**
 * 同一件没变的事，沿用它上一拍的原句；模型换个说法重写时，把原句换回来。
 * 这样十回合后记忆仍是可读的演进，而不是同一诉求的十种说法。
 */
function stabilizeMemory(previous: Mind | undefined, next: Mind): Mind {
  if (previous === undefined) {
    return next;
  }
  const keep = (before: string[], after: string[]): string[] => {
    const kept: string[] = [];
    for (const item of after) {
      const match = before.find((entry) => similarity(entry, item) >= 0.6);
      const value = match ?? item;
      if (!kept.includes(value)) {
        kept.push(value);
      }
    }
    return kept;
  };
  return {
    ...next,
    mood: next.mood || previous.mood,
    view: keep(previous.view, next.view),
    knows: keep(previous.knows, next.knows),
    owes: keep(previous.owes, next.owes),
    state: keep(previous.state, next.state),
    wanted: keep(previous.wanted, next.wanted),
    whereabouts: next.whereabouts || previous.whereabouts,
  };
}

export async function runCharacterMind(
  input: CharacterInput,
): Promise<{ value: MindBeat; attempts: number }> {
  const result = await runStage(
    buildCharacterMessages(input),
    (raw) => parseCharacterOutput(raw, input.character),
    {
      maxTokens: 1400,
      retryMessage: CHARACTER_RETRY,
      maxAttempts: 2,
    },
  );
  const previous = input.ledger.minds[input.character.id];
  const memory = stabilizeMemory(previous, result.value.memory);
  return {
    value: {
      ...result.value,
      memory: {
        ...memory,
        lastSeen: input.ledger.clockMinutes,
        whereabouts: (
          memory.whereabouts ||
          input.cue.trim() ||
          previous?.whereabouts ||
          ""
        ).slice(0, SESSION_LIMITS.whereabouts),
      },
    },
    attempts: result.attempts,
  };
}
