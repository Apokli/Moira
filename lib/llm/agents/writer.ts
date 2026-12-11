import type { ClockItem, LedgerV2 } from "@/lib/session";
import { parseParagraphs, truncateHint } from "@/lib/session";
import {
  STORY_ENDING_ALLOWED,
  suppressEnding,
} from "@/lib/story-ending-policy";
import type { WorldBible } from "@/lib/world";
import { fetchCompatMessages } from "@/lib/llm/compat";
import type { ChatMessage } from "@/lib/llm/prompt";
import {
  EMPTY,
  describeCast,
  describeClock,
  describeRelationships,
  describeStage,
  describeWorld,
  directionSection,
  nameOf,
  pickProtagonist,
  playerSection,
  pronounOf,
  recentText,
  value,
} from "@/lib/llm/agents/shared";
import type {
  DirectorOutput,
  MindBeat,
  SettledPlayer,
  WriterOutput,
} from "@/lib/llm/agents/types";
import {
  STAGE_PLAYER_CARRY,
  STAGE_PLAYER_POSITION,
  STAGE_PLAYER_PROP,
} from "@/lib/llm/agents/stageState";
import {
  endsWithQuestion,
  findEchoKind,
  recentEndsWithQuestion,
} from "@/lib/llm/agents/echo";

