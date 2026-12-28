// "Needs you": agents whose terminal screen shows a question for the human. Nothing here is a guess.
import type { TermTab } from "./term";
import type { Session } from "./types";
import { sessState, type SessState } from "./util";

export interface Need {
  key: string;
  project: string;
  title: string;
  detail: string;
  at: number; // ms timestamp, for sorting and "ago"
  tabId: string;
}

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

// Longest wait first.
export function buildNeeds(tabs: TermTab[], sessions: Map<string, Session>, now = Date.now()): Need[] {
  return tabs.filter(waitingFor).map((t): Need => {
    const s = t.agentId ? sessions.get(t.agentId) : undefined;
    return { key: t.id, project: t.project, title: `${t.kind === "shell" ? "An agent" : "@" + t.kind} ${waitingFor(t)}`, detail: s?.prompt || "", at: t.since || now, tabId: t.id };
  }).sort((a, b) => a.at - b.at);
}
