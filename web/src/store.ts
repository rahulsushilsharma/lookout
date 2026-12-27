// App state as signals. SSE, fetches and user actions write here; components read.
import { computed, signal } from "@preact/signals";
import type { FlatTask, Payload, Project, Session } from "./types";
import { sessState } from "./util";

export const isLive = typeof document !== "undefined" && document.body.classList.contains("live");

export const root = signal("");
export const projects = signal<Project[]>([]);
export const loose = signal<string[]>([]);
export const sessions = signal<Map<string, Session>>(new Map());
export const sessionsLoaded = signal(false);
export const connected = signal(false);
// Ticks every 5s so "3m ago" labels and working/idle states age without new events.
export const now = signal(Date.now());

export function setProjects(p: Payload | null | undefined) {
  if (!p) return;
  if (p.root) root.value = p.root;
  if (Array.isArray(p.projects)) projects.value = p.projects;
  if (Array.isArray(p.loose)) loose.value = p.loose;
}

export function mergeSessions(list: Session[]) {
  const m = new Map(sessions.value);
  for (const s of list) m.set(s.id, s);
  sessions.value = m;
  sessionsLoaded.value = true;
}

export const recentSessions = computed(() => {
  const t = now.value;
  return [...sessions.value.values()]
    .filter((s) => t - s.last < 86400000)
    .sort((a, b) => Number(sessState(b, t) === "working") - Number(sessState(a, t) === "working") || b.last - a.last);
});

export const workingByProject = computed(() => {
  const m = new Map<string, Session[]>();
  for (const s of recentSessions.value) {
    if (sessState(s, now.value) !== "working") continue;
    if (!m.has(s.project)) m.set(s.project, []);
    m.get(s.project)!.push(s);
  }
  return m;
});

// Projects whose agent went quiet but has not ended, and none is working.
export const waitingByProject = computed(() => {
  const m = new Map<string, Session[]>();
  for (const s of recentSessions.value) {
    if (sessState(s, now.value) === "idle" && !workingByProject.value.has(s.project)) m.set(s.project, [...(m.get(s.project) || []), s]);
  }
  return m;
});

export function flatTasks(ps: Project[]): FlatTask[] {
  const out: FlatTask[] = [];
  for (const p of ps) {
    if (!p.look) continue;
    const stale = new Set(p.look.stale || []);
    for (const [status, arr] of [["doing", p.look.doing], ["open", p.look.open], ["done", p.look.done]] as const) {
      for (const t of arr || []) out.push({ ...t, project: p.name, status, stale: status === "doing" && stale.has(t.id) });
    }
  }
  return out;
}
export const allTasks = computed(() => flatTasks(projects.value));

export const knownOwners = computed(() => {
  const set = new Set(["claude", "agy"]);
  for (const t of allTasks.value) if (t.owner && t.status !== "done") set.add(t.owner);
  return [...set].sort();
});

// UI preferences.
export const navCollapsed = signal(typeof localStorage !== "undefined" && localStorage.getItem("lookout-st-col") === "1");
export const navOpenMobile = signal(false);
export const cmdkOpen = signal(false);
export const editingDoc = signal<string | null>(null);
// The board card whose details the side panel shows; "" when none.
export const selected = signal("");