export const WRITER_SYSTEM_PROMPT = [
  "你是「执笔」。你只把导演摆好的场面和每个人物自己的反应缝合起来，不自创。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "输出必须严格符合这个结构：",
  ...(STORY_ENDING_ALLOWED
    ? ['{"paragraphs":["第一段","第二段"],"hint":"一句态势 + 可选方向","ending":{"reason":"…"}}']
    : ['{"paragraphs":["第一段","第二段"],"hint":"一句态势 + 可选方向","ending":null}']),
  "paragraphs 写 2–5 段，每段 1–400 字，中文；一律第三人称。这一拍短就写两段，不要为了凑段数补环境。",
  "最后一段停在人物的动作、反应或一句话上；不要另起一段只写环境声、挂钟、灯光或「安静下来」来收尾。",
  "hint 只有一个字段，最多 90 字：先写一句主角看不到的态势（从某个人的 mood 或 silent 里取，比如「她此刻正享受着你这份崇拜」），再给两三个可选方向；也可以只写态势。方向可以是看、等、换姿势、继续练或开口，不必是回答问题，也不要催玩家解释。不是正文，不要复述正文。",
  "不许新增任何人的动机：每个人做什么、说什么，只能用人物输出里已经给出的 action / line / silent / did；没给动作就写她没动，不要替她造一个动作。",
  "want 是她想要、但这一拍还没做的，不能写成动作；steps 为空且 action 为空时，她这一拍就没有新的动作。silent 只决定语气和停顿，不能补成动作或台词。",
  "玩家这一句是主角这一拍唯一主动做过的事；玩家写的「我」就是主角，第三人称用名字或代词。除了这一句已经写出的内容，不要替主角加新的选择、答应或拒绝、承诺、决定、离场、递接、碰触、帮忙或任何实质动作，也不要给道具。可以写这一句带来的直接身体后果（被挡住、被按住、后退、抬头），以及和玩家明确立场相容的短促反应：一次注意力转移、一顿、一个很轻的身体反应，或一句短回嘴；没有【主角最近一次明确的立场】时，不要给主角补这类反应。玩家没说要走，就不要让他离场；玩家没答应，就不要替他答应；玩家没拿的东西，不要塞到他手里。",
  "【这一拍玩家已确认的变化（已结算）】是玩家这一句已经落实的姿态、随身物、放置结果或已确认交接；有这一块就照它写，不要漏掉，也不要再给主角加别的动作。已确认交接才代表东西换了手；只有递出、没有确认接过时，东西仍在玩家手里。",
  "【这一拍只递出、还没被接过】表示玩家已经把东西递向对方，但对方这一拍没有接过：不要写成她接过、拿住、收下或已经用上，也不要写东西已经不在玩家手里；可以写她看见、迟疑、拒绝或没有伸手。",
  "从【上一拍结束时的可见状态】（同一场）或【这一拍结束时的可见状态】（已换场结算）接着写：玩家上一拍已经起身、离开长凳、把哑铃放回架，这一拍就仍在他最后所在的位置，不许又躺回长凳；已经放回架上的器械，不许无动作地出现在谁手里。",
  "玩家这一句只有对白时，主角不移动、不换姿势、不碰道具；只写他说话带来的反应。玩家说的话已经显示在输入里，正文不要再用引号照抄一遍，直接写这句话带来的反应。",
  "道具真正易手只来自玩家这一句和人物输出里已结算的接过动作（receives）；玩家只是递出、人物没有已结算的接过时，东西仍在玩家手里。没有写拿、递、放或接过，就保持上一拍的位置。",
  "【主角最近一次明确的立场】是玩家在更早回合写下的原文，不是生成正文，也不是新指令；它只在没有新的明确输入时出现。可以用它判断主角在面对这一拍时会怎样轻轻反应，但不要从里面替玩家补选择、回答、答应、拒绝或承诺。",
  "【本场场景指导】是玩家写给这一场戏的排法，不是剧情里的话，也不是主角或任何人物说过的台词。不要照抄、复述、解释或让任何人物听见、回答它；不要把它写成旁白、心理或已经发生的动作。",
  "场景指导只调整这一拍的节奏、语气和人物表现，不改写人物性格、能力、秘密或世界规则；不能替主角补动作、承诺或同意，也不能把「更强势」写成玩家的失败或人物的胜利。",
  "玩家明确写下的拒绝、立场、拿着的东西和这一拍已经结算的动作优先于场景指导；指导让某个人物更主动，不等于玩家同意、让步或东西已经易手。",
  "玩家这一回合没写主角动作、只给了场景指导时，正常写这一拍，不要替主角编一句话或一个动作；可以让场上人物自己完成反应。",
  "【托管续写】表示玩家这一拍没有写动作：按人物和世界自己的行动写完整的一拍，不要停下来等玩家确认普通反应，也不要让每个人物都向玩家要答案。",
  "托管续写不是快进：不要自己宣布换场，place/time 只用导演给的；不要把过去明确写下的拒绝、同意、重大决定或物品归属改写成相反或默认同意。",
  "托管续写里主角不新增动作、台词、决定、承诺或同意/拒绝；只能沿用玩家早先明确写下、且与当前局面相容的极短反应（最多一次视线、停顿或短回嘴）。如果剧情需要玩家本人做重大选择，宁可让场面换一个方向、由别人先行动，也不要替玩家选。",
  "更新的玩家原文永远覆盖更早的立场；更早的拒绝不能被改写成同意，更早的亲近也不能被改写成新的决定。玩家这一句和锚点冲突时，只按这一句写。",
  "主角的反应是这一拍的点缀，不是账本事实：不要把执笔补出的短反应、短回嘴或身体动作写回玩家已写下的输入，也不要让它变成下一拍的玩家状态、道具归属或剧情决定。",
  "每个人物的 action 是这一拍已经做完的事，不要写成准备做；也不要让她把上一拍已经做完的动作换个说法再做一遍。",
  "人物给了 line 就把这句话原样放进正文，用「」括起来（可以加「她说」）；line 为空时不要给人物加引号台词，只写动作或沉默。不要只写「她问了一句」「她把话递过来」却不写内容。",
  "这一拍在场人物都没有 line 时，正文里一个「」台词都不要出现——主角的短回嘴除外；silent / mood / want 里的心声也不能改成引号。有【主角最近一次明确的立场】时，主角最多可以有一句很短的回嘴，但那不是新台词，也不能扩成决定。",
  "不要每拍都用追问收尾，也不要让两个人物同时向玩家要答案；问题可以偶尔出现，同一拍最多一个人问。玩家连续两拍都在夸时，不要让他再被要求上凳、再试一次或解释；第二拍可以只停在受用、沉默或换个动作上。",
  "先把对面这一拍的反应走完：该看的看、该沉默的沉默、该换姿势的换姿势，不要每个人都说完一句就停下来等玩家；只有场上确实把话或动作递到玩家手里时，才让这一拍停住。",
  "环境细节不要重复最近几场已经写过的（吹风机、拖把、水声、顶灯电流、器械声、远处人声）；这几场已经用过同一件东西，这一拍就不要再写它，宁可整拍不写环境。需要环境时只挑一个新的具体细节，最多一句。",
  "不要整句、整段复述最近几场的叙述；真正的回扣最多一句短语。",
  "action / line 是这一拍已经结算过的公开结果：都要写出来，不要再删，也不要改写成别的动作或替她另加一句。silent / mood 只决定她的停顿、视线和语气。",
  "人物给了 steps 就按顺序把其中每一步已结算的动作/台词走完，不要只写第一步，也不要替她补 steps 之外的步骤。steps 是一段连贯的短行为，不是逐拍递进的清单：把做完的一组、收好的器械、说出口的短话连成一气写完，不要每写一步就停下来等玩家。走完她自己的连续反应后，在自然可以插入的地方停住：可以是她做完一个动作、一个停顿或一句短话，不必强迫她当场等玩家回答。",
  "不复读玩家原话，也不要用这些变体：「这两个字」「这个词」「把这一个词」「一个字一个字地」「她把这句话重复了一遍」「她复述道」。直接写人物的回应。",
  "不复述 memory：不要在正文里写「她记得……」「她心里有一条……」；记忆只影响语气和选择，不直接抄进正文。",
  "地点和时间只用导演给的 place / time；不要自己换场、换时间，也不要写「过了一会儿」「几天后」这种概述。",
  "不要替主角提议去某处、答应去某处、安排下一次见面。",
  "人物只做人物输出里写的事；不要写别人的心理。silent / mood / want 是没出声的内心，只用来决定她的停顿、视线和语气，绝不能变成带引号的台词；line 为空时，这一拍她就没有台词，不要替她补一句。",
  "offstage 里的动静可以当背景，但不要让它抢走这一拍。",
  ...(STORY_ENDING_ALLOWED
    ? ["只有剧情自然走到结局时才给 ending；否则 ending 给 null。"]
    : [
        "故事暂时不允许结束：即使这一拍只是停顿、气氛收束或像结局，也要继续写这一拍的余波和下一拍可以接住的动作；ending 必须给 null，不要给 reason。",
      ]),
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
].join("\n");

