// "Needs you" queue: things waiting on a human decision, built only from data the server already sends.
import type { TermTab } from "./term";
import type { Project, Session } from "./types";
import { hasAhead, sessState, type SessState } from "./util";

export type NeedKind = "waiting" | "agent" | "git" | "unclaimed";
export interface Need {
  key: string;
  kind: NeedKind;
  project: string;
  title: string;
  detail: string;
  at: number; // ms timestamp, for sorting and "ago"
  taskId?: number;
  session?: Session;
  tabId?: string;
}

const RANK: Record<NeedKind, number> = { waiting: 0, agent: 1, git: 2, unclaimed: 3 };
const WAITING: Partial<Record<NonNullable<TermTab["state"]>, string>> = { approval: "needs your approval", question: "asked you a question", trust: "asks if you trust this folder" };
export const waitingFor = (t: TermTab) => (t.state && WAITING[t.state]) || "";

// The one answer to "what is this agent doing?". Its terminal screen decides when we can read it; log age decides only without one.
export function agentState(s: Session, now: number, tabs: TermTab[] = []): SessState | "waiting" {
  const tab = tabs.find((t) => t.agentId === s.id);
  if (tab && waitingFor(tab)) return "waiting";
  if (tab?.state === "working") return "working";
  const st = sessState(s, now);
  return tab?.state === "idle" && st === "working" ? "idle" : st;
}

export function buildNeeds(ps: Project[], sess: Iterable<Session>, now = Date.now(), tabs: TermTab[] = []): Need[] {
  const out: Need[] = [];
  const known = new Set(tabs.filter((t) => t.state).map((t) => t.agentId)); // their screen is read, so silence says nothing more
  for (const t of tabs) {
    const why = waitingFor(t);
    if (why) out.push({ key: "w:" + t.id, kind: "waiting", project: t.project, title: `${t.kind === "shell" ? "An agent" : "@" + t.kind} ${why}`, detail: "Answer in its terminal tab", at: t.since || now, tabId: t.id });
  }
  // An agent that went quiet after working is often waiting on a prompt or an approval.
  for (const s of sess) {
    if (known.has(s.id) || sessState(s, now) !== "idle") continue;
    const last = s.actions?.[s.actions.length - 1]?.a || "";
    out.push({ key: "a:" + s.id, kind: "agent", project: s.project, title: `@${s.agent} went quiet`, detail: last || s.prompt || "No recent action", at: s.last, session: s });
  }
  for (const p of ps) {
    // One git item per project: unpushed and uncommitted together, so git noise can't flood the queue.
    const git = [p.dirty > 0 && `${p.dirty} uncommitted change${p.dirty === 1 ? "" : "s"}`, hasAhead(p) && (p.ahead === "?" ? "no upstream" : `${p.ahead} commit${p.ahead === "1" ? "" : "s"} not pushed`)].filter(Boolean);
    if (git.length) out.push({ key: "g:" + p.name, kind: "git", project: p.name, title: git.join(" · "), detail: p.branch || "", at: p.mtime });
    // Unowned open tasks only count in projects that are in active use, or the queue floods.
    if (p.bucket === "Active") {
      for (const t of p.look?.open || []) {
        if (!t.owner && t.id) out.push({ key: `o:${p.name}:${t.id}`, kind: "unclaimed", project: p.name, title: `T${t.id} ${t.title}`, detail: "Open, no owner", at: p.mtime, taskId: t.id });
      }
    }
  }
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.at - a.at);
}

export const NEED_LABEL: Record<NeedKind, string> = { waiting: "Waiting for you", agent: "Agent quiet", git: "Git", unclaimed: "Unclaimed" };
