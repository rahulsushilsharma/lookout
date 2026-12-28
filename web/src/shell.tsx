// App chrome: top bar with Board and Terminals, toasts, Spotlight (⌘K).
import { useEffect, useState } from "preact/hooks";
import { api, toasts, toast } from "./api";
import { go, route } from "./router";
import { allTasks, cmdkOpen, connected, isLive, now, projects, recentSessions, selected } from "./store";
import { termConfigured, termTabs } from "./term";
import { Command, CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from "./components/ui/command";
import { Dot, IC, Icon } from "./ui";
import { agentState } from "./needs";

export const theme = { get: () => document.documentElement.dataset.theme || "" };
export function applyTheme(v: string) {
  if (v) document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme;
  localStorage.setItem("lookout-theme", v);
}
export const currentTheme = (): "light" | "dark" => {
  const v = document.documentElement.dataset.theme;
  if (v === "dark" || v === "light") return v;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
};

function NavLink({ to, icon, label, active, count }: { to: string; icon: string; label: string; active: boolean; count?: number }) {
  return (
    <a href={to} aria-current={active ? "page" : undefined} class={"flex h-8 items-center gap-1.5 rounded-md px-2.5 " + (active ? "bg-panel font-medium text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-muted hover:bg-hover hover:text-ink")}>
      <Icon d={icon} /><span class="max-sm:sr-only">{label}</span>
      {count ? <span class="mono text-[11px] text-accent">{count}</span> : null}
    </a>
  );
}

export function TopBar() {
  const working = recentSessions.value.filter((s) => agentState(s, now.value, termTabs.value) === "working").length;
  const [th, setTh] = useState(theme.get());
  const cycle = () => { const next = th === "" ? "dark" : th === "dark" ? "light" : ""; applyTheme(next); setTh(next); dispatchEvent(new CustomEvent("lookout-theme")); };
  const rescan = async () => { try { await api("/api/rescan"); toast("Rescanned"); } catch (e) { toast((e as Error).message, "err"); } };
  const v = route.value.view;
  return (
    <header class="flex h-12 shrink-0 items-center gap-1.5 px-3">
      <a href="#b" class="mr-2 flex items-center gap-2 font-semibold text-ink">
        <span class="inline-flex size-6 items-center justify-center rounded-md bg-ink text-[12px] text-panel">L</span><span class="max-sm:sr-only">Lookout</span>
      </a>
      <nav aria-label="Main" class="flex gap-1">
        <NavLink to="#b" icon={IC.branch} label="Board" active={v === "board"} />
        {termConfigured.value && <NavLink to="#terms" icon={IC.term} label="Terminals" active={v === "terms"} count={termTabs.value.length} />}
      </nav>
      <button class="mx-auto flex h-8 w-full max-w-[420px] items-center gap-2 rounded-md border border-line bg-panel px-2.5 text-muted max-sm:w-8 max-sm:justify-center max-sm:px-0" onClick={() => (cmdkOpen.value = true)} aria-label="Search (⌘K)">
        <Icon d={IC.search} /><span class="flex-1 text-left max-sm:hidden">Search projects, tasks, agents</span><kbd class="mono rounded border border-line px-1 text-[11px] max-sm:hidden">⌘K</kbd>
      </button>
      {isLive && (
        <span class="flex items-center gap-1.5 px-2 text-ink-2" title={connected.value ? "Live: connected" : "Live: reconnecting"}>
          <Dot tone={!connected.value ? "bad" : working ? "ok" : "idle"} size={7} />
          <span class="max-sm:sr-only">{working ? `${working} working` : connected.value ? "Live" : "Offline"}</span>
        </span>
      )}
      {isLive && <button class="btn btn-icon border-transparent bg-transparent" onClick={rescan} aria-label="Rescan projects" title="Rescan projects"><Icon d={IC.refresh} /></button>}
      <button class="btn btn-icon border-transparent bg-transparent" onClick={cycle} aria-label={"Theme: " + (th || "system")} title={"Theme: " + (th || "system")}><Icon d={IC.moon} /></button>
    </header>
  );
}

export function Toasts() {
  return (
    <div class="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-2" aria-live="polite">
      {toasts.value.map((t) => (
        <div key={t.id} class={"rounded-md border px-3 py-2 shadow-md " + (t.kind === "err" ? "border-bad-line bg-bad-soft text-bad" : "border-line bg-panel text-ink")}>{t.msg}</div>
      ))}
    </div>
  );
}

interface CmdItem { label: string; hint: string; act: () => void }
const show = (name: string, sel: string) => { go({ view: "board", name }); selected.value = sel; };

export function Spotlight() {
  const [q, setQ] = useState("");
  useEffect(() => { if (cmdkOpen.value) setQ(""); }, [cmdkOpen.value]);
  if (!cmdkOpen.value) return null;
  const close = () => (cmdkOpen.value = false);
  const ql = q.trim().toLowerCase();
  const items: CmdItem[] = [
    { label: "All projects", hint: "Board", act: () => show("", "") },
    { label: "Needs you", hint: "Queue", act: () => show("", "root") },
    ...(termConfigured.value ? [{ label: "Terminals", hint: "View", act: () => go({ view: "terms" }) }] : []),
    ...projects.value.map((p) => ({ label: p.name, hint: p.bucket, act: () => show(p.name, "p:" + p.name) })),
    ...recentSessions.value.map((s) => ({ label: `@${s.agent} ${s.prompt || s.id.slice(0, 8)}`, hint: s.project, act: () => show(s.project, "s:" + s.id) })),
    ...(ql ? allTasks.value.filter((t) => t.status !== "done").map((t) => ({ label: `T${t.id} ${t.title}`, hint: t.project, act: () => show(t.project, `t:${t.project}:${t.id}`) })) : []),
  ].filter((i) => !ql || (i.label + " " + i.hint).toLowerCase().includes(ql)).slice(0, 30);
  return (
    <CommandDialog title="Search" open onOpenChange={(v) => (cmdkOpen.value = v)}>
      {/* We filter ourselves: task rows only appear once there is a query. */}
      <Command shouldFilter={false}>
        <CommandInput placeholder="Jump to a project, agent or task" value={q} onValueChange={setQ} aria-label="Search" />
        <CommandList>
          {items.map((it, i) => (
            <CommandItem key={i + it.label} value={i + " " + it.label} onSelect={() => { close(); it.act(); }}>
              <span class="flex-1 truncate">{it.label}</span><span class="text-[12px] text-muted">{it.hint}</span>
            </CommandItem>
          ))}
          <CommandEmpty>No match</CommandEmpty>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