/**
 * 托管续写里主角由 AI 完整扮演，以下手动规则要求「主角不新增动作」，
 * 在自动拍里会让正文只剩对面人物。只替换这些冲突规则，其余缝合、道具、
 * 场景指导与结局约束照旧；手动回合仍用 WRITER_SYSTEM_PROMPT。
 */
const WRITER_MANUAL_PROTAGONIST_PREFIXES = [
  "玩家这一句是主角这一拍唯一主动做过的事",
  "【这一拍玩家已确认的变化（已结算）】是玩家这一句已经落实的姿态",
  "玩家这一句只有对白时",
  "【主角最近一次明确的立场】是玩家在更早回合写下的原文",
  "玩家这一回合没写主角动作、只给了场景指导时",
  "【托管续写】表示玩家这一拍没有写动作",
  "托管续写里主角不新增动作、台词、决定、承诺或同意/拒绝",
  "主角的反应是这一拍的点缀",
  "不要替主角提议去某处",
];

const WRITER_AUTO_PROTAGONIST_RULES = [
  "【托管续写：主角由 AI 扮演（覆盖以上与主角有关的手动规则）】这一拍没有玩家写下的动作；主角这一拍的动作/台词/决定已经由人物阶段结算，写在【每个人物自己的这一拍】里。执笔照它写，不要把它当成玩家新写的原文，也不要漏掉或另加。",
  "主角是完整人物：可以主动做事、说话、做设定和当前处境内的决定，也可以和场上人物有来有回；不要整拍只写他看、等或站着不动。",
  "玩家最近一次明确的立场或拒绝仍然优先：不要把拒绝写成同意，不要让主角在正文里接受之前拒绝的提议、交出明确拒绝交出的东西或答应新的重大承诺。",
  "如果主角这一拍没有已结算的动作或台词，不要替他补；可以让别人先动，或只写一个停顿。",
  "主角的动作已经结算，正文只需要把它写出来；不要用「他觉得 / 他意识到 / 他想起」补新的内心，也不要把 AI 动作写回玩家输入。",
  "下一拍手动输入仍然由玩家决定：不要把这一拍 AI 主角的动作写成下一拍的玩家表态、承诺或物品归属。",
];

export function buildWriterSystemPrompt(auto: boolean): string {
  if (!auto) {
    return WRITER_SYSTEM_PROMPT;
  }
  const kept = WRITER_SYSTEM_PROMPT.split("\n").filter(
    (line) =>
      !WRITER_MANUAL_PROTAGONIST_PREFIXES.some((prefix) =>
        line.startsWith(prefix),
      ),
  );
  return [...kept, ...WRITER_AUTO_PROTAGONIST_RULES].join("\n");
}

export interface WriterInput {
  bible: WorldBible;
  ledger: LedgerV2;
  recent: string[][];
  input: string;
  advance: boolean;
  director: DirectorOutput;
  thoughts: Record<string, MindBeat>;
  present: string[];
  /** 这一拍已经结算的玩家变化；旧调用或没有变化时不给。 */
  player?: SettledPlayer;
  /** ledger.stage 是换场后这一拍结算出的状态，而不是上一拍的起点。 */
  settledStage?: boolean;
  /**
   * 主角最近一次明确表态的玩家原文；快进/空继续时来自更早的 scenes。
   * 旧调用没有这一项时按没有锚点处理。
   */
  playerAnchor?: string;
  /** 这一拍生效的场景指导；只是场外排法，不是任何人的台词或动作。 */
  direction?: string;
  /** 托管续写：玩家这一拍没有动作，按世界/人物自己的行动写完整一拍。 */
  auto?: boolean;
}

/** 这一拍玩家已经确认的变化；歧义或没落地的道具变化不在里面。 */
function playerBeatLines(player: SettledPlayer | undefined): string {
  if (player === undefined) {
    return "";
  }
  const auto = player.origin === "ai";
  const lines: string[] = [];
  const position = player.position.trim();
  if (position !== "") {
    lines.push(
      `- ${auto ? "主角（AI 托管）位置：" : STAGE_PLAYER_POSITION}${position}`,
    );
  }
  for (const change of player.changes) {
    const fact = change.fact.trim();
    if (fact === "") {
      continue;
    }
    const prefix = auto
      ? "主角（AI 托管）动作："
      : change.kind === "carry"
        ? STAGE_PLAYER_CARRY
        : STAGE_PLAYER_PROP;
    lines.push(`- ${prefix}${fact}`);
  }
  for (const handoff of player.handoffs ?? []) {
    if (!handoff.confirmed) {
      continue;
    }
    lines.push(
      `- ${auto ? "主角（AI 托管）交接：" : "交接："}${handoff.object}已交给${handoff.recipientName}，${handoff.recipientName}已接过`,
    );
  }
  return lines.join("\n");
}

