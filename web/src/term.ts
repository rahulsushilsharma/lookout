// Optional terminal tabs backed by termd (a separate local daemon). Tabs live in the daemon, so closing the panel,
// switching tabs or reloading never restarts a session. Ported from the old term.js.
import { signal } from "@preact/signals";
import { toast } from "./api";
import { route, go } from "./router";

declare const Terminal: any;
declare const FitAddon: any;

export interface TermTab {
  id: string; project: string; kind: string; agentId?: string;
  state?: "approval" | "question" | "trust" | "working" | "idle"; // read from the screen; missing when unknown
  since?: number;
}
interface Live { tab: TermTab; term: any; fit: any; el: HTMLDivElement; ws: WebSocket | null; retries: number }

export const termConfigured = signal(false); // a termd token is set
export const termUp = signal(false); // termd answered and xterm loaded
export const termBusy = signal(false); // connecting to termd
export const termURL = signal("");
export const termTabs = signal<TermTab[]>([]);
export const termCur = signal<string | null>(null);
export const termDocked = signal(typeof localStorage !== "undefined" && localStorage.getItem("lookout-term-dock") === "1");
export const dockHidden = signal(false);
const clampH = (h: number) => Math.max(200, Math.min(Math.round(innerHeight * 0.72), h));
export const dockHeight = signal(typeof localStorage !== "undefined" ? clampH(Number(localStorage.getItem("lookout-term-h")) || 320) : 320);

// One host element holds every xterm; the Terminals view or the dock adopts it.
export const termHost = typeof document !== "undefined" ? Object.assign(document.createElement("div"), { className: "h-full min-h-0" }) : (null as unknown as HTMLDivElement);

const T = new Map<string, Live>();
let TD = { url: "", tok: "" };
let baseURL = "";
let themeName: "light" | "dark" = "light";

export const xtermLoaded = () => typeof Terminal !== "undefined" && typeof FitAddon !== "undefined";
const loadXterm = () => {
  if (xtermLoaded()) return Promise.resolve();
  const css = document.createElement("link");
  Object.assign(css, { rel: "stylesheet", href: "https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css", integrity: "sha384-8Xk9wy/gzEDUKrXtrmCFa2bBuK3BpjpDuL/p0SeKQX19Khl/M+lHOgD/CyYf7efP", crossOrigin: "anonymous" });
  document.head.appendChild(css);
  const script = (src: string, integrity: string) => new Promise((ok, fail) => {
    document.head.appendChild(Object.assign(document.createElement("script"), { src, integrity, crossOrigin: "anonymous", onload: ok, onerror: fail }));
  });
  return script("https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js", "sha384-M169f14mRZOXm3hD/v2Ti0ThIT/RnAQagXA9nlE15yHAtrW19gdePJh/HaTzUOe/")
    .then(() => script("https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js", "sha384-iF+jqbuti4XlB64clWgFWYEscb+UnSRv3VgVikGYZu+otNFnSHr7y7NcKfBnGizn"));
};

const tapi = (m: string, p: string, b?: unknown) => fetch(baseURL + p, { method: m, headers: { "X-Token": TD.tok, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined })
  .then((r) => {
    if (!r.ok) { const e: any = new Error("termd " + r.status); e.httpStatus = r.status; throw e; }
    return r.status === 204 ? null : r.json();
  });

const xtermTheme = (mode: string) => mode === "dark"
  ? { background: "#17181A", foreground: "#E5E5E3", cursor: "#93B4FF", selectionBackground: "#334155" }
  : { background: "#1D1F20", foreground: "#E5E5E3", cursor: "#93B4FF", selectionBackground: "#3C4A66" };

const sync = () => { termTabs.value = [...T.values()].map((s) => s.tab); };

export function refit() {
  const s = termCur.value ? T.get(termCur.value) : undefined;
  if (s && termHost.isConnected) requestAnimationFrame(() => s.fit.fit());
}

function removeLocal(id: string) {
  const s = T.get(id);
  if (!s) return;
  T.delete(id); s.ws?.close(); s.term.dispose(); s.el.remove();
  if (termCur.value === id) {
    const next = [...T.keys()].pop();
    next ? focusTab(next) : (termCur.value = null);
  }
  sync();
}

function connect(s: Live) {
  const ws = new WebSocket(baseURL.replace(/^http/, "ws") + "/tabs/" + encodeURIComponent(s.tab.id) + "/ws?t=" + encodeURIComponent(TD.tok));
  ws.binaryType = "arraybuffer";
  ws.onopen = () => { s.retries = 0; s.term.reset(); ws.send("\x01" + JSON.stringify([s.term.cols, s.term.rows])); };
  ws.onmessage = (e) => s.term.write(new Uint8Array(e.data));
  ws.onclose = () => {
    if (T.get(s.tab.id) !== s) return;
    const delay = Math.min(10000, 2000 * Math.pow(1.5, s.retries || 0));
    setTimeout(() => {
      if (T.get(s.tab.id) !== s) return;
      loadXterm().then(() => tapi("GET", "/tabs")).then((list: TermTab[]) => {
        if (T.get(s.tab.id) !== s) return;
        if (list.some((t) => t.id === s.tab.id)) connect(s);
        else removeLocal(s.tab.id);
      }).catch(() => {
        if (T.get(s.tab.id) !== s) return;
        if ((s.retries || 0) < 5) { s.retries = (s.retries || 0) + 1; connect(s); }
      });
    }, delay);
  };
  s.ws = ws;
}

function add(tab: TermTab) {
  const el = document.createElement("div");
  el.className = "h-full"; el.hidden = true; termHost.appendChild(el);
  const term = new Terminal({ fontFamily: "ui-monospace, SF Mono, Menlo, monospace", fontSize: 13, cursorBlink: true, scrollback: 5000, theme: xtermTheme(themeName) });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit); term.open(el);
  const s: Live = { tab, term, fit, el, ws: null, retries: 0 };
  term.onData((d: string) => s.ws?.readyState === 1 && s.ws.send(d));
  term.onResize(({ cols, rows }: { cols: number; rows: number }) => s.ws?.readyState === 1 && s.ws.send("\x01" + JSON.stringify([cols, rows])));
  T.set(tab.id, s);
  connect(s);
  if (!termCur.value) termCur.value = tab.id;
  sync();
  return s;
}

