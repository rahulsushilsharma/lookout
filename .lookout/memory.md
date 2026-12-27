# Memory

- `.lookout/` files are the source of truth for plan and tasks; agent logs stay the source of live status.
- `direction.md` is human-owned: agents propose changes, never write them.
- `sh()` trims output; use `exec` directly when leading whitespace matters (git porcelain status column).
- `tasks.md` is edited in place under `flock`; never write via temp file + rename, it drops the lock.
- Stale = Doing task with no log line naming its ID in 3 days; `task start` logs so a fresh claim isn't stale.
- Owner names must match live session agent names (`claude`, `agy`) for the dashboard to link agent to task.
- Antigravity is read from JSONL transcripts (`~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl`).
- `lookout term` (internal/term) replaces the standalone `termd` project; it keeps the state folder `~/.local/state/termd` and the unit name `termd`. Restarting it stops every agent in its tabs, so test with a separate `HOME`, `-port` and `-termd`.
- Agent state (`internal/term/screen.go`) comes from footer key hints on the rendered screen. When claude or agy change their UI, capture the new footer as a case in `screen_test.go` first.
- Website: edit `site/public`, then deploy from `site/` with `bunx wrangler deploy` (Cloudflare Worker `lookout-site`, lookout.rahulsharma.app). CI does not deploy it. Screenshots use made-up data, never real projects.
