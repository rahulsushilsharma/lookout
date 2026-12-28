# Memory

- `.lookout/` files are the source of truth for plan and tasks; agent logs stay the source of live status.
- `direction.md` is human-owned: agents propose changes, never write them.
- `sh()` trims output; use `exec` directly when leading whitespace matters (git porcelain status column).
- `tasks.md` is edited in place under `flock`; never write via temp file + rename, it drops the lock.
- One source per fact: agent state comes from its terminal screen, else its session log (`agentState` in `web/src/needs.ts`); code state from git; intent from `tasks.md`. A Doing task is Paused unless a live session claimed it with `lookout task start`. `log.md` is history and decides no status.
- Owner names must match live session agent names (`claude`, `agy`) for the dashboard to link agent to task.
- Antigravity is read from JSONL transcripts (`~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl`).
- `lookout term` (internal/term) replaces the standalone `termd` project; it keeps the state folder `~/.local/state/termd` and the unit name `termd`. Restarting it stops every agent in its tabs, so test with a separate `HOME`, `-port` and `-termd`.
- Agent state (`internal/term/screen.go`) comes from footer key hints on the rendered screen. When claude or agy change their UI, capture the new footer as a case in `screen_test.go` first.
- Website: edit `site/public`, then deploy from `site/` with `bunx wrangler deploy` (Cloudflare Worker `lookout-site`, lookout.rahulsharma.app). CI does not deploy it. Screenshots use made-up data, never real projects.
- `tasks.md` and `log.md` live in the shared `.git/lookout/`, not in `.lookout/`: a tracked list differs per branch, and git overwrites an ignored one when an old branch is checked out. They are not pushed or backed up.
