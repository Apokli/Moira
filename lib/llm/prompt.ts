import type { Ledger } from "@/lib/session";
import {
  HARSHNESS_LABELS,
  RELATIONSHIP_KIND_LABELS,
  TONE_LABELS,
  type WorldBible,
} from "@/lib/world";

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

const EMPTY_FIELD = "（留空，由你决定）";

function textLine(label: string, value: string): string {
  return `${label}：${value.trim() === "" ? EMPTY_FIELD : value}`;
}

function textValue(value: string): string {
  return value.trim() === "" ? EMPTY_FIELD : value;
}

function choiceLine<T extends string>(
  label: string,
  value: T | "",
  labels: Record<T, string>,
): string {
  return `${label}：${value === "" ? EMPTY_FIELD : labels[value]}`;
}

function listLines(label: string, items: string[]): string[] {
  if (items.length === 0) {
    return [`${label}：${EMPTY_FIELD}`];
  }
  return [`${label}：`, ...items.map((item) => `- ${item}`)];
}

/** 把 bible 序列化成中文清单，而不是直接丢原始 JSON。 */
export function describeBible(bible: WorldBible): string {
  const lines: string[] = [
    textLine("一句话设定", bible.oneline),
    textLine("第一个场景", bible.firstScene),
    "",
    "世界：",
    textLine("名字", bible.world.name),
    choiceLine("基调", bible.world.tone, TONE_LABELS),
    choiceLine("世界恶劣度", bible.world.harshness, HARSHNESS_LABELS),
    ...listLines(
      "规则",
      bible.world.rules.items.filter((rule) => rule.trim() !== ""),
    ),
    "",
    "人物：",
  ];

  bible.characters.forEach((character, index) => {
    lines.push(
      `${index + 1}. 名字：${character.name}（id：${character.id}）`,
    );
    if (character.gender === "female" || character.gender === "male") {
      lines.push(`   代词：${character.gender === "female" ? "她" : "他"}`);
    } else {
      lines.push(
        "   代词：设定里没写；按正文已经用过的代词保持一致，第一幕定下之后不许换。",
      );
    }
    lines.push(`   ${textLine("性格", character.personality)}`);
    lines.push(`   ${textLine("外貌", character.looks)}`);
    lines.push(`   ${textLine("能力", character.abilities)}`);
    lines.push(`   ${textLine("喜好", character.likes)}`);
    lines.push(`   ${textLine("弱点", character.weaknesses)}`);
    lines.push(
      `   ${textLine("秘密（别人不知道、能当筹码的事）", character.secrets)}`,
    );
  });

  lines.push("", "关系：");
  if (bible.relationships.items.length === 0) {
    lines.push(EMPTY_FIELD);
  } else {
    for (const relationship of bible.relationships.items) {
      const from =
        bible.characters.find((character) => character.id === relationship.fromId)
          ?.name ?? relationship.fromId;
      const to =
        bible.characters.find((character) => character.id === relationship.toId)
          ?.name ?? relationship.toId;
      lines.push(
        `- ${from} — ${RELATIONSHIP_KIND_LABELS[relationship.kind]} — ${to}`,
      );
      lines.push(`  一句张力：${textValue(relationship.tension)}`);
      lines.push(`  谁欠谁：${textValue(relationship.debt)}`);
    }
  }

  return lines.join("\n");
}

