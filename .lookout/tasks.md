# Tasks

## Open
- [ ] T29 lookout term auto-start on macOS (launchd); Windows later @claude #term
  - Code is on main; still needs a test on a real Mac.

## Doing
- [ ] T34 lookout tui: terminal dashboard (projects, agents, needs you) for every OS; replaces the Wails plan @claude #tui

## Done
- [x] T5 brief cap: trim per section instead of cutting the tail @claude #brief 2026-12-08
- [x] T3 task info in STATUS.md from lookout status @claude #dashboard 2026-12-08
- [x] T2 v1.1 structure map in brief and drill-down @claude #brief 2026-12-08
- [x] T4 install skill symlink and Claude Code hooks globally @claude #setup 2026-12-08
- [x] T1 first git commit of lookout @agy #repo 2026-12-09
- [x] T7 brief workflow line, stop hook nudge, reopen attribution @claude #brief 2026-12-16
- [x] T6 research on the studio page so that we can add some 3d animations and better visualize the project ,tasks , brain , sessions and agents working @claude 2026-12-16
- [x] T8 research 3D models for Scene view @claude 2026-12-16
- [x] T9 fix CI: Windows build step env, Linux runner check @claude 2026-12-16
- [x] T10 fix terminal tab bar layout @claude 2026-12-17
- [x] T11 agent hooks for agy, codex, opencode, pi + AGENTS.md pointer @claude 2026-12-17
- [x] T12 stronger first-run nudge for direction.md @claude 2026-12-17
- [x] T13 UI redesign from contentarchitecture.dev reference @claude 2026-12-17
- [x] T14 Per-view layout rework (projects, tasks, agents) @claude 2026-12-17
- [x] T15 Split frontend into web/, Go serves API + embedded files @claude 2026-12-17
- [x] T16 Split concatenated WriteString calls @claude 2026-12-17
- [x] T17 Add golangci-lint to CI and local workflow @claude 2026-12-17
- [x] T18 Migrate UI to Preact+TSX and build Plane v2 design @claude 2026-12-17
- [x] T19 Close v2 design gaps: Needs detail, Agents table, Board cards, Overview aside, fonts @claude 2026-12-17
- [x] T25 Trial shadcn DropdownMenu for StartMenu on preact/compat @claude #ui 2026-12-18
- [x] T26 Move Spotlight to shadcn Command dialog and mobile nav to Sheet @claude #ui 2026-12-18
- [x] T20 Project header v2: underline tabs, toolbar row (filters, display, Add task), drop duplicate tab-name row @claude #ui 2026-12-22
- [x] T21 Projects view v2: State (agent working/waiting) and Current focus columns, tasks progress bar @claude #ui 2026-12-22
- [x] T22 Terminals empty state: show termd URL and how to start it, not raw -termd flag @claude #ui 2026-12-22
- [x] T24 Agents table: context % bar (needs model context limit from session data) @claude #ui 2026-12-23
- [x] T27 Move termd into Lookout as 'lookout term' (same API, state folder, token) @claude #term 2026-12-24
- [x] T28 Screen detection in lookout term: approval, question, working, idle for claude and agy @claude #term 2026-12-24
- [x] T23 Needs you: show which agent is waiting and why, one click opens its tab (replaces Approve/Deny) @claude #ui 2026-12-24
- [x] T31 Remove optional -agy-sqlite mode and SQLite dependency @agy 2026-12-24
- [x] T32 Phase 0: interview guide for 10 developers who use coding agents @claude #research 2026-12-24
- [x] T33 Fix PR CI: errcheck lint and .js content type on Windows @claude #ci 2026-12-25
- [x] T30 lookout term on Windows: run the tabs, then auto-start @agy #term 2026-12-27
- [x] T35 Agent Tree: subagent data in live sessions + tree board UI that replaces the tab views @claude 2026-12-27
- [x] T37 One source per fact: agent state from terminal or session log, Doing without a live session shows Paused @claude #ui 2026-12-28
- [x] T38 Stop reminder checks whether this session claimed a Doing task @claude #hooks 2026-12-28
- [x] T39 One task list per repo: tasks.md and log.md move to .git/lookout, shared by all branches @claude #knowledge 2026-12-28

## Dropped
- [ ] T36 Agent Board overview: agents → projects → outputs on the zoomed-out board @claude
  - Merged in c1740de, reverted on main in 022c4e3.