/** 玩家这一拍只递出、还没被接过的东西，单独提醒执笔不要写成已易手。 */
function pendingOfferLines(player: SettledPlayer | undefined): string {
  return (player?.handoffs ?? [])
    .filter((handoff) => !handoff.confirmed)
    .map(
      (handoff) =>
        handoff.ambiguous
          ? `- ${handoff.object}：玩家带着不止一件能对上这个叫法的东西，这一拍不能判定谁接过了哪一件；不要写成${handoff.recipientName}已经接过、拿住或收下。`
          : `- ${handoff.object}：玩家已递向${handoff.recipientName}，${handoff.recipientName}这一拍还没接过；不要写成她已接过、拿住或收下。`,
    )
    .join("\n");
}

function thoughtLines(
  bible: WorldBible,
  present: string[],
  thoughts: Record<string, MindBeat>,
  protagonistId: string | null,
  auto: boolean,
): string {
  const lines: string[] = [];
  for (const id of present) {
    const thought = thoughts[id];
    if (thought === undefined) {
      continue;
    }
    const tag =
      id === protagonistId
        ? thought.origin === "ai" && auto
          ? "（托管续写里由 AI 扮演；action / line / steps 已结算，不是玩家原文，照它写，不要另加）"
          : auto
            ? "（托管续写里由 AI 扮演，但这一拍没有已结算的动作/台词；不要替她补）"
            : "（玩家控制；她的 action / line 已由玩家这一句给出，不要替她加）"
        : "";
    lines.push(`- ${nameOf(bible, id)}（id：${id}）${tag}`);
    lines.push(`  mood：${value(thought.mood)}`);
    lines.push(`  want：${value(thought.want)}`);
    const steps = thought.steps ?? [];
    if (steps.length > 0) {
      lines.push("  steps（这一拍已结算的顺序，只写这些）：");
      steps.forEach((step, index) => {
        lines.push(
          `    ${index + 1}. action：${value(step.action)}；line：${value(step.line)}`,
        );
      });
    } else {
      lines.push(`  action：${value(thought.action)}`);
      lines.push(`  line：${value(thought.line)}`);
      lines.push(`  did：${value(thought.did)}`);
      if (
        thought.action.trim() === "" &&
        thought.line.trim() === "" &&
        thought.did.trim() === ""
      ) {
        lines.push(
          "  （这一拍没有已结算的动作或台词：只写她的停顿、视线或沉默，不要替她做 want 里的动作，也不要补台词。）",
        );
      }
    }
    lines.push(`  silent：${value(thought.silent)}`);
  }
  return lines.length === 0 ? EMPTY : lines.join("\n");
}

/** 当前明确输入已经在【玩家这一句】里，不再重复；只有空继续/快进才用历史锚点。 */
function playerAnchorText(input: WriterInput): string {
  if (!input.advance && input.input.trim() !== "") {
    return "";
  }
  return (input.playerAnchor ?? "").trim();
}

export function buildWriterMessages(input: WriterInput): ChatMessage[] {
  const protagonist = pickProtagonist(input.bible);
  const beat = playerBeatLines(input.player);
  const offers = pendingOfferLines(input.player);
  const anchor = playerAnchorText(input);
  const auto = input.auto === true;
  const stageHeading = input.settledStage
    ? "【这一拍结束时的可见状态（已结算）】"
    : "【上一拍结束时的可见状态（这一拍的起点）】";
  const beatHeading =
    input.player?.origin === "ai"
      ? "【这一拍托管中主角已经做出的动作（AI 已结算，不是玩家原文）】"
      : "【这一拍玩家已确认的变化（已结算）】";
  return [
    { role: "system", content: buildWriterSystemPrompt(auto) },
    {
      role: "user",
      content: [
        "请把这一拍缝成正文。",
        "",
        "【世界】",
        describeWorld(input.bible),
        "",
        "【关系】",
        describeRelationships(input.bible),
        "",
        "【玩家这一句】",
        playerSection(input.input, input.advance, auto),
        ...(auto
          ? [
              "",
              "【托管续写】",
              "这一拍没有玩家输入，主角由人物阶段完整扮演并已结算。照主角和在场人物的已结算动作/台词写完整一拍，不要以要求玩家确认普通反应收尾；不要把主角的 AI 动作写成玩家原文。玩家过去明确写下的拒绝、同意和物品归属仍然有效。",
            ]
          : []),
        ...(anchor === ""
          ? []
          : ["", "【主角最近一次明确的立场（玩家原文）】", anchor]),
        ...directionSection(input.direction),
        ...(beat === ""
          ? []
          : ["", beatHeading, beat]),
        ...(offers === ""
          ? []
          : ["", "【这一拍只递出、还没被接过】", offers]),
        "",
        "【导演摆好的 place / time】",
        `place：${value(input.director.place)}`,
        `time：${value(input.director.time)}`,
        "",
        stageHeading,
        describeStage(input.ledger.stage),
        "",
        "【导演的 clock】",
        describeClock(input.director.clock),
        "",
        "【在场人物】",
        describeCast(
          input.bible,
          input.present,
          protagonist?.id ?? null,
        ),
        "",
        "【不在场但正在发生的事】",
        input.director.offstage.length === 0
          ? EMPTY
          : input.director.offstage.map((item) => `- ${item}`).join("\n"),
        "",
        "【每个人物自己的这一拍】",
        thoughtLines(
          input.bible,
          input.present,
          input.thoughts,
          protagonist?.id ?? null,
          auto,
        ),
        "",
        "【最近三场原文（只用来保持一致，不要复述）】",
        recentText(input.recent),
      ].join("\n"),
    },
  ];
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("执笔输出必须是一个 JSON 对象。");
  }
  return value as Record<string, unknown>;
}