export function focusTab(id: string) {
  termCur.value = id;
  for (const [k, s] of T) s.el.hidden = k !== id;
  const s = T.get(id);
  if (s) requestAnimationFrame(() => { if (termHost.isConnected) s.fit.fit(); s.term.focus(); });
}

export function showTab(id: string) {
  if (termDocked.value && route.value.view !== "terms") dockHidden.value = false;
  else if (route.value.view !== "terms") go({ view: "terms" });
  focusTab(id);
}

export async function closeTab(id: string) {
  if (!T.has(id)) return;
  removeLocal(id);
  tapi("DELETE", "/tabs/" + encodeURIComponent(id)).catch(() => {});
}

export async function launch(project: string, kind: string) {
  if (!project) return;
  if (!xtermLoaded()) { toast("Terminal library unavailable", "err"); return; }
  try {
    const tab = await tapi("POST", "/tabs", { project, kind });
    add(tab);
    showTab(tab.id);
  } catch (err: any) {
    if (!err?.httpStatus) termUp.value = false;
    toast(err?.message || "Could not reach termd", "err");
  }
}

export function setDocked(on: boolean) {
  termDocked.value = on;
  dockHidden.value = false;
  localStorage.setItem("lookout-term-dock", on ? "1" : "0");
}

export function toggleDock() {
  if (!T.size) return;
  if (route.value.view === "terms") { setDocked(true); go({ view: "board", name: "" }); }
  else if (termDocked.value && !dockHidden.value) dockHidden.value = true;
  else setDocked(true);
}

export function setDockHeight(h: number, save = false) {
  dockHeight.value = clampH(h);
  if (save) localStorage.setItem("lookout-term-h", String(dockHeight.value));
  refit();
}

export function setTermTheme(mode: "light" | "dark") {
  themeName = mode;
  for (const s of T.values()) s.term.options.theme = xtermTheme(mode);
}

export async function initTerm() {
  try { ({ termd: TD } = await (await fetch("/api/config")).json()); } catch { return; }
  if (!TD?.tok) return; // no termd: the Terminals view stays hidden and no CDN request is made
  termConfigured.value = true;
  termURL.value = baseURL = TD.url.replace(/\/+$/, "");
  addEventListener("resize", () => { dockHeight.value = clampH(dockHeight.value); refit(); });
  await connectTermd();
  setInterval(refreshStates, 3000);
}

async function refreshStates() {
  if (!T.size) return;
  let list: TermTab[] = [];
  try { list = await tapi("GET", "/tabs"); } catch { /* service is down: every state below becomes unknown */ }
  let changed = false;
  for (const s of T.values()) {
    const t = list.find((x) => x.id === s.tab.id);
    if (s.tab.state === t?.state && s.tab.since === t?.since && (!t || s.tab.agentId === t.agentId)) continue;
    s.tab = { ...s.tab, ...t, state: t?.state, since: t?.since };
    changed = true;
  }
  if (changed) sync();
}

// Also the "Try again" button, so tabs already on screen are kept.
export async function connectTermd() {
  termBusy.value = true;
  try {
    await loadXterm();
    const list: TermTab[] = await tapi("GET", "/tabs");
    if (!xtermLoaded()) return;
    termUp.value = true;
    list.filter((t) => !T.has(t.id)).forEach(add);
    if (termCur.value) focusTab(termCur.value);
  } catch { termUp.value = false; } finally { termBusy.value = false; }
}
