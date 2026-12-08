# Moira

**Interactive fiction writer, worldbuilder and narrative simulator.**

Moira is a small web app where the story is not written in advance. You make a choice, a model writes the next scene, and it stays consistent with everything that happened before.

It is also a personal experiment: one visible increment every week for six weeks, in public. See [The six-week experiment](#the-six-week-experiment).

---

## What it will be by week 6

One public URL. You open it, pick one of three stories, and play for ten minutes on your phone. The opening scenes are written by hand; everything after that is generated, remembers your choices, and ends in one of several endings.

**Not planned:** accounts, payments, a world editor, multiplayer, a "platform".

## How it works

- A story is a **world state** plus a **contract** the model must answer in.
- The first scenes are authored as JSON, so the first minute is always good.
- Each turn sends the current state, a compressed memory of what happened, and the player's choice. The model returns the next scene as JSON, which is validated before it reaches the screen. Invalid output falls back to a canned scene — the player never sees an error.
- State lives in the browser first. The small backend only holds the API key and enforces a daily cap.
- Every story declares its own language. Each scene must be written in it; if the player answers in another language, that scene follows the player. Language is a property of the story, not of the app.

## Stack

Next.js · TypeScript · Tailwind · **DeepSeek** (`deepseek-chat`) · **Cloudflare Pages + Functions**

Chosen for the smallest thing that can be online in six weeks, not for scale. The model key lives only in a Pages Function, with its own spend cap — never in the browser.

## Story text

The engine ships without story text. Put your own at `public/stories/moira-01.json` to play locally; without it the page shows an empty state.

## Generating the first scene

Default `MOIRA_LLM=mock`: an offline demo model, no network, no cost.
For a real model, set `MOIRA_LLM=compat` in `.env.local`.
Fill `MOIRA_LLM_BASE_URL`, `MOIRA_LLM_MODEL`, and `MOIRA_LLM_API_KEY` (see `.env.example`).
`.env.local` is git-ignored, so the key is never uploaded.

---

## The six-week experiment

This repository is also a personal experiment. I am not a professional writer, and this is not a startup. The point is to find out whether I can ship something every single week for six weeks, in public, without restarting or changing the subject.

**The rule:** by Sunday 22:00 (UTC+8) there is one new thing here that a stranger can open. It may be bad. It may be unfinished. It must exist.

| Week | Due | The thing that must exist |
|---|---|---|
| 1 | 12/13 | This README, plus a page that renders one hardcoded scene with two choices that actually change the text. No AI yet. |
| 2 | 12/20 | One complete hand-written story: 8–10 nodes, three endings, driven by the same engine. Playable locally. |
| 3 | 12/27 | The model writes the middle scene. Invalid JSON never reaches the player; a canned fallback covers it. |
| 4 | 1/3 | A story that remembers. Reload the page and continue; the model stays consistent with something from ten turns ago. |
| 5 | 1/10 | A public URL that opens on a phone, with a daily spend cap. Someone other than me finishes a story on it. |
| 6 | 1/17 | Three stories, a landing page, and the first 60 seconds work with no instructions. |

If a week is missed, it is recorded in the log and the next week continues. No restart, no new project, no changing the topic.

## Log

| Date | What happened |
|---|---|
| 2026-12-08 | Repository created. Scope and rules written down. |

## Why the name

Moira (Μοῖρα) — the Fates, who spin, measure and cut the thread. A story that is woven as you walk through it.