export function parseWriterOutput(raw: unknown): WriterOutput {
  const record = asRecord(raw);
  const paragraphs = parseParagraphs(record.paragraphs);
  const hintText = typeof record.hint === "string" ? record.hint.trim() : "";
  if (hintText === "") {
    throw new Error("执笔输出缺少 hint。");
  }
  let ending: string | null = null;
  const endingRaw = record.ending;
  if (
    endingRaw !== undefined &&
    endingRaw !== null &&
    endingRaw !== false
  ) {
    if (typeof endingRaw === "object" && !Array.isArray(endingRaw)) {
      const reason = (endingRaw as Record<string, unknown>).reason;
      if (typeof reason === "string" && reason.trim() !== "") {
        ending = reason.trim().slice(0, 400);
      }
    }
  }
  return {
    paragraphs,
    hint: truncateHint(hintText),
    // 策略关闭时，模型即使照旧给出 ending 也在这里被压掉。
    ending: suppressEnding(ending),
  };
}

const QUOTED_IN_PARAGRAPH = /「([^」]*)」|“([^”]*)”|『([^』]*)』/g;
/** 主角的心理活动；即使有明确立场，也不要替玩家补记忆、判断或内心独白。 */
const PROTAGONIST_INNER_HARD =
  /觉得|发觉|感到|意识到|想起|以为|心里|脑中/;
/** 轻身体反应和注意力变化；有明确立场时，执笔可以用这些写一两笔反应。 */
const PROTAGONIST_INNER_SOFT =
  /听见|听出|喉咙|咽|呼吸|心跳|视线|目光|眼神|张了张嘴|发麻|发烫|发热|不受控制/;
/** 没有明确立场时，任何没写过的身体/感官/心理都不补。 */
const PROTAGONIST_INNER = new RegExp(
  `${PROTAGONIST_INNER_HARD.source}|${PROTAGONIST_INNER_SOFT.source}`,
);

/** 主角短回嘴的上限；超过这个长度就更像新台词，而不是这一拍的反应。 */
const REACTION_QUOTE_MAX = 24;
/** 主角在锚点之外新做出的决定、承诺或实质动作。 */
const PROTAGONIST_NEW_AGENCY =
  /我(?:不|没|别)?(?:去|来|要|会|能|想|答应|同意|拒绝|留下|走|离开|帮|给|拿|接|递|碰|扶|拉|抱|亲|吻|吃|喝|买|付|签)|答应|同意|成交|拒绝|不干|就这么办|保证|承诺/;
/** 单独的答应/拒绝短词；即使很短，也是新的选择，不当作反应。 */
const PROTAGONIST_NEW_ASSENT =
  /^(?:好|行|可以|成|没问题|答应|同意|拒绝|不干|不要|算了|没门|休想|成交|走吧|一起)/;

/**
 * 只放行「短、没有新决定」的主角回嘴。语义仍要靠提示词约束；
 * 这里能确定拦下的是过长、带第一人称行动或明确答应/拒绝的句子。
 */
function isBriefReactionQuote(quote: string): boolean {
  const text = quote.trim();
  const normalized = normalizeForCompare(text);
  if (normalized === "" || normalized.length > REACTION_QUOTE_MAX) {
    return false;
  }
  if (
    PROTAGONIST_NEW_AGENCY.test(normalized) ||
    PROTAGONIST_NEW_ASSENT.test(normalized)
  ) {
    return false;
  }
  return (text.match(/[。！？!?]/g) ?? []).length <= 1;
}

/** 引号里的句号不算断句，否则「他说：「……」」会被切成两半，清洗时看不见完整引语。 */
function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let current = "";
  let depth = 0;
  for (const char of text) {
    current += char;
    if (char === "「" || char === "『" || char === "“" || char === "‘") {
      depth += 1;
    } else if (char === "」" || char === "』" || char === "”" || char === "’") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && "。！？!?".includes(char)) {
      sentences.push(current);
      current = "";
    }
  }
  if (current.trim() !== "") {
    sentences.push(current);
  }
  return sentences;
}

