// Entry: layout, routing, keyboard shortcuts, terminal dock.
import { render } from "preact";
import { loadProjects } from "./api";
import { connectLive } from "./live";
import { go, route } from "./router";
import { Sidebar, Spotlight, Toasts, TopBar, applyTheme, currentTheme, toggleNav } from "./shell";
import { cmdkOpen, isLive, navCollapsed, navOpenMobile } from "./store";
import { dockHeight, dockHidden, initTerm, setDockHeight, setTermTheme, termDocked, termTabs, toggleDock } from "./term";
import { ProjectView } from "./views/project";
import { ProjectsView } from "./views/projects";
import { AgentsView, NeedsView, SceneView, TabBar, TasksView, TerminalHost, TerminalsView } from "./views/rest";

function View() {
  const r = route.value;
  switch (r.view) {
    case "project": return <ProjectView name={r.name} tab={r.tab} />;
    case "projects": return <ProjectsView />;
    case "tasks": return <TasksView />;
    case "agents": return isLive ? <AgentsView /> : <NeedsView />;
    case "terms": return <TerminalsView />;
    case "scene": return <SceneView />;
    default: return <NeedsView />;
  }
}

function Dock() {
  if (!termDocked.value || dockHidden.value || !termTabs.value.length || route.value.view === "terms") return null;
  const drag = (e: PointerEvent) => {
    e.preventDefault();
    const y0 = e.clientY, h0 = dockHeight.value;
    const move = (ev: PointerEvent) => setDockHeight(h0 + (y0 - ev.clientY));
    const up = () => { setDockHeight(dockHeight.value, true); removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };
  return (
    <div class="panel mx-2 mb-2 flex shrink-0 flex-col overflow-hidden" style={{ height: dockHeight.value + "px" }}>
      <div class="grid h-3 shrink-0 cursor-ns-resize place-items-center" onPointerDown={drag} title="Drag to resize"><div class="h-1 w-10 rounded-full bg-line" /></div>
      <TabBar docked />
      <TerminalHost />
    </div>
  );
}

function App() {
  return (
    <div class="flex h-dvh flex-col">
      <a class="btn btn-primary fixed -top-16 left-3 z-[60] focus:top-3" href="#main">Skip to content</a>
      <TopBar />
      <div class="flex min-h-0 flex-1">
        <Sidebar />
        <main id="main" tabIndex={-1} class={"flex min-w-0 flex-1 flex-col pr-2 pb-2 outline-0 " + (navCollapsed.value ? "pl-2" : "max-lg:pl-2")}>
          <View />
        </main>
      </div>
      <Dock />
      <Spotlight />
      <Toasts />
    </div>
  );
}

addEventListener("keydown", (e: KeyboardEvent) => {
  const act = document.activeElement as HTMLElement | null;
  const inXterm = !!act?.closest?.(".xterm");
  const key = e.key.toLowerCase();
  const mod = (e.metaKey || e.ctrlKey) && !(inXterm && e.ctrlKey && !e.metaKey); // Ctrl in a terminal belongs to the shell
  if (key === "k" && mod) { e.preventDefault(); cmdkOpen.value = !cmdkOpen.value; return; }
  if (key === "b" && mod) { e.preventDefault(); toggleNav(); return; }
  if (key === "j" && mod && e.shiftKey) { e.preventDefault(); toggleDock(); return; }
  if (cmdkOpen.value) return;
  const typing = act && (/INPUT|TEXTAREA|SELECT/.test(act.tagName) || inXterm);
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "/") {
    e.preventDefault();
    if (matchMedia("(min-width: 1024px)").matches) { if (navCollapsed.value) toggleNav(); } else navOpenMobile.value = true;
    setTimeout(() => (document.getElementById("nav-q") as HTMLInputElement | null)?.focus());
    return;
  }
  const views = { "1": "needs", "2": "projects", "3": "tasks", "4": "agents", "5": "terms", "6": "scene" } as const;
  if (e.key in views) { go({ view: views[e.key as keyof typeof views] }); return; }
  const r = route.value;
  if (r.view === "project" && (e.key === "j" || e.key === "k")) {
    const names = [...document.querySelectorAll<HTMLElement>("nav [data-proj]")].map((a) => a.dataset.proj!);
    const i = names.indexOf(r.name);
    const next = names[e.key === "j" ? Math.min(names.length - 1, i + 1) : Math.max(0, i - 1)];
    if (next && next !== r.name) { e.preventDefault(); go({ view: "project", name: next, tab: r.tab }); }
  }
});

applyTheme(localStorage.getItem("lookout-theme") || "");
setTermTheme(currentTheme());
addEventListener("lookout-theme", () => setTermTheme(currentTheme()));
// Close the mobile drawer after navigation.
route.subscribe(() => { navOpenMobile.value = false; });
render(<App />, document.getElementById("app")!);
loadProjects();
if (isLive) { connectLive(); initTerm(); }