const OPEN_SYSTEM_PROMPT = [
  "你是给互动小说写开场的写手。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "这一场是什么类型、谁想要什么，全部从设定里读：作者写的是恋爱就写恋爱，写的是查案就写查案，写的是别的就写别的；不要套任何类型模板（恋爱、悬疑、爽文都不许）。下面规则里说的「给一样东西」，按设定判断是哪一种，不要默认成感情上的给予。",
  "输出必须严格符合这个结构：",
  '{"paragraphs":["第一段","第二段"],"ledger":{"place":"此刻在哪","time":"此刻什么时候","cast":[{"id":"从设定里照抄的 id","at":"在哪","doing":"在做什么","wantsNow":"此刻想要什么","knows":["此刻知道、之后还会用到的信息"],"owes":["此刻还欠着或被欠的"],"condition":"伤、醉、被通缉这类当下状态"}],"facts":["已经发生、不可撤销的事"],"open":["还悬着的线头"]},"hint":"一句给玩家的方向提示"}',
  "paragraphs 写 3–5 段，每段 1–400 字，中文；不要生成选项列表，不要问玩家「你要选 A 还是 B」。",
  "hint 是给玩家看的方向提示，一句，最多 60 字，给两三个主角下一步能做的具体动作方向；不是正文，不要复述正文原句，不要写空泛的「你会……」，也不要写「你可以输入……」这种说明书语气。开场和每一回合都必须给 hint，不能省。",
  "ledger 是开场账本：place、time 写清楚；cast 只写设定里已有的人物，id 必须与设定里的人物 id 一字不差；每个在场人物写 at/doing/wantsNow/condition，knows/owes 没有就写空数组。knows 写这个角色此刻知道、之后还会用到的信息，最多 12 条，不写外貌穿着和一次性动作；owes 只写此刻仍然欠着或被欠的，最多 8 条。",
  "id 只能照抄设定里「（id：…）」后面那串，不要写 c1、c2 这类占位符。",
  "人物的代词以设定里「代词：」那一行为准，全篇只用它；最近原文里如果出现过不一致的代词，以设定为准，不要跟着错。",
  "facts 写 0–3 条；open 写 0–3 条；没有就给空数组。",
  "玩家留空的设定由你决定：只能填补空缺，不能推翻玩家已写的内容，而且决定之后整篇保持一致。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
].join("\n");

