// Entry: layout, routing, keyboard shortcuts, terminal dock.
import { render } from "preact";
import { loadProjects } from "./api";
import { connectLive } from "./live";
import { go, route } from "./router";
import { Spotlight, Toasts, TopBar, applyTheme, currentTheme } from "./shell";
import { cmdkOpen, isLive } from "./store";
import { dockHeight, dockHidden, initTerm, setDockHeight, setTermTheme, termDocked, termTabs, toggleDock } from "./term";
import { BoardView } from "./board";
import { TabBar, TerminalHost, TerminalsView } from "./views/terms";

function View() {
  const r = route.value;
  return r.view === "terms" ? <TerminalsView /> : <BoardView zoom={r.name} />;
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
      <main id="main" tabIndex={-1} class={"flex min-h-0 min-w-0 flex-1 flex-col outline-0 " + (route.value.view === "terms" ? "px-2 pb-2" : "border-t border-line")}>
        <View />
      </main>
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
  if (key === "j" && mod && e.shiftKey) { e.preventDefault(); toggleDock(); return; }
  if (cmdkOpen.value) return;
  const typing = act && (/INPUT|TEXTAREA|SELECT/.test(act.tagName) || inXterm);
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "/") { e.preventDefault(); cmdkOpen.value = true; return; }
  if (e.key === "1") go({ view: "board", name: "" });
  if (e.key === "2") go({ view: "terms" });
});

applyTheme(localStorage.getItem("lookout-theme") || "");
setTermTheme(currentTheme());
addEventListener("lookout-theme", () => setTermTheme(currentTheme()));
render(<App />, document.getElementById("app")!);
loadProjects();
if (isLive) { connectLive(); initTerm(); }

