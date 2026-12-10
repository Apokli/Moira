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

- 只改 `summary.md` 时加 `--summary-only --out <dir>`，不会再调模型。

- `turns-a.jsonl` / `turns-b.jsonl`：每回合一条，含完整正文、完整账本、该回合 beat / 角色输出、耗时、token 与自动检出。
- `summary.md`：两边的指标表、第 4/7/10 回合正文原文、B 引擎的 beat 与角色原始 JSON 样例、总 token 与失败次数。

fake 上游联调时，先在外部进程环境里设置 `MOIRA_LLM=compat`、`MOIRA_LLM_BASE_URL`、`MOIRA_LLM_API_KEY`、`MOIRA_LLM_MODEL`；`run.ts` 不会覆盖已经存在的环境变量，也不会把私有文件内容写进仓库。

## 指标怎么算（`metrics.ts`）

- **复读**：
  - `echoMeta`：正文出现「你刚才说」「这两个字」「重复了一遍」「复述」等元话语的次数。
  - `echoQuote`：正文引号内包含玩家输入里 ≥8 字连续中文片段的引号段数。
- **记账腔**：`你欠我`、`我给的`、`我认`、`准许`、`不算数`、`再给一次`、`这是最后一次` 在正文里的出现次数。
- **催场**：`走吧`、`跟我来`、`快点`、`不早了`、`明天`、`改天`、`下次` 只在人物台词里统计；引擎 A 的台词从正文引号里取，引擎 B 直接取角色输出的 `line`。
- **推进信号**：四项里成立几项——本回合 `facts` 增加、`place` 或 `time` 变化、在场人物 `condition` 变化、任一角色 `gives` 非空。引擎 A 没有 `gives`，这一项恒为否。
- **字数**：本回合正文总字数与段数。

## 失败兜底

导演解析失败两次：记一条 `stage-failed`，这一回合导演任务置空、跳过角色调用，执笔照常跑。
角色解析失败两次：只跳过这个角色，其他角色与执笔继续。
执笔解析失败两次：记一条 `stage-failed`，本回合用占位正文与空账本增量继续，整轮实验不中断。