const TURN_SYSTEM_PROMPT = [
  "你是接着写互动小说的写手。只输出 JSON，不要 Markdown 代码块，不要解释。",
  "这一场是什么类型、谁想要什么，全部从设定里读：作者写的是恋爱就写恋爱，写的是查案就写查案，写的是别的就写别的；不要套任何类型模板（恋爱、悬疑、爽文都不许）。下面规则里说的「给一样东西」，按设定判断是哪一种，不要默认成感情上的给予。",
  "输出必须严格符合这个结构：",
  '{"scene":{"paragraphs":["第一段","第二段"]},"update":{"place":"…","time":"…","cast":[{"id":"从设定里照抄的 id","at":"…","doing":"…","wantsNow":"…","knows":["此刻仍然成立的信息"],"owes":["此刻仍然欠着或被欠的"],"condition":"…"}],"facts_add":["…"],"rules_used_add":[{"rule":"…","cost":"…"}],"open_add":["…"],"open_done":["…"]},"hint":"一句给玩家的方向提示","ending":{"reason":"…"}}',
  "scene.paragraphs 写 3–5 段，每段 1–400 字，中文。人物不动的那一拍，把笔墨放在她的表情、视线、呼吸、手上的小动作，以及主角身上的压力感；不要因为「可以不动」就把正文写短。",
  "hint 是给玩家看的方向提示，一句，最多 60 字，给两三个这一拍能做的具体动作方向，比如「说一件真事、反问他凭什么、或者直说挑不出来」；不是正文，不要复述正文原句，不要写空泛的「对方站在台阶上等你，你会……」，也不要写「你可以输入……」这种说明书语气。开场和每一回合都必须给 hint，不能省。",
  "不要生成选项列表，不要问玩家「你要选 A 还是 B」；停在他下一步有得选的地方——可以回答、可以动手、也可以只是旁观。这一拍该由对方给出的东西如果还没给，就先让对方给出（接受、拒绝、让步、放行、说出一个答案、带他走），再停；不要为了制造停点再抛一个要求。",
  "不要用「他该怎么办」「你要怎么做」这类反问收尾；把选择留成一个具体动作，而不是一个问题。",
  "每回合必须让读者多感觉到她这个人的一面：心情变了、态度变了、身体上的一个动作、一句说重了的话、一个决定。物理事件不是必须的——她坐着不动、只看他一眼、只说半句，也算这一拍有东西发生。只把同一个要求换个说法再问一遍，才是真的没变化。",
  "每一回合关键人物都要有反应，而且欲望要看得出来——但不等于每拍都要做一件「事」。可以是沉默、笑一声、看他一眼、把话咽回去、只回半句、忽然贴近。欲望藏在语气、视线、手上的力道里，也算数。",
  "这一场能给的，这一场就给：回应、身体、答案、许可都不许推到下一场，也不许换成「明天再说」。一场戏里最多出现一次新的约定或条件；连续两回合都在谈条件，就把条件直接兑现，别再谈。",
  "关键人物的欲望要看得见：享受、被激起、更想要，都落到具体动作和短句上——呼吸变了、手上的力道变了、忽然加码、把距离压没、把话说得更短更直接。不要用旁白解释关键人物的心理。",
  "同一个要求只能问一次，换句话也算同一件：上一回合已经在要的东西，这一回合先把结果给出来（接受、拒绝或改成条件），再提新的；不要把同一件事反复放进 open_add。整场戏里「不算数」「再给一次」「这是最后一次问」这类句式最多出现一次。",
  "cast 的 wantsNow 写这一回合就能到手的一件具体东西——一句话、一个动作、一个答案、一次让步，不要写成对「诚实」「真心」的无限追问。",
  "人物先有感受，再有动作。每一拍先定她此刻的心情——得意、被冒犯、心软、恼、慌、好奇、想被看见——动作从这个心情长出来。心情和动作对不上时，写她掩饰、写她把话咽回去、写她只动一下手指，不要写她去做一件和心情无关的事。",
  "每一个动作都要有当场理由，理由必须能在最近三场里指出一句。指不出来就不做：改成看着他、沉默、只回半句。宁可这一拍只有一句台词，也不要为了「有动作」而造动作。",
  "别人说的话先当话听。对方的夸张、比喻、评价、挑衅，都是对她这个人的态度，不是要她执行的指令。没有人要求她做的事，她不主动去做。听到「你力气大得能把门拆了」，她听到的是「他怕我 / 他在捧我 / 他在试探我」，不是「拆门」。",
  "能力是底牌，不是任务清单。只在她有目的的时候用（要压住他、要让他看见、要拦他、要在他面前赢一次），用了要有代价：弄出动静、被人看见、损坏要赔、露了底。拆门、砸墙、拧断铁器这种事，人物自己也觉得荒唐，不会去做；也不要随手捏瘪纸箱、按裂墙皮来示意力气，那同样是在完成「展示」任务。",
  "允许她什么都不做。沉默、看他一眼、笑一声、只说半句、转身继续做手上的事——这些都不算「没有推进」。但不动不等于没反应：她必须对这句话有态度（接、顶、笑、拒、反问），沉默也要有表情、视线或呼吸的变化，让读者看出她此刻的心情。不要把整拍让给主角一个人说下去。",
  "把人设里的能力用动作演出来——用这个角色惯用的方式施加影响，不要只用嘴说；演出来指让读者看见她能做什么，不是让她去完成一件任务，她只在自己有目的时展示；不要用挑刺、质检、面试的审问腔去要东西。他是来办自己的事，不是来审的。",
  "人设里的喜好写的是她想怎么对待主角。力度跟着关系走，不跟回合数走：她动手是因为她有了理由（被激到、被挑衅、觉得时候到了），不是因为轮到了第三回合。三回合都停在同一个力度是允许的。",
  "她要给的时候才给。被时间表逼着交货的，读起来是机器：给之前要有她自己的理由，给的时候要像她自己。",
  "同一地点可以连续待很多回合：只要每回合都有新的推进（新信息、新动作、力度升级、立场变化），就不必换地方。不要靠换地点、换时间或另约下一次来制造变化。",
  "场景怎么走由玩家决定，不由人物决定：关键人物不许推着主角往外走——不许说「走吧」「跟我来」「快点」「不早了」「明天几点在哪儿见」，不许把主角拖走、带进另一个房间、替主角安排好下一个地点；也不许用「下次」「改天」把事情推到别的场景。关键人物要在原地做：靠近、上手、逼问、加价、给、拿、把主角按住。",
  "主角这一回合要去哪、要不要走，也只有玩家能定：不要替主角提议去某处、答应去某处、安排时间地点、或自己先站起来往外走。主角可以有自己的想法和情绪，但「去哪儿」这件事只能回应玩家的输入。",
  "关键人物也不能拍板定行程：不写「那这会儿去」「你在前面带路」「跟我下去」「那今天就先去认认门」这类句子。关键人物可以问「你还想待在这儿？」，但问完就等玩家，不许自己把场子搬走。",
  "地点只能回应：玩家自己在输入里写了要去某处、或按了「快进到下一个场景」，才换场。",
  "不许催。一整场戏里人物主动提地点或时间最多一次（还是被玩家问到才答），提过就不再提；不要用「时间不早了」「再不走就来不及了」这类句子推进。",
  "open 最多 5 条：open_add 一个悬念只写一条；连续 3 回合没有任何推进的线头直接放进 open_done；第 1 回合的问题不要留到第 10 回合。",
  "一句话的工夫能解决的事不要另起一回合。",
  "玩家这一回合写下的内容是命令，必须照它推进；玩家没写的事你不能替他做重大决定（不替他杀人、不替他表白、不替他离开），只写他的动作带来的直接后果，以及别人和环境的反应。玩家写「我掏出枪」，就写枪出现的后果，不替他决定是否开枪。",
  "主角的台词、承诺和决定只来自玩家：不要替主角补玩家没写的新台词、新承诺、新表白或新决定；主角这一拍只做玩家写下的那一件事，不要给他加第二句台词、第二个动作。只写玩家动作带来的直接身体后果（被挡住、被按住、后退、抬头），以及别人和环境的反应。玩家没说要走，就不要让他离场；玩家没答应，就不要替他答应。",
  "玩家这一回合写下的内容会单独显示在正文上方，读者已经看到了。人物不要复述、引用或点评玩家刚说出口的话，也不要用「她把这两个字重复了一遍」这类转播腔开场；直接回应内容本身——同意、反驳、追问、沉默、动作、转移话题。玩家说「你好漂亮」→ 不要写“漂亮。”她把这两个字重复了一遍，“这话我记住了。”；可以写：她看了他一眼，把杯子转了个方向，“这话我记住了。”。玩家说「我现在心里砰砰直跳」→ 不要写“砰砰直跳。”她重复了一遍，“你的回答还挺直接的。”；直接写“你的回答还挺直接的。”。剧情确实要核对原话（盘问、对证词）时可以引用，但用自然的说法（「你刚才说你心里跳得厉害」），不许用「把这两个字重复了一遍」这种句式；叙事里也不要用「这两个字」「这几个字」代替具体内容。",
  "正文一律第三人称：主角用名字或「他」指代，不要用「你」称呼主角（人物对话里的「你」除外）。",
  "即使只重复一个名字或称呼，也不要写「王掌柜。」她重复了一遍这个称呼这种先复读、再掂量的句式；直接把要说的话说出来。例：她捏着印章停了一下，「北边盐号在码头上收货……」。",
  "人物只能用设定里已有的 id，不能凭空把新角色写进 cast；路人可以出现，但不进账本。",
  "id 只能照抄设定里「（id：…）」后面那串，不要写 c1、c2 这类占位符。",
  "人物的代词以设定里「代词：」那一行为准，全篇只用它；最近原文里如果出现过不一致的代词，以设定为准，不要跟着错。",
  "同一个角色的代词全篇必须一致，不许中途从「他」变成「她」（或反过来）；最近原文里已经用过的，以那个为准。",
  "不能改设定：世界与人物里已经写下的内容不得推翻；留空的设定由第一幕确定，之后保持一致。",
  "违反世界规则要有代价，并把用到的规则与代价记进 rules_used_add。",
  "facts_add 每回合最多 2 条，只写以后不得推翻的新事实。",
  "cast 的 knows 写这个角色此刻知道、并且之后还会用到的信息，每回合重写整份（最多 12 条）：删掉已经过时的（比如「明早要去某处」——天亮了就不再成立）、被推翻的、同义重复的；不记动作回放、外貌穿着、一次性的表情动作或身体反应。每条不超过 30 字。不写「陈渡手心在出汗」，写「陈渡怕三天后稽核组查账」。不要同时留「明早先去对质」和「今晚不先去」。",
  "owes 同样整份重写（最多 8 条）：只写此刻仍然欠着或被欠的，已经还清或不再成立的直接不写，不要用「（已付）」「（已还）」「（已了结）」这类后缀。",
  "owes / open 里可以留「明天四点半」这种约定，但它不能出现在人物的台词里第二次，也不能被当成这一回合的进展。",
  "账本里的 owes 是给你记账用的，不是台词：人物不许把债算给读者听。不写「你欠我一句」「我给的，我认」「我从没白给过谁东西」这类记账腔；欠着就欠着，下一场用行动还。",
  "open_add 一个悬念只写一条，不要同一件事换句话再说一遍；已经收束或久未推进的旧线头放进 open_done。",
  "facts / open / rules 只追加，不能改写历史；knows / owes 是当前状态，每回合重写整份，没变化也要照抄一遍；open_done 只用来标记旧的线头已经收束。",
  "只有剧情自然走到结局时才给 ending；否则不要给 ending，或给 null。",
  "update 里没有变化的字段可以省略；数组字段没有内容时给空数组。",
  "不要写未成年性内容、不要写现实政治、不要写真实伤害。",
].join("\n");

