// The Agent Board model for the zoomed-out board: agents, the projects they work on, and what came out of it.
// Pure: built from what the server already sends, like tree.ts.
import { buildNeeds, type Need } from "./needs";
import type { TermTab } from "./term";
import type { Project, Session } from "./types";
import { parseAction, sessState } from "./util";

export type OutKind = "commits" | "done" | "changes";
export const OUT_KINDS: OutKind[] = ["commits", "done", "changes"];
export const OUT_NAME: Record<OutKind, string> = { commits: "Commits", done: "Tasks done", changes: "Uncommitted" };

export interface Update { key: string; t: number; agent: string; project: string; text: string; out?: OutKind }
export interface OAgent { id: string; name: string; sessions: number; updates: number; working: boolean }
export interface OProject { name: string; meta: string; latest?: Update; strip: Update[]; agents: string[]; updates: number; working: boolean; need?: Need; outs: OutKind[]; last: number }
export interface OItem { project: string; count: number; text: string }
export interface OOutput { kind: OutKind; count: number; latest: string; items: OItem[] }
export interface Overview { agents: OAgent[]; projects: OProject[]; more: string[]; outputs: OOutput[]; updates: Update[] }

const DAY = 86400000;
export const MAX_PROJECTS = 6;
const STRIP = 12;
// Needs that make a project card red: something an agent waits on, not housekeeping like git or unclaimed tasks.
const RED: Need["kind"][] = ["waiting", "agent", "stale"];

export const agentName = (id: string) => ({ claude: "Claude Code", agy: "Antigravity", codex: "Codex", opencode: "OpenCode", pi: "pi" })[id] || id;

// What a step turned into. Claude logs a Bash step by its description, so commits and task closes are matched by words.
// shortcut: keyword match on the step text, misses a commit described without "commit"; upgrade if the server ever sends the raw command.
export function classify(action: string | undefined): OutKind | undefined {
  const p = parseAction(action);
  if (p.kind === "edit") return "changes";
  if (p.kind !== "run") return undefined;
  if (/\blookout\s+task\s+done\b|\bmark\s+T?\d+\s+(as\s+)?done\b/i.test(p.body)) return "done";
  if (/\bcommit\b/i.test(p.body)) return "commits";
  return undefined;
}

export const localDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function updatesOf(sessions: Session[], now: number): Update[] {
  const out: Update[] = [];
  for (const s of sessions) {
    if (now - s.last > DAY) continue;
    (s.actions || []).forEach((a, i) => {
      const t = a.t || s.last;
      if (now - t <= DAY) out.push({ key: `${s.id}:${t}:${i}`, t, agent: s.agent, project: s.project, text: a.a, out: classify(a.a) });
    });
  }
  return out.sort((a, b) => a.t - b.t);
}

function outputs(ps: Project[], today: string): OOutput[] {
  const make = (kind: OutKind, items: OItem[], latest: string): OOutput => ({ kind, count: items.reduce((a, x) => a + x.count, 0), latest, items: items.filter((x) => x.count > 0) });
  const commits = ps.map((p) => ({ project: p.name, count: p.today || 0, text: p.lastDate === today ? p.last : "" }));
  const done = ps.map((p) => {
    const ts = (p.look?.done || []).filter((t) => t.date === today);
    return { project: p.name, count: ts.length, text: ts[0] ? `T${ts[0].id} ${ts[0].title}` : "" };
  });
  const changes = ps.map((p) => ({ project: p.name, count: p.dirty || 0, text: p.dirty ? `${p.dirty} file${p.dirty === 1 ? "" : "s"}` : "" }));
  const first = (xs: OItem[]) => xs.find((x) => x.count && x.text);
  const latestOf = (xs: OItem[], label: (x: OItem) => string) => { const x = first(xs); return x ? label(x) : ""; };
  const dirtyProjects = changes.filter((x) => x.count).length;
  return [
    make("commits", commits, latestOf(commits, (x) => x.text)),
    make("done", done, latestOf(done, (x) => x.text)),
    make("changes", changes, dirtyProjects ? `in ${dirtyProjects} project${dirtyProjects === 1 ? "" : "s"}` : ""),
  ];
}

export function buildOverview(ps: Project[], sessions: Session[], now: number, tabs: TermTab[] = []): Overview {
  const live = ps.filter((p) => p.bucket !== "Archive");
  const recent = sessions.filter((s) => now - s.last <= DAY);
  const updates = updatesOf(recent, now);
  const needs = buildNeeds(live, recent, now, tabs).filter((n) => RED.includes(n.kind));
  const working = (s: Session) => sessState(s, now) === "working" || tabs.some((t) => t.agentId === s.id && t.state === "working");

  const ids = [...new Set(recent.map((s) => s.agent))];
  const agents: OAgent[] = ids.map((id) => {
    const mine = recent.filter((s) => s.agent === id);
    return { id, name: agentName(id), sessions: mine.length, updates: updates.filter((u) => u.agent === id).length, working: mine.some(working) };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const today = localDay(now);
  const outs = outputs(live, today);
  const rows: OProject[] = [];
  for (const p of live) {
    const mine = recent.filter((s) => s.project === p.name);
    const need = needs.find((n) => n.project === p.name);
    if (!mine.length && !need && !(p.look?.doing || []).length) continue;
    const ups = updates.filter((u) => u.project === p.name);
    rows.push({
      name: p.name,
      meta: [p.branch, p.bucket].filter(Boolean).join(" · "),
      latest: ups[ups.length - 1],
      strip: ups.slice(-STRIP),
      agents: [...new Set(mine.sort((a, b) => b.last - a.last).map((s) => s.agent))],
      updates: ups.length,
      working: mine.some(working),
      need,
      outs: outs.filter((o) => o.items.some((x) => x.project === p.name)).map((o) => o.kind),
      last: Math.max(p.mtime || 0, ...mine.map((s) => s.last)),
    });
  }
  // Pick waiting on you first, then working, then the most recent; show them waiting first, then by name,
  // so a new step does not reshuffle the row.
  rows.sort((a, b) => Number(!!b.need) - Number(!!a.need) || Number(b.working) - Number(a.working) || b.last - a.last);
  const shown = rows.length > MAX_PROJECTS ? rows.slice(0, MAX_PROJECTS - 1) : rows;
  const more = rows.slice(shown.length).map((r) => r.name);
  shown.sort((a, b) => Number(!!b.need) - Number(!!a.need) || a.name.localeCompare(b.name));
  return { agents, projects: shown, more, outputs: outs, updates };
}

// The red line on a card: who asks what.
export function needText(n: Need): { who: string; text: string } {
  if (n.kind === "agent") {
    const p = parseAction(n.detail);
    return p.kind === "reply" ? { who: n.title.replace(/ went quiet$/, " asks"), text: p.body } : { who: n.title, text: p.tag ? `${p.tag} ${p.body}` : p.body };
  }
  if (n.kind === "stale") return { who: "Stale task", text: n.title };
  return { who: n.title, text: n.detail };
}
