// App chrome: top bar, icon rail + Work panel, toasts, Spotlight (⌘K).
import { signal } from "@preact/signals";
import { useEffect, useMemo, useState } from "preact/hooks";
import { api, toasts, toast } from "./api";
import { buildNeeds } from "./needs";
import { go, href, openProject, route, type Route } from "./router";
import { allTasks, cmdkOpen, connected, isLive, navCollapsed, navOpenMobile, now, projects, recentSessions, sessions, waitingByProject, workingByProject } from "./store";
import { termConfigured, termTabs } from "./term";
import { Command, CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from "./components/ui/command";
import { Sheet, SheetContent, SheetTitle } from "./components/ui/sheet";
import { Dot, IC, Icon, ProjIcon } from "./ui";
import { sessState } from "./util";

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

const mq = matchMedia("(min-width: 1024px)");
const desktop = signal(mq.matches);
mq.addEventListener("change", (e) => (desktop.value = e.matches));
let focusFilter = false;

// "/" shortcut: show the nav and focus its project filter.
export function focusNavFilter() {
  if (desktop.value) {
    if (navCollapsed.value) toggleNav();
    setTimeout(() => document.getElementById("nav-q")?.focus());
  } else {
    focusFilter = true;
    navOpenMobile.value = true;
  }
}

export function toggleNav() {
  if (desktop.value) {
    navCollapsed.value = !navCollapsed.value;
    localStorage.setItem("lookout-st-col", navCollapsed.value ? "1" : "0");
  } else navOpenMobile.value = !navOpenMobile.value;
}

export function TopBar() {
  const working = recentSessions.value.filter((s) => sessState(s, now.value) === "working").length;
  const [th, setTh] = useState(theme.get());
  const cycle = () => { const next = th === "" ? "dark" : th === "dark" ? "light" : ""; applyTheme(next); setTh(next); dispatchEvent(new CustomEvent("lookout-theme")); };
  const rescan = async () => { try { await api("/api/rescan"); toast("Rescanned"); } catch (e) { toast((e as Error).message, "err"); } };
  return (
    <header class="flex h-11 shrink-0 items-center gap-2 px-3">
      <button class="btn btn-icon border-transparent bg-transparent" onClick={toggleNav} aria-label="Toggle sidebar (⌘B)" title="Toggle sidebar (⌘B)"><Icon d={IC.sidebar} /></button>
      <a href="#needs" class="flex items-center gap-2 font-semibold text-ink">
        <span class="inline-flex size-6 items-center justify-center rounded-md bg-ink text-[12px] text-panel">L</span>Lookout
      </a>
      <button class="mx-auto flex h-[30px] w-full max-w-[420px] items-center gap-2 rounded-md border border-line bg-panel px-2.5 text-muted" onClick={() => (cmdkOpen.value = true)}>
        <Icon d={IC.search} /><span class="flex-1 text-left">Search projects, tasks, views</span><kbd class="mono rounded border border-line px-1 text-[11px]">⌘K</kbd>
      </button>
      {isLive && (
        <a href="#agents" class="flex items-center gap-1.5 rounded-md px-2 py-1 text-ink-2 hover:bg-hover" title={connected.value ? "Live: connected" : "Live: reconnecting"}>
          <Dot tone={!connected.value ? "bad" : working ? "ok" : "idle"} size={7} />
          {working ? `${working} working` : connected.value ? "Live" : "Offline"}
        </a>
      )}
      {isLive && <button class="btn btn-icon border-transparent bg-transparent" onClick={rescan} aria-label="Rescan projects" title="Rescan projects"><Icon d={IC.refresh} /></button>}
      <button class="btn btn-icon border-transparent bg-transparent" onClick={cycle} aria-label={"Theme: " + (th || "system")} title={"Theme: " + (th || "system")}><Icon d={IC.moon} /></button>
    </header>
  );
}

const RAIL: { view: Route["view"]; icon: string; label: string; live?: boolean; term?: boolean }[] = [
  { view: "board", icon: IC.branch, label: "Board" },
  { view: "needs", icon: IC.inbox, label: "Work" },
  { view: "agents", icon: IC.bot, label: "Agents", live: true },
  { view: "terms", icon: IC.term, label: "Terms", term: true },
  { view: "scene", icon: IC.cube, label: "Scene" },
];

function NavItem({ to, icon, label, count, active, tone }: { to: string; icon: string; label: string; count?: number; active: boolean; tone?: "warn" }) {
  return (
    <a href={to} aria-current={active ? "page" : undefined} class={"flex h-8 items-center gap-2 rounded-md px-2 " + (active ? "bg-panel font-medium text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-ink-2 hover:bg-hover")}>
      <Icon d={icon} class="text-muted" /><span class="flex-1 truncate">{label}</span>
      {count != null && count > 0 && <span class={"mono text-[11px] " + (tone === "warn" ? "font-semibold text-warn" : "text-muted")}>{count}</span>}
    </a>
  );
}

export function Sidebar() {
  const r = route.value;
  const ps = projects.value;
  const working = workingByProject.value;
  const needs = useMemo(() => buildNeeds(ps, sessions.value.values(), now.value, termTabs.value).length, [ps, sessions.value, now.value, termTabs.value]);
  const openCount = allTasks.value.filter((t) => t.status !== "done").length;
  const waiting = waitingByProject.value;
  const [q, setQ] = useState("");
  const shown = ps.filter((p) => p.bucket !== "Archive" || p.name === (r.view === "project" ? r.name : "")).filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()));
  const railActive = (v: string) => (v === "needs" ? !["agents", "terms", "scene", "board"].includes(r.view) : r.view === v);
  const body = (
    <>
        <div class="flex w-14 flex-col items-center gap-1 py-2">
          {RAIL.filter((i) => (!i.live || isLive) && (!i.term || termConfigured.value)).map((i) => (
            <a href={i.view === "board" ? "#b" : "#" + i.view} aria-current={railActive(i.view) ? "page" : undefined} class={"flex w-12 flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] " + (railActive(i.view) ? "bg-panel text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-muted hover:bg-hover")}>
              <Icon d={i.icon} size={16} />{i.label}
              {i.term && termTabs.value.length > 0 && <span class="mono text-[10px] text-accent">{termTabs.value.length}</span>}
            </a>
          ))}
        </div>
        <div class="nav-scroll flex w-[232px] flex-col *:shrink-0 gap-0.5 overflow-y-auto py-2 pr-2">
          <div class="px-2 pb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Work</div>
          <NavItem to="#needs" icon={IC.inbox} label="Needs you" count={needs} tone="warn" active={r.view === "needs"} />
          <NavItem to="#tasks" icon={IC.list} label="All tasks" count={openCount} active={r.view === "tasks"} />
          <NavItem to="#projects" icon={IC.grid} label="Projects" count={ps.length} active={r.view === "projects"} />
          {isLive && <NavItem to="#agents" icon={IC.bot} label="Agents" count={recentSessions.value.filter((s) => sessState(s, now.value) !== "ended").length} active={r.view === "agents"} />}
          <div class="mt-3 flex items-center gap-2 px-2 pb-1">
            <span class="flex-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Projects</span>
          </div>
          <input id="nav-q" class="field mx-1 mb-1 h-7 text-[12px]" placeholder="Filter  /" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Filter projects" />
          {shown.map((p) => {
            const on = r.view === "project" && r.name === p.name;
            return (
              <div key={p.name}>
                <a href={href({ view: "project", name: p.name, tab: on ? r.tab : "overview" })} data-proj={p.name} aria-current={on ? "page" : undefined} class={"flex h-8 items-center gap-2 rounded-md px-2 " + (on ? "font-medium text-ink" : "text-ink-2 hover:bg-hover")}>
                  <ProjIcon p={p} size={16} /><span class="flex-1 truncate">{p.name}</span>
                  {working.has(p.name) && <Dot tone="ok" />}
                  {waiting.has(p.name) && <Dot tone="warn" />}
                </a>
                {on && (
                  <div class="mb-1 ml-[25px] flex flex-col border-l border-line pl-2">
                    {(["overview", "tasks", "brain", "sessions"] as const).map((t) => (
                      <a href={href({ view: "project", name: p.name, tab: t })} aria-current={r.tab === t ? "page" : undefined} class={"flex h-7 items-center rounded-md px-2 capitalize " + (r.tab === t ? "bg-panel font-medium shadow-[0_0_0_1px_var(--color-line)]" : "text-muted hover:bg-hover")}>{t}</a>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
    </>
  );
  // Desktop: inline column. Mobile: a Sheet, so it traps focus and closes on Escape.
  if (desktop.value) return navCollapsed.value ? null : <nav aria-label="Main" class="flex shrink-0">{body}</nav>;
  return (
    <Sheet open={navOpenMobile.value} onOpenChange={(v) => (navOpenMobile.value = v)}>
      <SheetContent onOpenAutoFocus={(e) => {
        // Radix would focus the filter input, which pops the phone keyboard. Focus the current page link unless "/" asked for the filter.
        e.preventDefault();
        const el = document.querySelector<HTMLElement>(focusFilter ? "#nav-q" : 'nav a[aria-current="page"]') ?? (e.currentTarget as HTMLElement);
        focusFilter = false;
        el.focus();
      }}>
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <nav aria-label="Main" class="flex">{body}</nav>
      </SheetContent>
    </Sheet>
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
export function Spotlight() {
  const [q, setQ] = useState("");
  useEffect(() => { if (cmdkOpen.value) setQ(""); }, [cmdkOpen.value]);
  if (!cmdkOpen.value) return null;
  const close = () => (cmdkOpen.value = false);
  const ql = q.trim().toLowerCase();
  const views: CmdItem[] = [
    { label: "Needs you", hint: "View", act: () => go({ view: "needs" }) },
    { label: "All tasks", hint: "View", act: () => go({ view: "tasks" }) },
    { label: "Projects", hint: "View", act: () => go({ view: "projects" }) },
    ...(isLive ? [{ label: "Agents", hint: "View", act: () => go({ view: "agents" }) }] : []),
    ...(termConfigured.value ? [{ label: "Terminals", hint: "View", act: () => go({ view: "terms" }) }] : []),
    { label: "Scene", hint: "View", act: () => go({ view: "scene" }) },
  ];
  const items: CmdItem[] = [
    ...views,
    ...projects.value.map((p) => ({ label: p.name, hint: p.bucket, act: () => openProject(p.name) })),
    ...(ql ? allTasks.value.filter((t) => t.status !== "done").map((t) => ({ label: `T${t.id} ${t.title}`, hint: t.project, act: () => openProject(t.project, "tasks") })) : []),
  ].filter((i) => !ql || (i.label + " " + i.hint).toLowerCase().includes(ql)).slice(0, 30);
  return (
    <CommandDialog title="Search" open onOpenChange={(v) => (cmdkOpen.value = v)}>
      {/* We filter ourselves: task rows only appear once there is a query. */}
      <Command shouldFilter={false}>
        <CommandInput placeholder="Jump to a project, task or view" value={q} onValueChange={setQ} aria-label="Search" />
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
