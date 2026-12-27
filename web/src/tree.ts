// The Agent Tree model: projects, then their Doing tasks, then the agent sessions on them, then subagents.
// Pure: built from what the server already sends, so the board and the list render the same thing.
import { waitingFor } from "./needs";
import type { TermTab } from "./term";
import type { FlatTask, Project, Session, Sub } from "./types";
import { currentFocus, sessState } from "./util";

export type Status = "running" | "needs" | "quiet" | "idle" | "done" | "doing" | "stale" | "open";
export type Kind = "root" | "project" | "task" | "session" | "sub" | "group";

export interface TNode {
  key: string;
  kind: Kind;
  title: string;
  meta: string; // muted second line: model, owner, branch
  text: string; // the task, prompt or description
  act?: string; // latest action, shown live while running
  status: Status;
  why?: string; // reason behind "needs"
  tokens: number;
  start?: number;
  last?: number;
  project?: string;
  agent?: string;
  session?: Session;
  sub?: Sub;
  task?: FlatTask;
  children: TNode[];
}

const ACTIVE: Status[] = ["running", "needs"];
export const isActive = (n: TNode): boolean => ACTIVE.includes(n.status) || n.children.some(isActive);
export const countAll = (n: TNode): number => n.children.reduce((a, c) => a + 1 + countAll(c), 0);
const tok = (t: Session["tokens"] | Sub["tokens"] | undefined) => (t?.in || 0) + (t?.out || 0) + (t?.cacheRead || 0) + (t?.cacheWrite || 0);
const lastAct = (s: Session) => s.actions?.[s.actions.length - 1]?.a || "";
const sum = (ns: TNode[]) => ns.reduce((a, n) => a + n.tokens, 0);
const latest = (ns: TNode[]) => ns.reduce((a, n) => Math.max(a, n.last || 0), 0) || undefined;

// A subagent with no finished flag counts as running while its own log or its parent's is fresh.
function subNode(s: Session, u: Sub, now: number): TNode {
  const status: Status = u.done ? "done" : now - Math.max(u.last, s.last) < 60000 ? "running" : "idle";
  return { key: `u:${s.id}:${u.id}`, kind: "sub", title: u.type || "Subagent", meta: u.model || "", text: u.desc || "", act: u.act, status, tokens: tok(u.tokens), start: u.start, last: u.last, project: s.project, agent: s.agent, session: s, sub: u, children: [] };
}

export function sessionNode(s: Session, now: number, tabs: TermTab[]): TNode {
  const tab = tabs.find((t) => t.agentId === s.id);
  const why = tab ? waitingFor(tab) : "";
  const st = sessState(s, now);
  const status: Status = why ? "needs" : tab?.state === "working" || st === "working" ? "running" : st === "idle" ? "quiet" : "done";
  const subs = (s.subs || []).map((u) => subNode(s, u, now)).sort((a, b) => (a.start || 0) - (b.start || 0));
  return { key: "s:" + s.id, kind: "session", title: "@" + s.agent, meta: s.model || "", text: s.prompt, act: lastAct(s), status, why: why || (status === "quiet" ? "went quiet" : ""), tokens: tok(s.tokens), last: s.last, project: s.project, agent: s.agent, session: s, children: subs };
}

// A session belongs to the task it claimed with `lookout task start`.
// shortcut: else to a task ID it names in its prompt or recent actions, else to its owner's only Doing task; upgrade if agents ever log the task in every session.
export function linkTask(s: Session, doing: FlatTask[]): FlatTask | undefined {
  const claimed = doing.find((t) => t.id === s.task);
  if (claimed) return claimed;
  const text = [s.prompt, ...(s.actions || []).map((a) => a.a)].join(" ");
  const named = doing.find((t) => new RegExp(`\\bT${t.id}\\b`).test(text));
  if (named) return named;
  const mine = doing.filter((t) => t.owner === s.agent);
  return mine.length === 1 ? mine[0] : undefined;
}

function roll(n: TNode, own: Status): Status {
  if (n.children.some((c) => c.status === "needs" || c.status === "quiet")) return n.children.some((c) => c.status === "needs") ? "needs" : own === "stale" ? "stale" : "quiet";
  if (n.children.some((c) => c.status === "running")) return "running";
  return own;
}

