# Lookout architecture

Lookout is one Go binary with two faces: a localhost dashboard (`lookout`) and a CLI (`lookout init|brief|task|hook`). It never calls a model. Knowledge lives as markdown in each repo under `.lookout/`; live status comes from the agents' own log files.

## 1. Components and repos

```mermaid
flowchart LR
  subgraph Human
    H[You / browser]
  end

  subgraph Agents
    CC[Claude Code]
    AG[Antigravity]
  end

  subgraph Global["~ (home)"]
    SK["~/.claude/skills/lookout/SKILL.md<br/>(symlink to skill/lookout)"]
    HK["~/.claude/settings.json<br/>SessionStart hook: lookout hook start"]
    CL["~/.claude/projects/*.jsonl<br/>Claude transcripts"]
    AL["~/.gemini/antigravity-cli/<br/>brain transcripts"]
  end

  subgraph Repos["Projects root (every repo)"]
    R1["repo A/.lookout/<br/>direction.md · memory.md<br/>repo A/.git/lookout/<br/>tasks.md · log.md"]
    R2["repo B/.lookout/"]
    R3["repo C (no .lookout: hint to init)"]
    G[(git state)]
  end

  subgraph Lookout["lookout binary (cmd/lookout)"]
    CLI["internal/cli<br/>init · brief · task add/start/done · hook"]
    KN["internal/knowledge<br/>tasks.md parser + Format (flock)"]
    SC["internal/project + internal/repo<br/>projects, git, structure map"]
    LV["internal/live<br/>session tailer"]
    SV["internal/server + internal/ui<br/>/api/* · /events (SSE) · HTML"]
  end

  CC -- loads --> SK
  HK -- runs on session start --> CLI
  CC -- runs commands --> CLI
  AG -- runs commands --> CLI
  CLI --> KN
  KN <--> R1
  KN <--> R2
  CLI --> SC
  SC --> R1 & R2 & R3 & G
  CC -. writes .-> CL
  AG -. writes .-> AL
  LV -- tails --> CL
  LV -- tails --> AL
  SV --> SC & LV & KN
  H <-- dashboard + SSE --> SV
```

## 2. How agents are instructed

Three layers, cheapest first:

```mermaid
flowchart TB
  A["SessionStart hook (0 model tokens)<br/>lookout hook start  ->  lookout brief"] --> B["Brief injected into context (~2k tokens):<br/>direction · Open/Doing tasks · memory · last 10 log lines · structure map · git"]
  C["SKILL.md rules"] --> D["claim: lookout task start T# @agent<br/>finish: lookout task done T#<br/>new work: lookout task add<br/>facts: append memory.md<br/>never edit direction.md without approval"]
  E["CLAUDE.md one-liner<br/>'see .lookout/, run lookout brief'"] --> B
  B --> F[Agent works with project context, no re-exploring]
  D --> F
```

## 3. Complete flow: one task end to end

```mermaid
sequenceDiagram
  actor U as You
  participant D as Dashboard (server.go)
  participant C as Claude Code
  participant L as lookout CLI
  participant F as repo/.lookout/
  participant T as ~/.claude/projects/*.jsonl

  U->>L: lookout init (once per repo)
  L->>F: create 4 files
  U->>F: write direction.md (human-owned)
  U->>D: add task (or CLI: lookout task add)
  D->>F: tasks.md Open += T7 (flock)

  U->>C: start session in repo
  C->>L: SessionStart hook: lookout hook start
  L->>F: read direction, tasks, memory, log
  L-->>C: brief (stdout -> context)

  C->>L: lookout task start T7 @claude
  L->>F: Open -> Doing, log "T7 started"
  C-->>T: transcript lines (tools, tokens)
  T-->>D: live.go tails, links @claude session to T7
  D-->>U: SSE: agent busy on T7, context %, actions

  C->>F: memory.md += gotcha found
  C->>L: lookout task add "follow-up"
  C->>L: lookout task done T7
  L->>F: Doing -> Done + date, log "T7 done"
  F-->>D: rescan
  D-->>U: counts updated
```

## 4. How state is updated

| Source | Written by | Read by | Freshness |
|---|---|---|---|
| `direction.md` | human only | brief, dashboard | on edit |
| `tasks.md` (`.git/lookout/`, shared by all branches) | CLI / dashboard API, in place under `flock` | brief, dashboard | on command |
| `memory.md` | agents, human | brief, dashboard | on edit |
| `log.md` (`.git/lookout/`) | `task start/done`, `lookout log` | brief, dashboard (history only, decides no status) | on command |
| agent transcripts | Claude Code, Antigravity | `live.go` tailer | polled, pushed over `/events` |
| git / structure map | git, code | `scan.go`, `structure.go` | generated per scan, never stored |
