// Hash routes: #needs, #projects and #p/<project>[/<session>]. Links to removed views land on the closest screen.
import { signal } from "@preact/signals";

export type Route = { view: "needs" } | { view: "projects" } | { view: "project"; name: string; session?: string };
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  if (raw === "needs") return { view: "needs" };
  const m = /^(?:p|b)\/([^/]+)(?:\/(.+))?$/.exec(raw); // b/ was the board
  if (!m) return { view: "projects" };
  return { view: "project", name: safeDecode(m[1]!), ...(m[2] ? { session: safeDecode(m[2]) } : {}) };
}

export const href = (r: Route) =>
  r.view === "project" ? "#p/" + encodeURIComponent(r.name) + (r.session ? "/" + encodeURIComponent(r.session) : "") : "#" + r.view;

export const route = signal<Route>(parseHash(typeof location !== "undefined" ? location.hash : ""));
export const go = (r: Route) => { location.hash = href(r).slice(1); };

if (typeof addEventListener !== "undefined") {
  addEventListener("hashchange", () => {
    if (location.hash === "#main") { document.getElementById("main")?.focus(); return; }
    route.value = parseHash(location.hash);
  });
}
