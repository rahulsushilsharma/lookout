---
name: lookout
description: Shared project memory and task list in .lookout/ (direction, tasks, memory, log), read and written with the lookout CLI. Use at the start of work in any repo that has a .lookout/ folder, before picking up or finishing a task, when recording a decision or gotcha, or when the user says "lookout", "brief", "claim the task" or "add a task".
---

# Lookout

A repo with a `.lookout/` folder keeps its plan in plain markdown, shared by every agent and the human. `direction.md` and `memory.md` are in `.lookout/`. `tasks.md` and `log.md` are in `.git/lookout/`, one copy for all branches and worktrees; ignore any copy an old branch brings back in `.lookout/`. Outside git, and before `lookout init` has moved them, all four are in `.lookout/`.

| File | Holds | Who edits |
|------|-------|-----------|
| `direction.md` | goal, current focus, out of scope | human only |
| `tasks.md` | tasks under `## Open`, `## Doing`, `## Done` | agents and human, via the CLI |
| `memory.md` | decisions, gotchas, conventions not obvious from code | agents and human |
| `log.md` | one line per piece of work, append-only | the CLI |

## Rules

1. **Start with the brief.** Run `lookout brief` before exploring the code. If a SessionStart hook already put it in context, don't run it again. Use `lookout brief --full` only when the brief says it was cut.
2. **Claim before working.** `lookout task start <id> @<agent>` (`@claude` for Claude Code, `@agy` for Antigravity: the dashboard matches these names to live sessions). Run it again when a new session resumes a Doing task: the dashboard shows the task as Paused until a live session claims it. Never work on a task someone else holds in Doing without asking.
3. **Finish with the CLI.** `lookout task done <id>`. It ticks the task, dates it and writes the log line.
4. **New work goes in as a task.** Found a bug or follow-up along the way? `lookout task add "<title>" [@owner] [#label]`. Don't fix unrelated things silently.
5. **Memory is for what the code can't tell.** Add to `memory.md` only decisions with their reason, gotchas and conventions. Keep each entry to one or two lines. No summaries of the code, no session notes.
6. **Never edit `direction.md`** without the human's explicit approval. Propose the change in chat instead.
7. **Stay in scope.** If a request conflicts with "Out of scope" in direction, say so before doing it.

## Commands

```
lookout brief [project] [--full]                 # context pack, ~2k tokens
lookout task add "<title>" [@owner] [#label]     # new task in Open, next T<n>
lookout task start <id> [@owner]                 # move to Doing, set owner
lookout task done <id>                           # move to Done, date it, log it
lookout log [@agent] "<text>"                    # add a line to the work log
lookout init [project]                           # create .lookout/ (only when the human asks)
```

IDs accept `T12` or `12`. The CLI locks `tasks.md`, so edit tasks through it rather than by hand while other agents may be running.

## First session in a new `.lookout/` (onboarding)

When the brief says "Direction: Not set yet":

1. Read README, recent commits (`git log`), the newest session or knowledge log (any `*LOG*.md`, `*SESSION*.md`, `*NOTES*.md`, also under `docs/` or `research/`), then PLAN/TODO/ROADMAP files. If a plan file is older than recent commits, trust the commits and the newest log. Don't explore the code beyond the structure map.
2. Draft `direction.md` (goal, current focus, out of scope, 2 to 6 lines total) and show it to the human. Write it only after they approve.
3. Add the open work you found as tasks with `lookout task add`, at most 10, and list them for the human.
4. Add up to 5 non-obvious facts to `memory.md` (decisions, gotchas), only ones you can cite from a file or commit.

Do this once, in the first session, before the user's own request only if they asked for onboarding; otherwise mention it in one line and do the user's request.

## When there is no `.lookout/`

Don't create one on your own. Mention that `lookout init` is available, once, and carry on.
