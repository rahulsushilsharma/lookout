# Lookout v2: Multi-Repo Agent HQ, Governance & Open-Core Plan

> **Date:** 2026-12-13  
> **Scope:** Market & GitHub ecosystem research, architectural critique, open-protocol strategy, and the 3-stage v2 roadmap.  
> **v1 baseline:** See [`PLAN.md`](../PLAN.md).

---

## 1. Executive Summary

**Core problem:** Managing 20+ repositories with multiple AI coding agents (Claude Code, Antigravity, Codex, Gemini CLI, Cursor) acting like autonomous employees—without losing cross-repo coherence, human oversight, or compliance—while keeping Lookout **100% self-contained in one Go binary** with zero hard dependencies on external platforms.

**Lookout's unique position:**
> **The local-first HQ for multi-repo engineering with AI employees.**

Every existing 2026 tool lives in a single silo (heavy org-chart server, Linear-coupled dispatcher, DB-backed agent memory, commit-provenance tool, or token-only monitor). Nobody owns the **zero-token, plain-markdown, cross-repo portfolio layer** that reconciles **ground truth** (git state + agent transcripts on disk) against **what agents claim**, with deterministic guardrails, a human `Review` gate, and clean extension seams.

**Core design principle:** **Learn from the ecosystem, rely on none of it.** Lookout works completely standalone out of the box, and exposes 4 tiny seams so users *can* connect tools like T3 Code, Paperclip, Linear, Beads, Zed/ACP, `git-ai`, or `entireio/cli` if they want.

---

## 2. Real 2026 Multi-Repo Pain Points

Developers running parallel AI agents across multiple repositories hit five recurring failure modes:

1. **The "Integration Illusion" (the space *between* repos):** Five repos get green PRs, yet the product breaks because no agent owned the shared contract between them (e.g., an API payload changed in `api`, leaving `web` and `mobile` types stale).
2. **The "Done" Fallacy & Review Hell:** Agents mark tasks finished when they stop typing or pass a local unit test; humans drown in parallel diffs trying to reconstruct *why* an agent made an architectural choice.
3. **The Middle-Manager Tax:** Repeating repo context, build commands, and cross-repo conventions across sessions burns more time than writing code; monolithic prompt files dilute context.
4. **Parallel Collisions, Duplicate Helpers & Orphaned Work:** Concurrent agents overwrite each other's files, re-implement identical utilities across services, or leave dirty/unpushed branches behind.
5. **Advisory Rules Aren't Guardrails:** `CLAUDE.md` and `AGENTS.md` are suggestions—agents still read `.env`, edit human-owned files, or push to `main` unless blocked deterministically.

---

## 3. Competitive & GitHub Ecosystem Research (2025–2026)

> Repo facts below were checked on 2026-12-13 from repo pages and search summaries, not by running the tools. Re-check before depending on any of them.

