# 三段式原型（离线对比实验）

只用于对比两套回合引擎，不进页面、不进 API 路由，也不改 `app/` 与 `lib/` 的任何生产代码。

- **A 单次调用**：直接调用现有 `generateTurn`，一行不改。
- **B 三段式**：① 导演定节拍 → ② 角色 agent 用自己的声音回应 → ③ 执笔成文并独占账本写入。

## 怎么跑

key 只从仓库外的私有文件读进进程环境变量；脚本不写任何 `.env*`。

```bash
npx -y tsx@4.23.15 scripts/proto/three-stage/run.ts \
  --engine b \
  --bible C:/Users/banha/AppData/Local/Temp/opencode/proto-bible.json \
  --inputs C:/Users/banha/AppData/Local/Temp/opencode/proto-inputs.json \
  --out C:/Users/banha/AppData/Local/Temp/opencode/proto-out \
  --turns 10
```

`--engine a` 跑现有引擎。两次跑完后，`--out` 目录里会有：

- `turns-a.jsonl` / `turns-b.jsonl`：每回合一条，含完整正文、完整账本、该回合 beat / 角色输出、耗时、token、自动检出与 `violations`。
- `summary.md`：两边的指标表（含「出手者」「tasks」列）、第 4/7/10 回合正文原文、B 引擎的 beat 与角色原始 JSON 样例、每条 task 的主人 / outcome / result 表、outcome 序列与出手者统计、总 token、失败次数与违规回合。
- 只改 `summary.md` 时加 `--summary-only --out <dir>`，不会再调模型。

fake 上游联调时，先在外部进程环境里设置 `MOIRA_LLM=compat`、`MOIRA_LLM_BASE_URL`、`MOIRA_LLM_API_KEY`、`MOIRA_LLM_MODEL`；`run.ts` 不会覆盖已经存在的环境变量，也不会把私有文件内容写进仓库。

## 指标怎么算（`metrics.ts`）

- **复读**：
  - `echoMeta`：正文出现「你刚才说」「这两个字」「重复了一遍」「复述」等元话语的次数。
  - `echoQuote`：正文引号内包含玩家输入里 ≥8 字连续中文片段的引号段数。
- **记账腔**：`你欠我`、`我给的`、`我认`、`准许`、`不算数`、`再给一次`、`这是最后一次` 在正文里的出现次数。
- **催场**：`走吧`、`跟我来`、`快点`、`不早了`、`明天`、`改天`、`下次` 只在人物台词里统计；引擎 A 的台词从正文引号里取，引擎 B 直接取角色输出的 `line`。
- **推进信号**：四项里成立几项——本回合 `facts` 增加、`place` 或 `time` 变化、在场人物 `condition` 变化、任一角色 `gives` 非空。引擎 A 没有 `gives`，这一项恒为否。
- **`placeMissing`**：本回合结束后 `place` 或 `time` 仍为空。
- **`playerMoveHonored`**：玩家输入命中与 `lib/llm/turn.ts` 相同的移动窄词表时，本回合 `place` 或 `time` 是否真的变了；没变写进 `violations` 的 `player-move-ignored`。
- **`directorRepeat`**：这一拍任意一条 `tasks[].want` 与之前用过的任一 `want` 的最长公共子串 ÷ 较短者长度 ≥ 0.6；命中写进 `violations` 的 `director-repeat`。
- **`outcomeKind`**：这一拍导演各条 `tasks[].outcome` 用 `/` 连起来（如 `give/refuse`）；只有一条时就是那个值。引擎 A 没有这一项。`summary.md` 另统计连续 `refuse` 的最长长度（两项都 `refuse` 才算一拍）。
- **`beatChangeRepeat`**：本拍 `change` 与「本场已经落地的改变」（账本最近 8 条 `facts`）逐条做最长公共子串 ÷ 较短者长度，任一条 ≥ 0.6 即命中（疑似换词重复）。
- **字数**：本回合正文总字数与段数。

## 针对 B 的硬规则

- 执笔输入带一张只读代词表（`id / 名字 / 代词 / 是否主角`，第一个角色按创建向导约定视为主角），正文代词以表为准。
- 导演与角色都知道「玩家控制的是谁」：玩家原话里的「我」就是主角；主角不写进 `beat.who`，也不由角色 agent 代演。
- `beat.tasks` 是 1–2 项，每项 `{ id, want, how, outcome, result }`，一项属于一个在场人物；`id` 唯一、不是主角，`beat.who` 由 `tasks` 的主人推出。两项 `want` 不能是同一件事换说法；不许出现「只当见证 / 递水 / 旁观 / 替别人传话」的任务，命中会重试一次。只有一个人有事要做时只给一条，另一个人不进 `tasks`。
- 每个角色 agent 只拿到自己那一条 `task`，看不到别人的 `want`；角色输出不能替别人完成诉求。
- `update` 必须带非空 `place` / `time`：第一回合从第一个场景推断，之后沿用上一回合，只有玩家明确移动或快进才改。为空会重试；玩家移动了而 `place` 没变也会重试一次，仍不行则沿用旧值并在 `violations` 记 `place-empty` / `player-move-ignored`。
- 导演必须照办玩家的移动命令；人物不得用身体阻挡主角离开或前进。
- 导演输出 `repeatKey`（4–8 字诉求标签），写这一拍最主要那一项（`tasks` 第一项）的标签；同一诉求最多出现两次；第三次先重试一次要求给结果，仍重复则接受并记 `director-repeat`。`tasks[].want` 的字符重合度另按 `directorRepeat` 统计。`repeatKey` 为空会重试一次，仍为空则用第一项 `want` 前 8 字兜底，保证后续防重复有得比。
- 导演输入带「本场已经落地的改变」（账本最近 8 条 `facts`）；新 `change` 与其中任一条重合 ≥ 0.6 会重试一次，要求写成真的状态变化。
- 每拍每条 `task` 必须有 `outcome`（`give` / `refuse` / `shift`）与写清具体内容的 `result`。同一诉求的第三拍必须全部落到 `give` 或 `refuse`；已经给过结果的 `repeatKey` 不许再捡回来，必须换新诉求或 `shift`。
- 角色输入只带自己那条 `task.outcome` / `task.result`，输出必须兑现：`give` → `gives` 非空，`refuse` → `refuses` 非空，`shift` → `action` 里能看出换了新事；没兑现会重试一次。
- 执笔先写玩家的动作已经发生，再写别人怎么反应；正文要让读者能看出每个 `task` 的主人各自想干什么、各自拿到或失去了什么，两人诉求冲突时要写出谁让了、谁拿到了。代词按表；场上男女都有时用「你们」或名字，不许按自己一方性别写成「她们」「他们」。
- 人物不许提出换地点或带主角去别处，目的地只能由玩家提出；玩家没移动时 `place` 不许变。主角只做玩家写过的动作，执笔不许给他补「跟上」「转身」「换手」这类收尾动作。

## 失败兜底

导演解析失败三次：记一条 `stage-failed`，这一回合导演任务置空、跳过角色调用，执笔照常跑。
角色解析失败两次：只跳过这个角色，其他角色与执笔继续。
执笔解析失败三次：记一条 `stage-failed`，本回合用占位正文与空账本增量继续，整轮实验不中断。
`place-empty` 属于兜底（不算阶段失败），会写进该回合的 `violations`。