export function projectNode(p: Project, sessions: Session[], now: number, tabs: TermTab[] = []): TNode {
  const stale = new Set(p.look?.stale || []);
  const doing: FlatTask[] = (p.look?.doing || []).map((t) => ({ ...t, project: p.name, status: "doing", stale: stale.has(t.id) }));
  const open: FlatTask[] = (p.look?.open || []).map((t) => ({ ...t, project: p.name, status: "open", stale: false }));
  const mine = sessions.filter((s) => s.project === p.name && now - s.last < 86400000).sort((a, b) => b.last - a.last);
  const byTask = new Map<number, TNode[]>();
  const loose: TNode[] = [];
  const sessNodes = mine.map((s) => sessionNode(s, now, tabs));
  for (const n of sessNodes) {
    const t = linkTask(n.session!, doing);
    if (t) byTask.set(t.id, [...(byTask.get(t.id) || []), n]);
    else if (n.status !== "done") loose.push(n); // ended sessions with no task add noise; they stay in the project panel
  }
  const taskNodes = doing.map((t): TNode => {
    const kids = byTask.get(t.id) || [];
    const n: TNode = { key: `t:${p.name}:${t.id}`, kind: "task", title: `T${t.id}`, meta: t.owner ? "@" + t.owner : "No owner", text: t.title, status: "doing", tokens: sum(kids), last: latest(kids), project: p.name, task: t, children: kids };
    n.status = roll(n, t.stale ? "stale" : "doing");
    return n;
  });
  const kids: TNode[] = [...taskNodes.sort((a, b) => Number(isActive(b)) - Number(isActive(a))), ...loose];
  if (open.length) {
    kids.push({ key: `o:${p.name}`, kind: "group", title: `${open.length} open task${open.length === 1 ? "" : "s"}`, meta: "Not started", text: open.slice(0, 2).map((t) => `T${t.id} ${t.title}`).join(" · "), status: "open", tokens: 0, project: p.name, children: open.map((t) => ({ key: `t:${p.name}:${t.id}`, kind: "task", title: `T${t.id}`, meta: t.owner ? "@" + t.owner : "No owner", text: t.title, status: "open", tokens: 0, project: p.name, task: t, children: [] })) });
  }
  const n: TNode = { key: "p:" + p.name, kind: "project", title: p.name, meta: [p.branch, p.bucket].filter(Boolean).join(" · "), text: currentFocus(p.look?.dirText) || p.desc || "", status: "idle", tokens: sum(sessNodes), last: Math.max(p.mtime || 0, latest(kids) || 0) || undefined, project: p.name, children: kids };
  n.status = roll(n, "idle");
  return n;
}

// Zoomed out: projects with something going on get their own branch; the rest fold into one card.
export function buildTree(ps: Project[], sessions: Session[], now: number, tabs: TermTab[] = [], zoom = ""): TNode {
  if (zoom) {
    const p = ps.find((x) => x.name === zoom);
    if (p) return projectNode(p, sessions, now, tabs);
  }
  const nodes = ps.filter((p) => p.bucket !== "Archive").map((p) => projectNode(p, sessions, now, tabs));
  const busy = nodes.filter((n) => isActive(n) || n.children.some((c) => c.kind === "task" || c.kind === "session")).sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || (b.last || 0) - (a.last || 0));
  const quiet = nodes.filter((n) => !busy.includes(n));
  const kids = [...busy];
  if (quiet.length) kids.push({ key: "q", kind: "group", title: `${quiet.length} quiet project${quiet.length === 1 ? "" : "s"}`, meta: "No Doing tasks or agents", text: quiet.slice(0, 3).map((n) => n.title).join(", "), status: "idle", tokens: 0, children: quiet });
  const root: TNode = { key: "root", kind: "root", title: "All projects", meta: `${nodes.length} projects`, text: "", status: "idle", tokens: sum(nodes), last: latest(nodes), children: kids };
  root.status = roll(root, "idle");
  return root;
}

export interface Totals { projects: number; agents: number; running: number; tokens: number }
export function totals(root: TNode): Totals {
  const t: Totals = { projects: 0, agents: 0, running: 0, tokens: root.tokens };
  const walk = (n: TNode) => {
    if (n.kind === "project") t.projects++;
    if (n.kind === "session" || n.kind === "sub") {
      t.agents++;
      if (n.status === "running") t.running++;
    }
    n.children.forEach(walk);
  };
  walk(root);
  if (root.kind === "project") t.projects = 1;
  return t;
}

// Branches with a running or waiting agent start open; the rest start folded.
export const defaultOpen = (n: TNode) => n.kind === "root" || (n.kind !== "group" && isActive(n)) || (n.kind === "project" && n.children.length <= 4 && n.children.some((c) => c.kind !== "group"));