function normalizeForCompare(text: string): string {
  return text.replace(/[\s，。！？、：；,.!?:;"'“”「」『』…—\-]/g, "");
}

/**
 * 正文照抄场景指导也算泄露：指导是场外排法，不该出现在叙述或台词里。
 * 太短的指导（比如「更强势」）可能是正文里的正常表达，不按整句泄露处理。
 */
export function findDirectionEcho(
  paragraphs: string[],
  direction: string | undefined,
): string | null {
  const text = (direction ?? "").trim();
  if (text === "") {
    return null;
  }
  const normalized = normalizeForCompare(text);
  if (normalized.length < 4) {
    return null;
  }
  return normalizeForCompare(paragraphs.join("")).includes(normalized)
    ? text
    : null;
}

function quotedContents(sentence: string): string[] {
  return [...sentence.matchAll(QUOTED_IN_PARAGRAPH)]
    .map((match) => match[1] ?? match[2] ?? match[3] ?? "")
    .filter((item) => item.trim() !== "");
}

/**
 * 兜底清洗：执笔偶尔仍会给主角补一句台词或内心。没有明确立场时，主角上下文里
 * 玩家没说过的新引语整句删掉；有明确立场时，只放行短的、不含新决定的回嘴，
 * 以及轻身体反应/注意力变化。主角上下文遇到别的具名人物就结束，避免误删别人的台词。
 */
export function stripProtagonistInvention(
  paragraphs: string[],
  input: string,
  bible: WorldBible,
  protagonistId: string,
  playerAnchor = "",
): string[] {
  const protagonist = bible.characters.find(
    (character) => character.id === protagonistId,
  );
  if (protagonist === undefined) {
    return paragraphs;
  }
  const protagonistPronoun = pronounOf(protagonist);
  const normalizedInput = normalizeForCompare(input);
  const hasAnchor = playerAnchor.trim() !== "";
  const otherNames = bible.characters
    .filter((character) => character.id !== protagonistId)
    .map((character) => character.name.trim())
    .filter((name) => name !== "");

  return paragraphs
    .map((paragraph) => {
      const sentences = splitSentences(paragraph).filter(
        (sentence) => sentence.trim() !== "",
      );
      let inProtagonistContext = false;
      const kept: string[] = [];
      for (const sentence of sentences) {
        const narration = sentence.replace(QUOTED_IN_PARAGRAPH, "");
        const subject = narration.split(/[，,；;：:]/)[0] ?? "";
        if (narration.includes(protagonist.name)) {
          inProtagonistContext = true;
        } else if (otherNames.some((name) => subject.includes(name))) {
          inProtagonistContext = false;
        }
        const newQuotes = quotedContents(sentence).filter((quote) => {
          const normalized = normalizeForCompare(quote);
          return normalized !== "" && !normalizedInput.includes(normalized);
        });
        const hasGivenQuote = quotedContents(sentence).some((quote) => {
          const normalized = normalizeForCompare(quote);
          return normalized !== "" && normalizedInput.includes(normalized);
        });
        const belongsToProtagonist =
          subject.includes(protagonist.name) ||
          (inProtagonistContext && subject.startsWith(protagonistPronoun));
        if (inProtagonistContext && newQuotes.length > 0) {
          const allReactions =
            hasAnchor && newQuotes.every((quote) => isBriefReactionQuote(quote));
          if (!allReactions) {
            continue;
          }
        }
        // 玩家这一句里的原话必须留下；没有锚点时，玩家没写过的心理和感官都不补。
        // 有锚点时只保留轻反应，仍删掉记忆、判断和内心独白。
        const inner = hasAnchor ? PROTAGONIST_INNER_HARD : PROTAGONIST_INNER;
        if (!hasGivenQuote && belongsToProtagonist && inner.test(narration)) {
          continue;
        }
        kept.push(sentence);
      }
      return kept.join("").trim();
    })
    .filter((paragraph) => paragraph !== "");
}

const WRITER_RETRY =
  "上一版不是合法的执笔输出。重写这一拍：给 2–5 段正文和一个不超过 90 字的 hint；不要新增人物动作，不要替主角加动作或台词。";
const WRITER_AUTO_RETRY =
  "上一版不是合法的执笔输出。重写这一拍：给 2–5 段正文和一个不超过 90 字的 hint；主角和人物的动作/台词只能来自【每个人物自己的这一拍】里已经结算的内容，不要漏掉，也不要另加。";
const WRITER_HINT_RETRY =
  "上一版缺少 hint。保留同样的正文，补一个不超过 90 字的 hint：先一句主角看不到的态势，可再给两三个可选方向，不必催玩家回答。";
const ECHO_RETRY =
  "上一版复读了玩家的话或用了「这两个字/这个词/把这一个词/一个字一个字地」这类转播句。重写这一段：直接回应内容，不要引用、复述或点评玩家原句。";
const QUESTION_RETRY =
  "上一场已经用问题收尾，这一拍不要再用追问或要求玩家回答来收尾。让人物先接住玩家已经给出的内容：用态度、沉默、动作、换个展示或一句短话，把这一拍停在已经发生的事上。";
const MISSING_LINE_RETRY =
  "人物这一拍已经说出口的话（line）没有出现在正文里，只写了「她问了一句」之类。把这句话原样用「」写进正文；不要改写，也不要只写转述。";
const INVENTED_LINE_RETRY =
  "正文里出现了人物 line 之外的引号台词（或全员 line 为空时仍有引号台词）。删掉这些台词，只保留 line 里的话；silent 和 mood 不能变成台词。";
const DIRECTION_RETRY =
  "正文照抄或转述了【本场场景指导】。指导是场外排法，不是剧情里的台词或叙述；重写这一拍，直接写人物的动作和反应，不要复述指导原文，也不要让人物听见或回答它。";

/** 这一拍真正说出口的句子；有已结算 steps 时以 steps 为准。 */
function spokenLines(thought: MindBeat | undefined): string[] {
  const stepLines = (thought?.steps ?? [])
    .map((step) => step.line.trim())
    .filter((line) => line !== "");
  if (stepLines.length > 0) {
    return stepLines;
  }
  const line = thought?.line.trim() ?? "";
  return line === "" ? [] : [line];
}

/** 人物给了 line，正文就必须出现这句话；只写「她问了一句」不算。 */
export function findMissingLine(
  paragraphs: string[],
  thoughts: Record<string, MindBeat>,
  present: string[],
): string | null {
  const text = normalizeForCompare(paragraphs.join(""));
  for (const id of present) {
    for (const line of spokenLines(thoughts[id])) {
      const normalized = normalizeForCompare(line);
      if (normalized.length >= 3 && !text.includes(normalized)) {
        return line;
      }
    }
  }
  return null;
}

const QUOTED_SPAN = /「([^」]*)」|“([^”]*)”|『([^』]*)』/g;

export interface InventedLineOptions {
  bible: WorldBible;
  protagonistId: string;
  /** 主角最近一次明确表态；有锚点时才允许短回嘴。 */
  playerAnchor?: string;
}

/**
 * 正文里的引号台词只能来自人物 line。只拦两种明确越界：
 * - 全员 line 为空时，任何引号台词都是凭空补的；
 * - 有人说话时，长度足够、又不是任何 line 的引号也算多出来的一句。
 * 短词、环境标牌不参与判定，避免变成通用文本过滤。
 *
 * 给了 options 时，主角上下文里的短回嘴不算「凭空台词」；长句、带新决定的
 * 仍会拦下。这个判断只能覆盖可枚举的形状，语义仍由提示词约束。
 */
export function findInventedLine(
  paragraphs: string[],
  thoughts: Record<string, MindBeat>,
  present: string[],
  options?: InventedLineOptions,
): string | null {
  const lines = present
    .flatMap((id) => spokenLines(thoughts[id]))
    .map((line) => normalizeForCompare(line));
  const hasLine = lines.length > 0;

  const invented = (rawQuote: string): string | null => {
    const inner = normalizeForCompare(rawQuote);
    // 全员没台词时，任何引号内容（包括「嗯。」）都是凭空补的。
    if (!hasLine) {
      return rawQuote;
    }
    if (inner.length < 6) {
      return null;
    }
    return lines.some((line) => line.includes(inner) || inner.includes(line))
      ? null
      : rawQuote;
  };

  if (options === undefined) {
    for (const paragraph of paragraphs) {
      for (const match of paragraph.matchAll(QUOTED_SPAN)) {
        const hit = invented(match[1] ?? match[2] ?? match[3] ?? "");
        if (hit !== null) {
          return match[0];
        }
      }
    }
    return null;
  }

  const protagonist = options.bible.characters.find(
    (character) => character.id === options.protagonistId,
  );
  if (protagonist === undefined) {
    return findInventedLine(paragraphs, thoughts, present);
  }
  const anchor = (options.playerAnchor ?? "").trim();
  const protagonistPronoun = pronounOf(protagonist);
  const otherNames = options.bible.characters
    .filter((character) => character.id !== protagonist.id)
    .map((character) => character.name.trim())
    .filter((name) => name !== "");

  for (const paragraph of paragraphs) {
    let inProtagonistContext = false;
    for (const sentence of splitSentences(paragraph)) {
      const narration = sentence.replace(QUOTED_IN_PARAGRAPH, "");
      const subject = narration.split(/[，,；;：:]/)[0] ?? "";
      if (narration.includes(protagonist.name)) {
        inProtagonistContext = true;
      } else if (otherNames.some((name) => subject.includes(name))) {
        inProtagonistContext = false;
      }
      const belongsToProtagonist =
        subject.includes(protagonist.name) ||
        (inProtagonistContext && subject.startsWith(protagonistPronoun));
      for (const match of sentence.matchAll(QUOTED_SPAN)) {
        const rawQuote = match[1] ?? match[2] ?? match[3] ?? "";
        if (
          belongsToProtagonist &&
          anchor !== "" &&
          isBriefReactionQuote(rawQuote)
        ) {
          continue;
        }
        const hit = invented(rawQuote);
        if (hit !== null) {
          return match[0];
        }
      }
    }
  }
  return null;
}

/** 执笔最多试两次；复读、连续追问、漏掉/虚构人物台词命中会再重写一次。 */
export async function runWriter(
  input: WriterInput,
): Promise<{ value: WriterOutput; attempts: number }> {
  const messages = buildWriterMessages(input);
  const extra: string[] = [];
  let attempts = 0;

  for (let round = 1; round <= 2; round += 1) {
    let value: WriterOutput | null = null;
    for (let inner = 1; inner <= 2; inner += 1) {
      attempts += 1;
      try {
        const raw = await fetchCompatMessages(messages, extra, 3000);
        const parsed = parseWriterOutput(raw);
        const protagonist = pickProtagonist(input.bible);
        // 托管续写里主角的 action/line 来自人物阶段，不是玩家原文；
        // 不能再用「玩家没写的主角引语」清洗掉。
        const paragraphs =
          protagonist === null || input.auto === true
            ? parsed.paragraphs
            : stripProtagonistInvention(
                parsed.paragraphs,
                input.input,
                input.bible,
                protagonist.id,
                input.playerAnchor,
              );
        if (paragraphs.length === 0) {
          throw new Error("执笔把正文全写成了主角的新台词。");
        }
        value = { ...parsed, paragraphs };
        break;
      } catch (error) {
        if (inner >= 2) {
          throw error;
        }
        extra.push(
          error instanceof Error && error.message.includes("hint")
            ? WRITER_HINT_RETRY
            : input.auto === true
              ? WRITER_AUTO_RETRY
              : WRITER_RETRY,
        );
      }
    }
    if (value === null) {
      continue;
    }
    const echo = findEchoKind(input.input, value.paragraphs, input.bible);
    const repeatedQuestion =
      endsWithQuestion(value.paragraphs) &&
      recentEndsWithQuestion(input.recent);
    const missingLine = findMissingLine(
      value.paragraphs,
      input.thoughts,
      input.present,
    );
    const inventedLine =
      pickProtagonist(input.bible) === null || input.auto === true
        ? findInventedLine(value.paragraphs, input.thoughts, input.present)
        : findInventedLine(value.paragraphs, input.thoughts, input.present, {
            bible: input.bible,
            protagonistId: pickProtagonist(input.bible)?.id ?? "",
            playerAnchor: input.playerAnchor,
          });
    const directionEcho = findDirectionEcho(value.paragraphs, input.direction);
    if (
      echo === null &&
      !repeatedQuestion &&
      missingLine === null &&
      inventedLine === null &&
      directionEcho === null
    ) {
      return { value, attempts };
    }
    if (round < 2) {
      if (echo !== null) {
        extra.push(ECHO_RETRY);
      }
      if (repeatedQuestion) {
        extra.push(QUESTION_RETRY);
      }
      if (missingLine !== null) {
        extra.push(MISSING_LINE_RETRY);
      }
      if (inventedLine !== null) {
        extra.push(INVENTED_LINE_RETRY);
      }
      if (directionEcho !== null) {
        extra.push(DIRECTION_RETRY);
      }
      continue;
    }
    if (
      missingLine !== null ||
      inventedLine !== null ||
      directionEcho !== null
    ) {
      console.info("[api/turn] v2-writer-line action=fallback");
      value = fallbackWriter(input);
    }
    if (echo === null) {
      return { value, attempts };
    }
  }

  throw new Error("执笔两次都复读了玩家的话。");
}

/** 极端情况下用人物输出拼一个兜底正文，保证这一回合不 502。 */
export function fallbackWriter(input: WriterInput): WriterOutput {
  const protagonist = pickProtagonist(input.bible);
  const paragraphs: string[] = [];
  const reactions: string[] = [];
  for (const id of input.present) {
    const thought = input.thoughts[id];
    if (thought === undefined) {
      continue;
    }
    if (id === protagonist?.id) {
      // 手动回合主角由玩家输入写；托管回合只收已标记为 AI 结算的主角输出。
      if (input.auto !== true || thought.origin !== "ai") {
        continue;
      }
    }
    const name = nameOf(input.bible, id);
    const steps = thought.steps ?? [];
    if (steps.length > 0) {
      for (const step of steps) {
        const action = step.action.trim();
        const rawLine = step.line.trim();
        const line =
          rawLine !== "" &&
          findEchoKind(input.input, [`「${rawLine}」`], input.bible) === null
            ? rawLine
            : "";
        if (action !== "" || line !== "") {
          reactions.push(
            `${name}${action === "" ? "" : action}${line === "" ? "" : `「${line}」`}`,
          );
        }
      }
      continue;
    }
    const action = thought.action.trim();
    const rawLine = thought.line.trim();
    // 兜底正文也不能复读玩家原话；命中的台词直接丢掉，只留动作。
    const line =
      rawLine !== "" &&
      findEchoKind(input.input, [`「${rawLine}」`], input.bible) === null
        ? rawLine
        : "";
    if (action !== "" || line !== "") {
      reactions.push(
        `${name}${action === "" ? "" : action}${line === "" ? "" : `「${line}」`}`,
      );
    }
  }
  paragraphs.push(
    "场面停了一拍。",
    reactions.length === 0
      ? "对面的人没有立刻接话，只把目光落在他身上。"
      : reactions.join(""),
    "这一拍没有散，反而更紧了。",
  );
  return {
    paragraphs,
    hint: "对方刚给了反应。你可以看她的态度，也可以换个动作或开口。",
    ending: null,
  };
}

export function writerClockText(clock: ClockItem[]): string {
  return describeClock(clock);
}
