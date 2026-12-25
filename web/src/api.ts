// Calls to the Lookout server, plus toasts. Mutations return the fresh payload, which lands in the store.
import { signal } from "@preact/signals";
import { root, setProjects } from "./store";

export interface Toast { id: number; msg: string; kind: "ok" | "err" }
export const toasts = signal<Toast[]>([]);
let toastId = 0;
export function toast(msg: string, kind: "ok" | "err" = "ok") {
  const t = { id: ++toastId, msg, kind };
  toasts.value = [...toasts.value, t];
  setTimeout(() => { toasts.value = toasts.value.filter((x) => x.id !== t.id); }, 2500);
}

export async function api(path: string, body?: unknown) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Lookout": "1" },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
  if (data.payload) setProjects(data.payload);
  else if (Array.isArray(data.projects)) setProjects(data);
  return data;
}

// Runs an API call and reports the outcome as a toast; resolves true on success.
export async function act(path: string, body: unknown, ok: string) {
  try { await api(path, body); toast(ok); return true; }
  catch (err) { toast((err as Error).message, "err"); return false; }
}

export async function copyBrief(name: string, full: boolean) {
  try {
    const res = await fetch("/api/brief?project=" + encodeURIComponent(name) + (full ? "&full=1" : ""));
    if (!res.ok) throw new Error("No .lookout/ brief");
    const txt = await res.text();
    await navigator.clipboard.writeText(txt);
    toast(`Copied ${full ? "full " : ""}brief (~${Math.round(txt.length / 4)} tok)`);
  } catch (err) { toast((err as Error).message, "err"); }
}

export async function copyPath(name: string) {
  try {
    await navigator.clipboard.writeText(root.value.replace(/\/$/, "") + "/" + name);
    toast("Copied path");
  } catch (err) { toast((err as Error).message, "err"); }
}

export async function loadProjects() {
  try { setProjects(await (await fetch("/api/projects")).json()); }
  catch { toast("Could not load projects", "err"); }
}
