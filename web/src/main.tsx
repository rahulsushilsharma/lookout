// Entry: layout, routing, keyboard shortcuts.
import { render } from "preact";
import { loadProjects } from "./api";
import { connectLive } from "./live";
import { go, route } from "./router";
import { Spotlight, Toasts, TopBar, applyTheme, currentTheme } from "./shell";
import { cmdkOpen, isLive } from "./store";
import { initTerm, setTermTheme } from "./term";
import { NeedsView } from "./views/needs";
import { ProjectView } from "./views/project";
import { ProjectsView } from "./views/projects";

function View() {
  const r = route.value;
  if (r.view === "needs") return <NeedsView />;
  if (r.view === "projects") return <ProjectsView />;
  return <ProjectView key={r.name} name={r.name} session={r.session} />;
}

function App() {
  return (
    <div class="flex h-dvh flex-col">
      <a class="btn btn-primary fixed -top-16 left-3 z-[60] focus:top-3" href="#main">Skip to content</a>
      <TopBar />
      <main id="main" tabIndex={-1} class="min-h-0 min-w-0 flex-1 overflow-y-auto border-t border-line outline-0">
        <View />
      </main>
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
  if (cmdkOpen.value) return;
  const typing = act && (/INPUT|TEXTAREA|SELECT/.test(act.tagName) || inXterm);
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "/") { e.preventDefault(); cmdkOpen.value = true; return; }
  if (e.key === "1") go({ view: "needs" });
  if (e.key === "2") go({ view: "projects" });
});

applyTheme(localStorage.getItem("lookout-theme") || "");
setTermTheme(currentTheme());
addEventListener("lookout-theme", () => setTermTheme(currentTheme()));
render(<App />, document.getElementById("app")!);
loadProjects();
if (isLive) { connectLive(); initTerm(); }