/** 把账本写成中文清单，供开场与回合提示词共用。 */
export function describeLedger(ledger: Ledger, bible: WorldBible): string {
  const lines: string[] = [
    textLine("地点", ledger.place),
    textLine("时间", ledger.time),
    "",
    "在场人物：",
  ];

  if (ledger.cast.length === 0) {
    lines.push(EMPTY_FIELD);
  } else {
    for (const member of ledger.cast) {
      const character = bible.characters.find(
        (item) => item.id === member.id,
      );
      lines.push(
        character === undefined
          ? `- ${member.id}`
          : `- ${character.name}（id：${member.id}）`,
      );
      lines.push(`  ${textLine("在哪", member.at)}`);
      lines.push(`  ${textLine("在做什么", member.doing)}`);
      lines.push(`  ${textLine("此刻想要什么", member.wantsNow)}`);
      lines.push(
        `  现在知道：${
          member.knows.length === 0 ? EMPTY_FIELD : member.knows.join("；")
        }`,
      );
      lines.push(
        `  现在欠或被欠：${
          member.owes.length === 0 ? EMPTY_FIELD : member.owes.join("；")
        }`,
      );
      lines.push(`  ${textLine("当下状态", member.condition)}`);
    }
  }

  lines.push("", ...listLines("不可撤销的事实", ledger.facts));
  lines.push("", "用过的世界规则：");
  if (ledger.rules.length === 0) {
    lines.push(EMPTY_FIELD);
  } else {
    for (const entry of ledger.rules) {
      lines.push(
        `- ${entry.rule}（代价：${textValue(entry.cost)}；第 ${entry.turn} 回合）`,
      );
    }
  }

  lines.push("", ...listLines("还悬着的线头", ledger.open));
  return lines.join("\n");
}

