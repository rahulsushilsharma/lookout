# lookout

> One page for every project you have and every coding agent working on them.

Website: [lookout.rahulsharma.app](https://lookout.rahulsharma.app)

One Go binary that shows every project folder under a root directory: stack, git state (uncommitted, unpushed, no remote), recent commits, TODO count. It also shows what your coding agents are doing right now, read from the logs they already write to disk:

- Claude Code: `~/.claude/projects/**/*.jsonl` (subagents included)
- Antigravity CLI: `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl`

Each session shows its model and token use (uncached input, cache reads, output), summed from those logs.

The dashboard has three screens:

- **Needs you** lists agents that are waiting for your answer. Lookout reads this from the screens of its own terminals (`lookout term`), so it cannot see questions asked in other terminals.
- **Projects** has one row per project: what its agents are doing, its tasks and its git state.
- **A project page** (`#p/<project>`) holds that project's terminals, agent sessions, tasks, direction, memory and work log. A Doing task shows Paused unless a live session claimed it with `lookout task start`.

Dashboard monitoring reads these files only and never calls a model, so it costs zero tokens. Optional `.lookout/` CLI commands (`init`, `brief`, `task`, `hook`) manage plain-markdown project files: `direction.md` and `memory.md` in `.lookout/`, versioned with your code, and `tasks.md` and `log.md` in `.git/lookout/`, one list shared by every branch and worktree. Git never commits or pushes that folder, so back it up yourself if you need it elsewhere. Repos set up before v0.1.4 keep all four in `.lookout/` until you run `lookout init` again, which moves the two files. (`init` asks before adding a pointer line to `CLAUDE.md`).

## Install

Download a prebuilt binary from [GitHub Releases](https://github.com/rahulsushilsharma/lookout/releases), or install with Go (1.22+):

```sh
go install github.com/rahulsushilsharma/lookout/cmd/lookout@latest
```

Or build from source: `CGO_ENABLED=0 go build ./cmd/lookout` (no cgo).

Lint Go code with [golangci-lint](https://golangci-lint.run) v2 (`golangci-lint run`, config in `.golangci.yml`); CI runs it on every push and pull request, and the release workflow runs it before tagging a build.

The frontend lives in `web/` and is embedded into the binary; the Go server only serves it plus the JSON API (`/api/*`) and the SSE stream (`/events`). The UI is Preact + TypeScript in `web/src/`, bundled by Bun into `web/dist/main.js`; `web/dist/ui.css` is generated from `web/tw.css` with Tailwind CSS. Both are committed, so `go build` needs no JavaScript tooling. After changing anything in `web/src/` or `web/tw.css`, run `bun install` once, then `bun run build` (or `bun run dev` and `bun run css:watch` while you work), and commit `web/dist/`. `bun run typecheck` and `bun test` check the frontend.

## Use

```sh
lookout -root ~/projects            # live dashboard on http://127.0.0.1:4321
lookout -root ~/projects status     # write STATUS.md (0600)
lookout init [project]              # create .lookout/ and the shared task list (never overwrites)
lookout log [@agent] "<text>"       # add a line to the work log
lookout brief [project] [--full]    # print the project brief (~2k tokens)
lookout task add "<title>" [@owner] [#label] | start <id> [@owner] | done <id>
lookout hook start|stop [-for claude|codex|agy|text]  # agent hooks; silent without .lookout/
lookout -root ~/projects term       # optional: keep terminal tabs alive (term install = start at login)
```

| Flag | Default | |
|---|---|---|
| `-root` | `$LOOKOUT_ROOT` (falls back to `$DASH_ROOT`), else current dir | folder whose subfolders are projects (only scan trusted folders; `serve`/`status` run `git` inside them) |
| `-port` | `4321` | port for `serve` |
| `-out` | `.` | where `status` writes its files |
| `-termd` | `http://127.0.0.1:4322` | where `lookout term` listens and the dashboard looks for it (token is only sent to loopback HTTP or HTTPS URLs) |

If you add `lookout hook start|stop` globally, set `-root ~/projects` or `$LOOKOUT_ROOT` so untrusted repos outside that folder are ignored.

### Agents

`hook start` gives the agent the brief at session start. `hook stop` sends one reminder when the repo has uncommitted work but no task in Doing. Agents without hooks still read the pointer line `lookout init` offers for `CLAUDE.md` and `AGENTS.md`.

| Agent | Install |
|---|---|
| Claude Code | `lookout init` prints the `.claude/settings.json` snippet |
| Codex | merge `integrations/codex-hooks.json` into `~/.codex/hooks.json`, then trust it in `/hooks` |
| Antigravity | merge `integrations/agy-hooks.json` into `~/.gemini/config/hooks.json` |
| OpenCode | copy `integrations/opencode/lookout.ts` to `~/.config/opencode/plugins/` |
| pi | copy `integrations/pi/lookout.ts` to `~/.pi/agent/extensions/` |

Change `~/projects` in the hook files to your projects folder. The OpenCode and pi files are untested.

Projects are grouped by the newest of last file edit and last commit: Active (7 days), Recent (30), Dormant (365), Archive.

## Privacy

Agent logs hold your prompts and code. The server binds `127.0.0.1` only, validates `Host` and `Origin` headers to localhost, and has no auth: do not put it behind a proxy or expose the port. The `status` output (`STATUS.md`) is written with `0600` permissions.

The default UI makes zero external network requests (all icons are inline SVGs). Only when the optional terminal service has been set up does the live page load `@xterm/xterm` and `@xterm/addon-fit` from `cdn.jsdelivr.net` with Subresource Integrity (`integrity`) hashes.

## Terminal tabs (optional)

`lookout -root ~/projects term` is a second, separate process that owns the terminals, so restarting the dashboard never stops an agent. Start it once, then restart the dashboard: each project gets terminal / claude / agy buttons that open tabs on that project's page. Until then, xterm assets are not loaded and the launch buttons stay hidden.

- It reads the bottom of each tab's screen to tell when `claude` or `agy` needs an approval, asked you a question, or asks to trust a folder. Those tabs make up the "Needs you" list, and one click opens the terminal so you answer there. Lookout never answers for you, and only the state leaves the service, never screen text. A changed agent UI can break detection; the tab then shows no state.
- Give it the same `-root`, `-port` and `-termd` as the dashboard; it only accepts requests from that dashboard port.
- `lookout -root ~/projects term install` starts it at login through systemd (Linux), launchd (macOS; errors go to `~/Library/Logs/lookout-term.log`), or `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (Windows, where it starts hidden via `term start` and logs to `%USERPROFILE%\.local\state\termd\term.log`). If your projects are in Desktop, Documents or Downloads, macOS may ask you to let `lookout` read that folder. On Windows, it requires Windows 10 1809+ (ConPTY).
- Stopping it stops the agents in its tabs. On the next start it reopens the tabs and asks `claude` and `agy` to resume their conversations.
- It can open a shell, so it listens on localhost only and needs the token in `~/.local/state/termd/token`. Tab list and scrollback are saved in the same folder, readable only by you.

## What it does not do

It never reads, stores or reuses agent credentials or OAuth tokens, never modifies or wraps either agent, and never calls Anthropic or Google services. The dashboard only watches; `lookout term`, if you run it, starts the unmodified `claude` and `agy` binaries in a terminal when you click their button.

## License

MIT. Default builds link the Go standard library plus `github.com/hinshun/vt10x` (MIT), `github.com/coder/websocket` (ISC), `github.com/creack/pty` (MIT, Linux/macOS) and `golang.org/x/sys` (BSD-3-Clause, Windows) for `lookout term`. Frontend assets loaded from jsDelivr when the terminal service is set up (`@xterm/xterm`, `@xterm/addon-fit`) are MIT-licensed. The bundled UI includes Preact, @preact/signals, Radix UI (dialog and dropdown menu), cmdk, clsx and tailwind-merge, and the stylesheet includes Tailwind CSS (all MIT).

Not affiliated with or endorsed by Anthropic or Google. Claude and Claude Code are trademarks of Anthropic, PBC; Antigravity is a trademark of Google LLC. They are named only to say which log files this tool reads.
