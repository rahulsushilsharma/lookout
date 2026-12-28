// What an agent, a task or a project is doing right now, derived from sessions and terminal screens.
import { agentState } from "./needs";
import type { TermTab } from "./term";
import type { Project, Session } from "./types";

export type Status = "needs" | "working" | "quiet" | "paused" | "ended";
const DAY = 86400000;
const FROM_AGENT = { waiting: "needs", working: "working", idle: "quiet", ended: "ended" } as const;
const FROM_TAB: Partial<Record<NonNullable<TermTab["state"]>, Status>> = { approval: "needs", question: "needs", trust: "needs", working: "working", idle: "quiet" };
const URGENT = ["needs", "working", "quiet"] as const;
const mostUrgent = (all: Status[]) => URGENT.find((s) => all.includes(s));

export const sessionStatus = (s: Session, now: number, tabs: TermTab[] = []): Status => FROM_AGENT[agentState(s, now, tabs)];

// A session belongs only to the task it claimed with `lookout task start`; a guess would show idle tasks as worked on.
export const taskStatus = (id: number, sessions: Session[], now: number, tabs: TermTab[] = []): Status =>
  mostUrgent(sessions.filter((s) => id > 0 && s.task === id).map((s) => sessionStatus(s, now, tabs))) ?? "paused";

export interface ProjectRow { name: string; p?: Project; sessions: Session[]; status?: Status }

// Every project, most urgent first, then last touched. A folder that is no project but has agents or terminals
// (the projects root, a deleted folder) gets a row too, so nothing that runs is hidden.
export function projectRows(ps: Project[], sessions: Session[], now: number, tabs: TermTab[] = []): ProjectRow[] {
  const recent = sessions.filter((s) => now - s.last < DAY).sort((a, b) => b.last - a.last);
  const known = new Map(ps.map((p) => [p.name, p]));
  const names = new Set([...known.keys(), ...recent.map((s) => s.project), ...tabs.map((t) => t.project)]);
  const rows = [...names].map((name): ProjectRow => {
    const mine = recent.filter((s) => s.project === name);
    // Screens count on their own too: a new agent has no session log until its first message.
    const screens = tabs.filter((t) => t.project === name && t.state).map((t) => FROM_TAB[t.state!]!);
    return { name, p: known.get(name), sessions: mine, status: mostUrgent([...screens, ...mine.map((s) => sessionStatus(s, now, tabs))]) };
  });
  const rank = (r: ProjectRow) => { const i = URGENT.findIndex((s) => s === r.status); return i < 0 ? URGENT.length : i; };
  const touched = (r: ProjectRow) => Math.max(r.p?.mtime || 0, r.sessions[0]?.last || 0);
  return rows.sort((a, b) => rank(a) - rank(b) || touched(b) - touched(a));
}