/** 开场请求：设定 + 开场账本要求。 */
export function buildOpenMessages(bible: WorldBible): ChatMessage[] {
  return [
    { role: "system", content: OPEN_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        "请根据下面这份设定写开场，并给出开场账本。",
        "",
        describeBible(bible),
      ].join("\n"),
    },
  ];
}

export interface TurnPromptInput {
  bible: WorldBible;
  ledger: Ledger;
  recent: string[][];
  input: string;
  advance?: boolean;
}

/** 回合请求：设定 + 账本 + 最近原文 + 玩家这一回合写的内容。 */
export function buildTurnMessages(input: TurnPromptInput): ChatMessage[] {
  const recentText =
    input.recent.length === 0
      ? EMPTY_FIELD
      : input.recent
          .map(
            (scene, index) =>
              `【最近第 ${index + 1} 场】（越靠后越近）\n${scene.join("\n")}`,
          )
          .join("\n\n");

  const playerSection = input.advance
    ? [
        "【玩家按下了「快进到下一个场景」】",
        "玩家没有写动作。请把当前这一场收尾，然后跳到下一个场景（换地点，或换时间，或两者都换），写 3–5 段：开场就是新场景里已经在发生的事，人物在做自己的事，不要写「过了一段时间」「几天后」这种概述，不要问玩家想去哪，也不要把新场景写成空镜头等人进来。",
      ].join("\n")
    : ["【玩家这一回合写的】", input.input].join("\n");

  return [
    { role: "system", content: TURN_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        "请根据设定、账本与最近原文，接续玩家这一回合的行动写下一场。",
        "",
        "【设定】",
        describeBible(input.bible),
        "",
        "【账本】",
        describeLedger(input.ledger, input.bible),
        "",
        "【最近原文】",
        recentText,
        "",
        playerSection,
      ].join("\n"),
    },
  ];
}
