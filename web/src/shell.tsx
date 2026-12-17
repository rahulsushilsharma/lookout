// App chrome: top bar, icon rail + Work panel, toasts, Spotlight (⌘K).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, toasts, toast } from "./api";
import { buildNeeds } from "./needs";
import { go, href, openProject, route, type Route } from "./router";
import { allTasks, cmdkOpen, connected, isLive, navCollapsed, navOpenMobile, now, projects, recentSessions, sessions, workingByProject } from "./store";
import { termConfigured, termTabs } from "./term";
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

export function toggleNav() {
  if (matchMedia("(min-width: 1024px)").matches) {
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
  const needs = useMemo(() => buildNeeds(ps, sessions.value.values(), now.value).length, [ps, sessions.value, now.value]);
  const openCount = allTasks.value.filter((t) => t.status !== "done").length;
  const waiting = new Set([...sessions.value.values()].filter((s) => sessState(s, now.value) === "idle").map((s) => s.project));
  const [q, setQ] = useState("");
  const shown = ps.filter((p) => p.bucket !== "Archive" || p.name === (r.view === "project" ? r.name : "")).filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()));
  const railActive = (v: string) => (v === "needs" ? !["agents", "terms", "scene"].includes(r.view) : r.view === v);
  return (
    <>
      {navOpenMobile.value && <div class="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => (navOpenMobile.value = false)} />}
      <nav aria-label="Main" class={"z-40 flex shrink-0 max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:bg-shell max-lg:shadow-xl " + (navOpenMobile.value ? "" : "max-lg:hidden ") + (navCollapsed.value ? "lg:hidden" : "")}>
        <div class="flex w-14 flex-col items-center gap-1 py-2">
          {RAIL.filter((i) => (!i.live || isLive) && (!i.term || termConfigured.value)).map((i) => (
            <a href={"#" + i.view} aria-current={railActive(i.view) ? "page" : undefined} class={"flex w-12 flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] " + (railActive(i.view) ? "bg-panel text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-muted hover:bg-hover")}>
              <Icon d={i.icon} size={16} />{i.label}
              {i.term && termTabs.value.length > 0 && <span class="mono text-[10px] text-accent">{termTabs.value.length}</span>}
            </a>
          ))}
        </div>
        <div class="nav-scroll flex w-[232px] flex-col gap-0.5 overflow-y-auto py-2 pr-2">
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
                  {waiting.has(p.name) && !working.has(p.name) && <Dot tone="warn" />}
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
      </nav>
    </>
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
  const [idx, setIdx] = useState(0);
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { if (cmdkOpen.value) { setQ(""); setIdx(0); setTimeout(() => inp.current?.focus()); } }, [cmdkOpen.value]);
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
  const i0 = Math.min(idx, Math.max(0, items.length - 1));
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setIdx(Math.min(items.length - 1, i0 + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIdx(Math.max(0, i0 - 1)); }
    else if (e.key === "Enter" && items[i0]) { e.preventDefault(); close(); items[i0].act(); }
  };
  return (
    <div class="fixed inset-0 z-50 flex items-start justify-center bg-black/25 pt-[12vh]" onClick={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-label="Search" class="panel w-[560px] max-w-[92vw] overflow-hidden shadow-2xl">
        <div class="flex items-center gap-2 border-b border-line px-3"><Icon d={IC.search} class="text-muted" />
          <input ref={inp} class="h-11 flex-1 bg-transparent outline-none" placeholder="Jump to a project, task or view" value={q} onInput={(e) => { setQ(e.currentTarget.value); setIdx(0); }} onKeyDown={onKey} aria-label="Search" />
        </div>
        <ul class="max-h-[50vh] overflow-y-auto p-1" role="listbox">
          {items.map((it, i) => (
            <li role="option" aria-selected={i === i0} class={"flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 " + (i === i0 ? "bg-accent-soft" : "")} onMouseEnter={() => setIdx(i)} onClick={() => { close(); it.act(); }}>
              <span class="flex-1 truncate">{it.label}</span><span class="text-[12px] text-muted">{it.hint}</span>
            </li>
          ))}
          {!items.length && <li class="px-3 py-6 text-center text-muted">No match</li>}
        </ul>
      </div>
    </div>
  );
}
