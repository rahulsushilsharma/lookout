// Task rows, board cards and the owner menu, shared by Board, All tasks and Overview.
import { useState } from "preact/hooks";
import { act } from "./api";
import { openProject } from "./router";
import { knownOwners } from "./store";
import type { FlatTask } from "./types";
import { Avatar, Chip, MdInline, StateIcon } from "./ui";

export const taskDone = (t: FlatTask) => act("/api/tasks/done", { project: t.project, id: t.id }, `Completed T${t.id}`);
export const taskReopen = (t: FlatTask, msg = `Reopened T${t.id}`) => act("/api/tasks/reopen", { project: t.project, id: t.id }, msg);
export const taskStart = (t: FlatTask, owner: string) => act("/api/tasks/start", { project: t.project, id: t.id, owner }, `Started T${t.id}${owner ? " @" + owner : ""}`);

export function StartMenu({ t }: { t: FlatTask }) {
  const [open, setOpen] = useState(false);
  return (
    <span class="relative" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button class="btn btn-sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>Start</button>
      {open && (
        <div role="menu" class="panel absolute right-0 z-20 mt-1 flex w-40 flex-col p-1 shadow-lg" onMouseLeave={() => setOpen(false)}>
          {knownOwners.value.map((o) => (
            <button role="menuitem" class="flex items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-hover" onClick={() => { setOpen(false); taskStart(t, o); }}><Avatar agent={o} size={16} />@{o}</button>
          ))}
          <button role="menuitem" class="rounded px-2 py-1.5 text-left text-muted hover:bg-hover" onClick={() => { setOpen(false); taskStart(t, ""); }}>No owner</button>
        </div>
      )}
    </span>
  );
}

export const Labels = ({ t }: { t: FlatTask }) => <>{(t.labels || []).map((l) => <Chip tone="accent">#{l}</Chip>)}</>;

export function TaskActions({ t }: { t: FlatTask }) {
  if (!t.id) return null;
  if (t.status === "open") return <StartMenu t={t} />;
  if (t.status === "doing") return (
    <span class="flex gap-1">
      <button class="btn btn-sm" onClick={() => taskReopen(t, `Moved T${t.id} to Open`)}>Pause</button>
      <button class="btn btn-sm btn-ok" onClick={() => taskDone(t)}>Done</button>
    </span>
  );
  return <button class="btn btn-sm" onClick={() => taskReopen(t)}>Reopen</button>;
}

// One list row: state, ID, title, labels, project, owner, actions.
export function TaskRow({ t, showProject }: { t: FlatTask; showProject?: boolean }) {
  return (
    <div class="group flex min-h-10 items-center gap-2.5 border-b border-row px-4 py-1.5 hover:bg-sunk">
      <button class="flex" disabled={!t.id} aria-label={t.status === "done" ? `Reopen T${t.id}` : `Complete T${t.id}`} title={t.status === "done" ? "Reopen" : "Mark done"} onClick={() => (t.status === "done" ? taskReopen(t) : taskDone(t))}>
        <StateIcon status={t.status} stale={t.stale} />
      </button>
      <span class="mono w-10 shrink-0 text-[12px] text-muted">{t.id ? "T" + t.id : ""}</span>
      <MdInline src={t.title} class={"min-w-0 flex-1 truncate " + (t.status === "done" ? "text-muted" : "")} />
      {t.stale && <Chip tone="bad">stale</Chip>}
      <Labels t={t} />
      {showProject && <button class="chip hover:bg-hover" onClick={() => openProject(t.project, "tasks")}>{t.project}</button>}
      {t.date && <span class="mono text-[11px] text-muted">{t.date}</span>}
      <Avatar agent={t.owner} size={20} />
      <span class="opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100"><TaskActions t={t} /></span>
    </div>
  );
}

export function TaskCard({ t, showProject, live }: { t: FlatTask; showProject?: boolean; live?: string }) {
  return (
    <div class={"group rounded-lg border bg-panel p-3 shadow-[0_1px_1px_rgba(0,0,0,.03)] " + (t.stale ? "border-bad-line" : live ? "border-accent-line" : "border-line")}>
      <div class="mb-1.5 flex items-center gap-1.5 text-[12px] text-muted">
        <StateIcon status={t.status} stale={t.stale} /><span class="mono">{t.id ? "T" + t.id : "—"}</span>
        {showProject && <span class="truncate">· {t.project}</span>}
        <span class="ml-auto"><Avatar agent={t.owner} size={18} /></span>
      </div>
      <MdInline src={t.title} class={"block leading-snug " + (t.status === "done" ? "text-muted" : "")} />
      <div class="mt-2 flex flex-wrap items-center gap-1">
        {t.stale && <Chip tone="bad">stale</Chip>}
        <Labels t={t} />
        {t.date && <span class="mono text-[11px] text-muted">{t.date}</span>}
        <span class="ml-auto opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100"><TaskActions t={t} /></span>
      </div>
      {live && <div class="mono mt-2 truncate rounded bg-accent px-2 py-1 text-[11.5px] text-white" title={live}>@{t.owner} · {live}</div>}
    </div>
  );
}

export function AddTask({ project, projects }: { project?: string; projects?: string[] }) {
  const [raw, setRaw] = useState("");
  const [proj, setProj] = useState(project || projects?.[0] || "");
  const p = project || proj;
  return (
    <form class="flex gap-2" onSubmit={async (e) => {
      e.preventDefault();
      const v = raw.trim();
      if (!v || !p) return;
      setRaw("");
      if (!(await act("/api/tasks/add", { project: p, raw: v }, project ? "Added task" : "Added task to " + p))) setRaw(v);
    }}>
      {!project && <select class="field w-40" value={proj} onChange={(e) => setProj(e.currentTarget.value)} aria-label="Project">{(projects || []).map((n) => <option value={n}>{n}</option>)}</select>}
      <input class="field min-w-0 flex-1" placeholder="New task, e.g. Fix login @claude #auth" value={raw} onInput={(e) => setRaw(e.currentTarget.value)} aria-label="New task" />
      <button class="btn btn-primary" type="submit">Add</button>
    </form>
  );
}
