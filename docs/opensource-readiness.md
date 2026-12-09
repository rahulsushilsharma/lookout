# Open-Source Readiness & Virality Review

Assessed 2026-12-09.

## Short answer

**Yes — the core engineering is already good enough to open source.** In fact, it is cleaner than most viral developer tools: ~3,900 lines of zero-CGO Go, tests that pass in `0.06s`, a sharp Apple-inspired vanilla UI (`assets/style.css`), zero-token log tailing, thoughtful local security (`server.go`), and a ToS audit (`docs/terms-review.md`).

What is holding it back is **not code quality**. It is **packaging, positioning, and 2–3 missing "wow" features** that separate a personal utility from a viral open-source project.

---

## 1. What is stopping it from being a *good* open-source project (table stakes)

1. **Zero visual proof in `README.md`**
   - Lookout is a visual dashboard, yet there is not a single screenshot or 10-second GIF in the README. On GitHub, Hacker News, or X, a UI tool without an immediate hero screenshot gets scrolled past in 2 seconds.
2. **Installation excludes 80%+ of your audience**
   - Right now `README.md` only offers `go install` or `go build`. Most Claude Code / AI-coding users write TypeScript or Python and do not have Go installed.
   - Add prebuilt binaries (GitHub Releases via GoReleaser), a Homebrew formula (`brew install ...`), and/or a one-line curl installer.
3. **Personal-dotfile leftovers that confuse outsiders**
   - **`termd` mystery**: `README.md` and `server.go` reference an optional `termd` daemon (`~/.local/state/termd/token`) that is not linked, documented, or open-sourced. External users see a dead "Terminals" tab in the UI pointing to a tool they cannot find — which reads as "extracted from someone's personal setup." Either hide the Terminals tab unless `termd` is configured, ship/link `termd`, or drop it for v1.
   - **`DASH_ROOT` env var** (`main.go`): leftover from an older name; should be `LOOKOUT_ROOT` (optionally falling back to `DASH_ROOT`).
   - **No git history, CI, or release hygiene yet**: `git log` has zero commits, no GitHub Actions running `go test`, and no `CONTRIBUTING.md` or issue templates.
4. **Heavy binary & ToS baggage for an off-by-default flag**
   - `go.mod` pulls in `modernc.org/sqlite`, which bloats the binary to **14 MB** and adds an `MPL-2.0` transitive dependency — solely for `-agy-sqlite`, which is off by default and explicitly flagged as the main ToS risk in `docs/terms-review.md`. Cutting it (or gating it behind a Go build tag) shrinks the binary dramatically and cleans up both licensing and ToS posture.
5. **External CDN dependency in a "single local binary"**
   - `server.go` and `render.go` load Phosphor Icons and xterm from `cdn.jsdelivr.net`. Even with SRI hashes, privacy-conscious devs running a localhost-only tool prefer **100% offline, zero external requests** (and icons are tiny to embed or replace with inline SVGs).
6. **Manual setup friction for hooks & skills**
   - Installing `skill/lookout/SKILL.md` requires manual symlinking, and hooks require copying JSON into `settings.json` (`cli.go`). A single `lookout doctor` / `lookout setup` command removes the friction.

---

## 2. What is stopping it from *going viral* (product & narrative)

1. **Split identity — two products fighting for the headline**
   - Right now Lookout is both:
     1. **A zero-config live mission control** for all your repos and running coding agents (`lookout -root ~/projects` → instant gratification).
     2. **An opinionated `.lookout/` markdown project brain** (`direction.md`, `tasks.md`, `memory.md`, `log.md`, CLI, skill, hooks — high adoption friction).
   - Viral tools hook you in **10 seconds with zero buy-in**. Lead with **(1)** — "Run one binary, instantly see every repo and every coding agent burning tokens on your machine." Present **(2)** as an optional Layer 2 ("Want agents to stop re-exploring your repo? Run `lookout init`").
2. **Too few agents supported to justify "every coding agent"**
   - Supporting only Claude Code + Antigravity CLI leaves out huge chunks of the market: **Codex CLI, Cursor, Gemini CLI, OpenCode, Aider**.
   - The viral hook is **"I have 4 different agents running across 6 repos and I can't tell what's doing what."** Adding 2–3 more local log/transcript adapters (e.g., Codex CLI `~/.codex/sessions`, OpenCode, Gemini CLI) makes the tagline true for almost every AI-heavy developer — and is an ideal entry point for open-source contributors ("add your favorite agent in one file").
3. **Missing the two highest-dopamine signals in agent monitoring**
   - **Estimated `$` cost per session / per day / per project**: `live.go` already parses `model` and exact `in / cacheRead / cacheWrite / out` tokens. Turning that into `~$2.40 today ($14.80 this week)` with a simple static price table is an instant viral screenshot.
   - **"Needs input / waiting for approval" status + optional desktop notification**: Right now `assets/live.js` only distinguishes `working` (<60s), `idle` (<30m), and `ended`. When someone runs 3 agents in parallel, the #1 pain point is **"which agent is stuck waiting for me to hit Approve?"** Detecting waiting/blocked states (or long silence mid-turn) makes Lookout a tool people leave pinned open all day.
4. **Read-only is a great constraint, but users want 1-click "jump to context"**
   - Keeping Lookout zero-token and non-invasive is a major differentiator (never wraps your CLI, never touches OAuth tokens, never proxies API calls).
   - On each project/session card, small safe conveniences like **"Copy `cd` path"**, **"Open in editor"** (or VS Code/Cursor URI), or **"Mark task done"** turn it from a passive status page into a daily driver.
5. **No clear "Show HN" angle or comparison**
   - People will immediately ask: *"How is this different from `ccusage` / Claude's built-in status / Beads / Vibe Kanban / Conductor?"*
   - Frame the winning differentiators boldly in `README.md`:
     - **Zero tokens, zero wrappers, zero credentials** (reads logs already on disk; safe under provider ToS).
     - **Single static binary, zero database, localhost-only**.
     - **Works across both repos AND agents** (portfolio view + live agent activity + optional plain-markdown memory).

---

## 3. Highest-leverage launch plan

### Before `git push` (1–2 days)
1. Make the first commit, add GitHub Actions CI + GoReleaser (macOS/Linux/Windows binaries + Homebrew tap).
2. Add a crisp **dark/light screenshot + 15-second demo GIF** at the top of `README.md` (populate realistic sample projects and active sessions so the screenshot looks alive).
3. Hide the `Terminals` tab completely when `termd` is not configured, rename `DASH_ROOT` → `LOOKOUT_ROOT`, and inline/embed icons (remove CDN dependency for the core view).
4. Gate `-agy-sqlite` behind a build tag (or drop it) so the default binary is ~5–6 MB instead of 14 MB and has zero ToS gray area.

### To make it spread (3–5 days)
5. Add **estimated `$` cost** (session + today + 7-day rollup) from the tokens already tracked.
6. Add **2 more popular agent log parsers** (e.g., Codex CLI + OpenCode or Gemini CLI) and design a clean `AgentSource` interface so community PRs for new agents are trivial.
7. Reframe `README.md` around the 5-second pitch: *"A single localhost binary to watch all your repos, coding agents, and token spend — zero wrappers, zero tokens, zero credentials."* Keep `.lookout/` as the clean opt-in "Project Brain" section right below.
