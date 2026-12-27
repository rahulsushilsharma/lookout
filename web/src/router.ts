// Hash routes: the board (#b, #b/<project>) and terminals (#terms).
// Links to the old tabs land on the board: #needs opens the Needs you queue, #p/<name>/... zooms to that project.
import { signal } from "@preact/signals";
import { selected } from "./store";

export type Route = { view: "board"; name: string } | { view: "terms" };
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

// sel: the card to select after a redirect from an old link.
export function parseHash(hash: string): Route & { sel?: string } {
  const raw = hash.replace(/^#\/?/, "");
  if (raw === "terms") return { view: "terms" };
  if (raw === "b" || raw.startsWith("b/")) return { view: "board", name: safeDecode(raw.slice(2)) };
  if (raw.startsWith("p/")) {
    const name = safeDecode(raw.slice(2).split("/")[0] || "");
    return { view: "board", name, sel: "p:" + name };
  }
  if (raw === "needs") return { view: "board", name: "", sel: "root" };
  return { view: "board", name: "" };
}

export const href = (r: Route) => (r.view === "terms" ? "#terms" : "#b" + (r.name ? "/" + encodeURIComponent(r.name) : ""));

function resolve(hash: string): Route {
  const { sel, ...r } = parseHash(hash);
  if (sel) {
    selected.value = sel;
    history.replaceState(null, "", href(r));
  }
  return r;
}

export const route = signal<Route>(typeof location !== "undefined" ? resolve(location.hash) : { view: "board", name: "" });
export const go = (r: Route) => { location.hash = href(r).slice(1); };
export const openProject = (name: string) => { go({ view: "board", name }); selected.value = "p:" + name; };

if (typeof addEventListener !== "undefined") {
  addEventListener("hashchange", () => {
    if (location.hash === "#main") { document.getElementById("main")?.focus(); return; }
    route.value = resolve(location.hash);
  });
}
