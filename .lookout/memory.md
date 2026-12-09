# Memory

- `.lookout/` files are the source of truth for plan and tasks; agent logs stay the source of live status.
- `direction.md` is human-owned: agents propose changes, never write them.
- `sh()` trims output; use `exec` directly when leading whitespace matters (git porcelain status column).
- `tasks.md` is edited in place under `flock`; never write via temp file + rename, it drops the lock.
- Stale = Doing task with no log line naming its ID in 3 days; `task start` logs so a fresh claim isn't stale.
- Owner names must match live session agent names (`claude`, `agy`) for the dashboard to link agent to task.
- Antigravity is read from JSONL transcripts by default; `-agy-sqlite` adds its SQLite DBs (lag and missing transcripts).
