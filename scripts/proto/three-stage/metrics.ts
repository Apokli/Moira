import type { Ledger } from "../../../lib/session";

const META_ECHO = /你刚才说|这两个字|重复了一遍|复述|把[这那](?:两|三|几)个字|这几个字|学说了一遍|重复说/g;
const BOOKKEEPING =
  /你欠我|我给的|我认|准许|不算数|再给一次|这是最后一次/g;
const NUDGE = /走吧|跟我来|快点|不早了|明天|改天|下次/g;

const QUOTED_IN_OUTPUT = /「[^」]*」|“[^”]*”/g;
const HAN_RUN = /[\u3400-\u4dbf\u4e00-\u9fff]+/g;
const MIN_QUOTE_ECHO = 8;

function countMatches(text: string, pattern: RegExp): number {
  const global = new RegExp(pattern.source, "g");
  return [...text.matchAll(global)].length;
}

/** 玩家输入里 ≥8 字的连续中文片段。 */
function playerSpans(input: string): string[] {
  const spans: string[] = [];
  for (const match of input.matchAll(HAN_RUN)) {
    const run = match[0];
    for (let start = 0; start <= run.length - MIN_QUOTE_ECHO; start += 1) {
      spans.push(run.slice(start, start + MIN_QUOTE_ECHO));
    }
  }
  return spans;
}

/** 正文引号里有没有照念玩家说过的 ≥8 字片段。 */
function countQuoteEcho(paragraphs: string[], input: string): number {
  const spans = playerSpans(input);
  if (spans.length === 0) {
    return 0;
  }
  let hits = 0;
  for (const quoted of paragraphs.join("\n").matchAll(QUOTED_IN_OUTPUT)) {
    const inner = quoted[0].slice(1, -1);
    if (spans.some((span) => inner.includes(span))) {
      hits += 1;
    }
  }
  return hits;
}

/** 正文引号里的台词；引擎 B 直接用角色返回的 line。 */
export function dialogueOf(paragraphs: string[], lines: string[] = []): string {
  if (lines.length > 0) {
    return lines.join("\n");
  }
  return [...paragraphs.join("\n").matchAll(QUOTED_IN_OUTPUT)]
    .map((match) => match[0].slice(1, -1))
    .join("\n");
}

export interface AdvancementSignal {
  facts: boolean;
  /** place 或 time 任一变化。 */
  moved: boolean;
  condition: boolean;
  /** 任一角色输出 gives 非空；引擎 A 没有这一项。 */
  gives: boolean;
  /** 四项里成立几项，0–4。 */
  count: number;
}

export interface TurnMetrics {
  echoMeta: number;
  echoQuote: number;
  bookkeeping: number;
  nudge: number;
  advancement: AdvancementSignal;
  chars: number;
  paragraphs: number;
}

export interface MetricsInput {
  paragraphs: string[];
  playerInput: string;
  dialogueLines?: string[];
  before: Ledger;
  after: Ledger;
  /** 角色这一拍实际让出的东西；引擎 A 没有这一项。 */
  gives?: string[];
}

function conditionChanged(before: Ledger, after: Ledger): boolean {
  for (const member of after.cast) {
    const old = before.cast.find((item) => item.id === member.id);
    if (old === undefined || old.condition !== member.condition) {
      if (member.condition.trim() !== "") {
        return true;
      }
    }
  }
  return false;
}

export function measureTurn(input: MetricsInput): TurnMetrics {
  const text = input.paragraphs.join("\n");
  const dialogue = dialogueOf(input.paragraphs, input.dialogueLines);
  const advancement: AdvancementSignal = {
    facts: input.after.facts.length > input.before.facts.length,
    moved:
      input.after.place !== input.before.place ||
      input.after.time !== input.before.time,
    condition: conditionChanged(input.before, input.after),
    gives: (input.gives ?? []).some((item) => item.trim() !== ""),
    count: 0,
  };
  advancement.count = [
    advancement.facts,
    advancement.moved,
    advancement.condition,
    advancement.gives,
  ].filter(Boolean).length;

  return {
    echoMeta: countMatches(text, META_ECHO),
    echoQuote: countQuoteEcho(input.paragraphs, input.playerInput),
    bookkeeping: countMatches(text, BOOKKEEPING),
    nudge: countMatches(dialogue, NUDGE),
    advancement,
    chars: input.paragraphs.reduce((sum, item) => sum + item.length, 0),
    paragraphs: input.paragraphs.length,
  };
}

export function givesCount(gives: string[]): number {
  return gives.filter((item) => item.trim() !== "").length;
}
