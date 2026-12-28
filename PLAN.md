# Lookout v1 plan: from monitor to project brain

Agreed 2026-12-08.

## Goal

Lookout already shows every project and live agent activity. v1 adds a shared, file-based project brain that agents and humans both use:

- Agents get a small context pack (the brief) instead of re-exploring the code, which cuts their token use.
- Humans get a high-level view across all projects (CEO/CTO) and can drill down into any one.
- Lookout itself stays read-only and never calls a model. It writes only when a CLI command is run explicitly.
- Single user, localhost only, no auth (as today).

Files hold the plan and meaning. Agent logs stay the source of live status: what an agent is doing right now, whether it is stuck, what it costs.

## Decisions

1. Knowledge lives in plain markdown inside each repo. `direction.md` and `memory.md` are in `.lookout/`, versioned with git. `tasks.md` and `log.md` are in `.git/lookout/`, unversioned. Changed 2026-12-28: versioned task lists differed on every branch. An ignored file in `.lookout/` was rejected because git overwrites it when an old branch that tracks it is checked out.
2. Agents and humans write it. Lookout reads it and shows it.
3. Lookout ships as a skill (`SKILL.md`) plus a small CLI. No MCP server in v1.
4. First reader: an agent working inside one project. The CEO view is a rollup of the same files.
5. `direction.md` is owned by the human. Agents change it only with approval.
6. `.lookout/memory.md` is project memory shared by every agent (Claude, Antigravity). `CLAUDE.md` only points to it. Claude's own memory stays where it is and is shown read-only.
7. Lookout never creates `.lookout/` on its own. `lookout init` does, on request.
8. Code `TODO` comments stay a separate count. They never become tasks automatically.
9. The structure map is generated on demand from a scan and never stored. It comes in v1.1.
10. An agent session links to a task only when it runs `lookout task start <id>`. Changed 2026-12-28: matching the `@agent` tag guessed wrong.

## File format

```
.lookout/
  direction.md   goal, current focus, out of scope (human-owned)
  tasks.md       task list
  memory.md      decisions, gotchas, conventions not obvious from code
  log.md         append-only work log, one line per entry
```

`tasks.md`:

```
## Open
- [ ] T12 add brief command  @claude  #cli
## Doing
- [ ] T9 task parser  @rahul
## Done
- [x] T3 scan git state  2026-12-07
```

- The section gives the state. The checkbox is ticked only in Done.
- IDs are `T<n>`, stable, never reused.
- `@owner` is optional; `#labels` are optional; Done entries carry the date done.

`log.md` line: `2026-12-08 14:02 @claude T9 parser handles empty sections`.

## CLI

- `lookout init [project]`: creates the 4 files. `direction.md` gets fill-in prompts; the rest start empty. It shows the one line it would add to `CLAUDE.md` ("Project memory and tasks: see `.lookout/`, run `lookout brief`.") and asks before writing it.
- `lookout brief [project] [--full]`: prints, in order: direction (full), Open and Doing tasks, memory, last 10 log lines, structure map (v1.1), git state. Done tasks and older log lines are left out. Hard cap of about 2k tokens; `--full` removes the cap.
- `lookout task add "<title>" [@owner] [#label]`: appends to Open with the next ID. Takes a file lock so two agents never get the same ID.
- `lookout task start <id> [@owner]`: moves the task to Doing and sets the owner.
- `lookout task done <id>`: moves the task to Done, ticks it, stamps the date, appends a log line.

Hand edits to the files stay valid. The parser must accept them.

## Skill (`SKILL.md`)

Rules for agents:

1. At session start, read `lookout brief` (the hook below does this automatically for Claude Code).
2. Before working on a task, claim it: `lookout task start <id> @<agent>`.
3. When finished: `lookout task done <id>`.
4. Add to `memory.md` only facts not obvious from the code: decisions, gotchas, conventions.
5. Never edit `direction.md` without the human's approval.
6. New work found along the way goes in as `lookout task add`, not done silently.

## Hooks (zero tokens)

Hooks are shell commands run by the harness, so they cost no model tokens.

- `SessionStart`: runs `lookout brief` and injects its output into the session, so the agent does not need to remember to.
- `Stop`: blocks once when the session changed files outside `.lookout/` but claimed no task, so the agent claims or adds one. The claim is read from the Claude Code transcript; for other agents any task in Doing still silences it.
- One Go core, one output format per agent (`-for claude|codex|agy|text`; agy detected from its camelCase stdin). The project dir comes from stdin `cwd` when present (agy runs hooks from the hooks.json folder).
- Adapters in `integrations/`: Codex and Antigravity use `hooks.json`. OpenCode and pi have no shell hooks, so a small TS plugin calls `lookout hook … -for text`. `AGENTS.md` pointer covers agents without hooks.
- Later: live sessions for Codex, OpenCode and pi need new `sessionSource`s in `internal/live/`.

`lookout init` can print the hook config snippet. It never edits `settings.json` without asking.

## Dashboard

Three screens since 2026-12-28; the tabs, the board and the terminal dock are gone:

- Needs you: only agents whose terminal screen shows a question.
- Projects: one row per project with agent status, task counts and git state. Folders outside the project list that have agents or terminals get a row too.
- One page per project: terminals, agents, tasks (Paused when no live session claimed a Doing task), direction, repository, memory, log, structure map. The open session is part of the URL.

## Token budget

- Lookout parsing, rollups and the dashboard: 0 tokens.
- Brief at session start: about 2k input tokens (cached on later turns).
- Agent writes (claim, done, memory, log): about 50 to 300 output tokens per task.
- Expected saving: the brief replaces much of the 10 to 50k tokens agents spend re-exploring code, and memory and direction prevent repeated mistakes and scope drift.
- Risk: agents that skip the rules leave stale files. Paused and the hooks limit this.

## Build order

1. Done: `git init` on lookout; binary already in `.gitignore`. Files are staged, not committed yet.
2. Done (`knowledge.go`): `.lookout/` format and parser (`tasks.md` sections, IDs, owners, labels, dates; log lines), with tests including hand-edited files.
3. Done (`cli.go`): CLI: `init`, `brief`, `task add|start|done` with the file lock.
4. Done (`skill/lookout/SKILL.md`; install by symlinking into `~/.claude/skills/`).
5. Done (`lookout hook start|stop`): Claude Code hooks: `SessionStart` brief injection, `Stop` log line.
6. Done (`readLook`, `lookDetail`): Dashboard: CEO row and drill-down.
7. Done: Dogfood: run `lookout init` on lookout itself and move this plan into `.lookout/direction.md` and `tasks.md`.

v1.1: generated structure map (languages, top-level dirs, entry points, main symbols per file) in the brief and the drill-down.

## Agent log sources (done 2026-12-08)

- Antigravity is read from its JSONL transcripts only: they carry named fields and token counts, need no DB locks, and don't depend on protobuf field numbers. The optional `-agy-sqlite` mode was removed on 2026-12-24.
- Known gap: transcripts lag Antigravity's own database by about 30 s, and a few conversations have none.
- Sessions show model and token use (uncached input, cache reads and writes, output) from Claude Code and Antigravity logs.

## Out of scope for v1

MCP server, team sync, auth, automatic task import from `TODO` comments, automatic `.lookout/` creation, exact session-ID linking.