### 3.1 "Agents as Employees" & Ticket Orchestrators
- **[`paperclipai/paperclip`](https://github.com/paperclipai/paperclip)** *(MIT, Node/React)* — Full company-style control plane: org chart, roles (CEO/CTO/QA), budgets with hard stops, heartbeat scheduling, and board approvals across Claude Code, Codex, Gemini, and Cursor.
  - *Takeaway:* Heavyweight server/DB app. Do **not** rebuild Paperclip's org charts or billing engine; focus on lightweight local Markdown and ground-truth visibility.
- **[`openai/symphony`](https://github.com/openai/symphony)** — OpenAI's orchestrator specification that polls Linear issues, provisions isolated workspaces, governs runs via a repo-committed `WORKFLOW.md` policy file, restarts stalled agents, and queues PRs for human review.
  - *Takeaway:* Borrow the **repo-committed policy file** (`.lookout/policy.md` / `WORKFLOW.md`) and the **mandatory Human Review gate**.
- **[`BloopAI/vibe-kanban`](https://github.com/BloopAI/vibe-kanban)** *(Rust + web UI)* — Visual Kanban (`Open → In Progress → In Review → Done`) spawning parallel Claude, Codex, and Gemini agents in isolated git worktrees.
  - *Takeaway:* Clean pattern for an explicit **`In Review` column** and 1-click worktree-per-task dispatch.

### 3.2 Multi-Agent Harnesses & Worktree Runners
- **[`pingdotgg/t3code`](https://github.com/pingdotgg/t3code)** *(MIT, desktop/web/mobile)* — Local host daemon (`apps/server`) + UI (`apps/web`, macOS/Linux/Windows/iOS/Android) wrapping authenticated CLIs (`claude`, `codex`, `agy`, Cursor, OpenCode, ACP) with Bring-Your-Own-Sub, per-thread git worktrees, live inline diffs, on-the-fly permission toggles, and phone approvals.
  - *Sharp edges:* Thread/single-repo-centric (no cross-repo epic graph, no portfolio health radar, no shared `.lookout/` brain, no drift checks, no offline audit ledger); host must stay awake.
  - *Takeaway:* T3 Code is the strongest reason **not** to build a heavy chat/steering UI inside Lookout. Because T3 Code runs unmodified `claude` and `agy` CLIs underneath, Lookout's `AGENTS.md`, hooks, and transcript monitoring work automatically even when threads are launched from T3 Code.
- **Conductor** ([`conductor.build`](https://www.conductor.build)) — Polished macOS-only workspace orchestrator with local git worktrees and paid cloud sandboxes.
- **[`smtg-ai/claude-squad`](https://github.com/smtg-ai/claude-squad)** *(Go TUI)* — Lightweight `cs` binary running parallel Claude, Codex, Gemini, and Aider sessions in `tmux` + git worktrees.
- **[`stravu/crystal`](https://github.com/stravu/crystal)** *(succeeded by Nimbalyst)* — Desktop runner for comparing parallel Claude/Codex branches in isolated worktrees.
  - *Takeaway:* **`git worktree`** is the universal 2026 primitive for parallel agent isolation.

### 3.3 Persistent Agent Memory & Dependency Graphs
- **[`gastownhall/beads`](https://github.com/gastownhall/beads)** *(formerly `steveyegge/beads`, part of Gas Town)* — `bd` CLI giving agents a dependency-aware task & memory graph backed by Dolt/SQLite/JSONL, featuring `bd ready` (returns only unblocked tasks).
  - *Takeaway:* Borrow **`bd ready` → `lookout next`** (atomic unblocked-task claim) while keeping Lookout's simpler, zero-DB plain-markdown `.lookout/tasks.md`.

### 3.4 Git Provenance, Attribution & Compliance
- **[`entireio/cli`](https://github.com/entireio/cli)** — Hooks into Git to capture agent transcripts, prompts, and tool calls as **"Checkpoints"** on shadow branches linked to commits.
- **[`git-ai-project/git-ai`](https://github.com/git-ai-project/git-ai)** — Git extension recording line-by-line AI attribution (agent, model, prompt) in **Git Notes** for AI-aware `git blame`.
- **Commit Trailers & Regulation:** `Co-Authored-By` is common but unverified; an IETF draft proposes `Acted-By`, `Executed-By`, and `Drafted-With` trailers. Under the **EU AI Act**, Article 12 emphasizes automatic event logging and Article 14 emphasizes human oversight (coding agents are unlikely to be classified as high-risk, and enforcement dates remain debated between Aug 2026 and Dec 2027, but deterministic guardrails + human review gates + verifiable logs are strong engineering hygiene regardless).
  - *Takeaway:* Real compliance attaches provenance to **Git** (commit trailers, Git Notes, shadow checkpoints), not custom markdown hash chains.

### 3.5 Local Transcript & Token Monitors
- **[`junhoyeo/tokscale`](https://github.com/junhoyeo/tokscale)** — Cross-agent local token/cost tracker across Claude Code (`~/.claude/projects/`), Codex (`~/.codex/sessions/`), Gemini CLI (`~/.gemini/`), OpenCode, and Cursor.
- **[`androidZzT/cc-statistics`](https://github.com/androidZzT/cc-statistics)** — Cross-platform local usage monitor & session search across Claude, Gemini CLI, Codex, and Cursor.
- **[`nateherkai/token-dashboard`](https://github.com/nateherkai/token-dashboard)** — Zero-dependency local dashboard reading Claude JSONL logs for per-prompt cost, **file heatmaps**, subagent attribution, and **retry-loop waste detection**.
  - *Takeaway:* Add Codex and Gemini CLI log parsers to Lookout's live engine, plus file-heatmap and retry-loop waste signals.

---

## 4. Open Standards & Interoperability Reality Check

| Standard | Layer | Support & Reality | How Lookout Uses It |
| :--- | :--- | :--- | :--- |
| **`AGENTS.md`** + `SKILL.md` | Repo instructions & capabilities | Supported by Claude Code (via `@AGENTS.md` in `CLAUDE.md`), OpenAI Codex, Cursor, and GitHub Copilot. Antigravity reads `.agents/rules/*.md`, `~/.gemini/GEMINI.md` and `.agents/hooks.json` ([rules](https://www.antigravity.google/docs/rules-workflows), [hooks](https://antigravity.google/docs/hooks.md)); native `AGENTS.md` loading is **not confirmed** by official docs. | `lookout init --agents` manages one `AGENTS.md` block, a `CLAUDE.md` pointer, and a `.agents/rules/lookout.md` copy for Antigravity. |
| **MCP** (Model Context Protocol) | Agent → Tool/Data | Universal standard for giving any agent structured tools and resources. | Optional `lookout mcp` stdio subcommand inside the same Go binary so agents can read briefs/contracts and claim/complete tasks cleanly. |
| **ACP** ([Agent Client Protocol](https://agentclientprotocol.com)) | Client/UI ↔ Coding Agent | Apache 2.0 JSON-RPC over `stdio`/WebSocket standard by Zed & JetBrains (with Gemini CLI, Claude Code, Codex adapters). | Future pluggable runner seam so Lookout can launch & steer any ACP-compliant agent natively without vendor lock-in. |
| **A2A** (Agent-to-Agent) | Agent ↔ Agent | Linux Foundation / Agentic AI Foundation task handoff protocol. | Optional external integration; locally, Lookout coordinates via shared `.lookout/` files + `flock`. |
| **Git Trailers & Notes** | Commit provenance | Native Git (`prepare-commit-msg`, `git notes`, `git log`). | Append `Agent:` / `Task:` trailers and export `lookout evidence <task>` bundles. |

---

## 5. Critical Review of Earlier Draft Plans (A / B / C)

Earlier exploration split ideas into **Plan A (Observer & Contract)**, **Plan B (Company Dispatcher)**, and **Plan C (Compliance Control Plane)**. Four critical adjustments make the combined architecture dramatically cleaner:

1. **Antigravity coverage needs a fallback:** Antigravity's documented rule paths are `.agents/rules/*.md` and `~/.gemini/GEMINI.md`; native `AGENTS.md` loading is unconfirmed. `lookout init --agents` therefore writes the same managed block to `AGENTS.md` (Claude via `@AGENTS.md`, Codex, Cursor, Copilot) **and** `.agents/rules/lookout.md` (Antigravity). Drop the second file once Antigravity documents `AGENTS.md` support.
2. **Drop hash-chaining `log.md` (compliance theater):** An agent with local shell access can rewrite `log.md` and recompute a SHA-256 chain, while a single human typo edit breaks `lookout verify`—violating Lookout's core rule that `.lookout/*.md` stays hand-editable. **Git already is a hash chain.** Attach provenance to Git commits/trailers and export `lookout evidence <task>` instead. Note that trailers are also written by the agent, so evidence is **attributable, not tamper-proof**. Upgrades when that matters: signed commits, and server-side CI checks that reject commits without valid `Agent:`/`Task:` trailers.
3. **Never block `PreToolUse` hooks on a web-UI approval popup:** Hanging an agent's tool call for N minutes waiting for a localhost browser click breaks whenever the UI tab isn't open. Split this cleanly:
   - **`PreToolUse` hook = instant, offline, deterministic guardrails only** (deny edits to `direction.md`, `.env`/secrets, force-pushes, or direct pushes to `main`). The guard catches mistakes; it is **not a security boundary**. An agent can reach the same files or remotes through its shell tool (`cat .env`, `git push origin main`), and command deny-lists are easy to get around. Agents without hooks (Cursor) get no guard at all. Real protection stays outside Lookout: branch protection on the git server and keeping secrets out of the repo.
   - **Human oversight = mandatory `Review` gate in `tasks.md`:** Agents can move tasks `Open → Doing → Review`, never `Done`. Only the human approves `Review → Done` (or merges the worktree). Because `tasks.md` stays hand-editable, the gate is enforced in three layers, none of which is absolute:
     1. The CLI refuses `task done` from an agent identity (`--as`, or a hook-provided agent environment); `lookout task approve T<n>` is the human path and logs `approved by <human>`.
     2. `lookout hook guard` denies direct agent edits to `.lookout/tasks.md` through the edit tools (same limits as above).
     3. `lookout check` flags any task in `Done` without a matching `approved` log line, so a bypass is visible on the board.
4. **A + C alone makes Lookout a *policeman*, not an *employee manager*:** Without a lightweight pull-based loop (`lookout next`, worktrees, and 1-click terminal/worktree dispatch), humans are still manually copy-pasting tasks across repos.

---

## 6. Scope Changes vs v1

v2 reverses some v1 decisions in [`PLAN.md`](../PLAN.md) and `.lookout/direction.md`. Each needs explicit human approval before work starts, and `direction.md` is updated by the human, not by an agent.

| v1 decision | v2 change | Where |
| :--- | :--- | :--- |
| No MCP server (`PLAN.md` decision 3, Out of scope) | Optional `lookout mcp` stdio subcommand | Stage 3 |
| Lookout only observes | Lookout provisions worktrees and dispatches agents through a runner | Stage 3 |
| Single-project `.lookout/` | HQ `.lookout/` at `-root` with cross-repo epics and contracts | Stage 1b |
| Tasks: Open / Doing / Done | Adds `Review`; only a human moves `Review → Done` | Stage 2 |
| Lookout never calls a model | **Unchanged.** Dispatch launches agent CLIs; Lookout itself never calls a model API. | All |

---

## 7. Recommended Architecture: "Open Core + 4 Seams"

Keep Lookout **100% standalone (1 Go binary, plain Markdown + Git, zero DB, zero external services)**, and expose **4 clean extension seams** so users can connect external tools optionally:

| Seam | Built-in Default (Zero External Deps) | Optional User-Connected Tools |
| :--- | :--- | :--- |
| **1. Agent Interface** | `AGENTS.md` + CLI hooks (`start`, `stop`, `guard`) + `lookout mcp` (stdio) | Claude Code, Antigravity, Codex, Gemini CLI, Cursor, Zed, JetBrains |
| **2. Execution / Runner** | Local `git worktree` + shell / `termd` tabs | Any runner via command template or **ACP** (T3 Code, `claude-squad`, Paperclip) |
| **3. Task / Issue Sync** | Plain `.lookout/tasks.md` + HQ `epics.md` | Optional CLI/JSON adapter for GitHub Issues, Linear, Jira, or Beads |
| **4. Telemetry & Audit** | Local transcript parsers + Git trailers + SSE `/events` | `git-ai`, `entireio/cli`, CI trailer checks, or OpenTelemetry exporters |

---

## 8. Recommended 3-Stage v2 Roadmap

### Stage 1a: Universal Agent Seam & Drift Check
- **`lookout init --agents`:** Writes the managed block (between `<!-- lookout:start -->` / `<!-- lookout:end -->`) to `AGENTS.md` and `.agents/rules/lookout.md`, and adds `@AGENTS.md` to `CLAUDE.md` if missing. Idempotent: reruns replace only the block.
- **`lookout hooks install`:** Installs hooks at **user level** with a fixed command (`lookout hook start|stop`), because project-level hooks need trust in each repo (Codex only loads a project's `.codex/` hooks once it is trusted; Gemini CLI re-asks for trust whenever a hook command changes). Event mapping:
  - Claude Code: `SessionStart` / `Stop`.
  - Codex: `SessionStart` / `Stop`. Codex `Stop` fires **every turn**, so `hook stop` must be cheap (no full scan) and must not repeat itself (skip when nothing changed since its last run).
  - Gemini CLI: `SessionStart` / `SessionEnd` (no `Stop` event).
  - Antigravity: `.agents/hooks.json` (event names to be confirmed against its docs).
- **`lookout check` (Ground-Truth Drift Detector):** Reports uncommitted changes with no `Doing` task, `Doing` claims with no recent commits/transcript activity, stale claims (>3d), and unpushed `Done` work.
- **Done when:** `init --agents` and `hooks install` run cleanly on every local repo, and `check` reports zero false alarms across them for one week.

### Stage 1b: HQ, Contracts & Digest
- **HQ `.lookout/` at `-root`** (`~/projects/.lookout/`):
  - `epics.md` linking cross-repo tasks (`api#T3`, `web#T7`) with `depends:` ordering.
  - `contracts.md` listing each contract as an owner repo plus file globs, for example `api: openapi.yaml, proto/**/*.proto` → consumers `web, mobile`.
- **Contract impact check:** `lookout check` reads the git history of each contract's files in the owner repo. Any commit touching them after a consumer repo's last finished task flags that consumer as impacted. The contract diff summary is injected into the consumer's brief.
- **Morning Digest in the UI:** Calm daily summary of overnight changes across all repos, blocked epics, drift warnings, impacted consumers, and tasks waiting in `Review`.
- **Done when:** a real contract change in one repo shows up as an impact warning in its consumers' briefs and in the digest.

### Stage 2: Offline Guardrails, Review Gate & Git Provenance
- **`Review` state in `tasks.md`:** Agents transition `Open → Doing → Review`; only humans approve `Review → Done`, enforced as in §5.3.
  - Code to change: the task parser and writers in `knowledge.go` (hard-coded `Open`/`Doing`/`Done` sections), the brief task list, `render.go`, the CLI (`task review`, `task approve`), the dashboard, and their tests.
  - Compatibility: a `tasks.md` without a `## Review` section still parses; the section is created on first use.
- **Policy Guardrails (`.lookout/policy.md` + `lookout hook guard`):** Instant offline `PreToolUse` check blocking edits to `direction.md` and `tasks.md`, secret paths (`.env`, keys), destructive git resets, and pushes to `main`. A mistake-catcher, not a security boundary (see §5.3).
- **Git-Native Provenance:** `prepare-commit-msg` hook adding `Agent:` and `Task:` trailers; `lookout evidence <task>` exporting a self-contained record (goal, task, commits, diff stats, transcript summary, reviewer). Attributable, not tamper-proof (see §5.2).
- **Broader Telemetry & Agent Scorecard:** Add Codex (`~/.codex/sessions/`) and Gemini CLI (path to verify on a real install; `~/.gemini/tmp/*/chats/` is unconfirmed) transcript parsers; surface spend-by-agent/project, file heatmaps, retry-loop waste flags, and completion/reopen/revert scorecards in the UI.
- **Done when:** an agent cannot reach `Done` through the CLI, and every bypass shows up in `lookout check`.

### Stage 3: Self-Contained Employee Loop & Pluggable Runners
- **`lookout mcp`:** Built-in stdio MCP server subcommand exposing `brief`, `task_add`, `task_start`, `task_review`, and `log`, for agents without a shell. The CLI already serves agents that have one, so this comes last.
- **`lookout next`:** Atomic (`flock`) pull of the next unblocked task (respecting cross-repo `depends:`), returning its brief + upstream contracts.
- **Built-in `git worktree` Isolation & File-Lock Warnings:** Provision per-task worktrees (`lookout worktree`) and warn when two active agents touch the same files across worktrees.
- **Inline Diff Review & Handoff Notes:** Stop hook writes a concise *"where I left off"* handoff note into the task; the dashboard shows worktree diffs with **Approve & Merge** or **Request Changes** buttons.
- **Pluggable Runner / ACP Seam:** 1-click task dispatch using built-in `termd`/shell, a user-configured command template (e.g. T3 Code / `claude-squad`), or **ACP** JSON-RPC.
- **Done when:** one cross-repo epic runs from `lookout next` through worktrees to human approval without copying tasks by hand.

---

## 9. Non-Negotiable Invariants
1. **Single Go binary, zero external runtime dependencies** (optional `termd`/adapters remain strictly opt-in).
2. **Zero-token monitoring:** Reading logs, git state, and `.lookout/` files never calls an LLM.
3. **Plain, hand-editable Markdown under `flock`:** Humans can always read and edit every `.lookout/*.md` file directly without breaking parsers.
4. **Zero external network requests in the default UI** and **localhost-only server security** (`127.0.0.1`, `Host`/`Origin` validation, `X-Lookout: 1` CSRF guard).
