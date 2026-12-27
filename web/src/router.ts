// Hash routes. Old links (#studio, #p/name/workspace) keep working.
import { signal } from "@preact/signals";

export type Tab = "overview" | "tasks" | "brain" | "sessions";
export type Route =
  | { view: "needs" | "projects" | "tasks" | "agents" | "terms" | "scene" }
  | { view: "project"; name: string; tab: Tab }
  | { view: "board"; name: string };

const TABS = new Set<Tab>(["overview", "tasks", "brain", "sessions"]);
const VIEWS = new Set(["needs", "projects", "tasks", "agents", "terms", "scene"]);
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  if (raw === "" || raw === "b" || raw.startsWith("b/")) return { view: "board", name: safeDecode(raw.slice(2)) };
  if (raw.startsWith("p/")) {
    const [rawName = "", rawTab = ""] = raw.slice(2).split("/");
    const t = safeDecode(rawTab);
    const tab: Tab = t === "workspace" ? "overview" : TABS.has(t as Tab) ? (t as Tab) : "overview";
    return { view: "project", name: safeDecode(rawName), tab };
  }
  const v = safeDecode(raw);
  return { view: (VIEWS.has(v) ? v : "needs") as "needs" };
}

export const href = (r: Route) =>
  r.view === "board" ? "#b" + (r.name ? "/" + encodeURIComponent(r.name) : "") : r.view === "project" ? "#p/" + encodeURIComponent(r.name) + (r.tab !== "overview" ? "/" + r.tab : "") : r.view === "needs" ? "#needs" : "#" + r.view;

export const route = signal<Route>(typeof location !== "undefined" ? parseHash(location.hash) : { view: "board", name: "" });
export const go = (r: Route) => { location.hash = href(r).slice(1); };
export const openProject = (name: string, tab: Tab = "overview") => go({ view: "project", name, tab });

if (typeof addEventListener !== "undefined") {
  addEventListener("hashchange", () => {
    if (location.hash === "#main") { document.getElementById("main")?.focus(); return; }
    route.value = parseHash(location.hash);
  });
}
