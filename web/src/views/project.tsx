// One project: header with underline tabs, then Overview, Tasks (board), Brain or Sessions.
import { useRef, useState } from "preact/hooks";
import { act, copyBrief, copyPath } from "../api";
import { href, type Tab } from "../router";
import { editingDoc, flatTasks, now, projects, recentSessions } from "../store";
import { launch, termUp } from "../term";
import type { FlatTask, LogEntry, Project, Session, TaskStatus } from "../types";
import { Avatar, Chip, Empty, IC, Icon, Md, MdInline, ProjIcon, PropRow, SecH, StateIcon } from "../ui";
import { hasAhead, remoteURL, sessState } from "../util";
import { AddTask, OwnerSelect, TaskCard, TaskRow, taskMatches } from "../tasks";
import { Page, Panel, Pills, SessionCard } from "./common";

export function ProjectView({ name, tab }: { name: string; tab: Tab }) {
  const p = projects.value.find((x) => x.name === name);
  if (!p) return <Page icon={IC.grid} title={name}>{projects.value.length ? <Empty title="Project not found">It may have been moved or renamed.</Empty> : null}</Page>;
  const count = { overview: 0, tasks: (p.look?.open || []).length + (p.look?.doing || []).length, brain: 0, sessions: recentSessions.value.filter((s) => s.project === name).length };
  const countTitle = { overview: "", tasks: "Open and doing", brain: "", sessions: "Last 24 hours" };
  const header = (
    <div class="flex min-h-12 shrink-0 flex-wrap items-center gap-x-5 border-b border-line px-4">
      <h1 class="flex items-center gap-2 py-2 text-[14px] font-semibold"><ProjIcon p={p} size={20} />{p.name}</h1>
      <nav aria-label="Project" class="flex gap-4 self-stretch">
        {(["overview", "tasks", "brain", "sessions"] as const).map((t) => (
          <a href={href({ view: "project", name, tab: t })} aria-current={tab === t ? "page" : undefined} class={"-mb-px flex items-center gap-1.5 border-b-2 py-3 capitalize " + (tab === t ? "border-accent font-medium text-ink" : "border-transparent text-muted hover:text-ink")}>
            {t}{count[t] > 0 && <span class="mono text-[11px] text-muted" title={countTitle[t]}>{count[t]}</span>}
          </a>
        ))}
      </nav>
      <div class="ml-auto flex flex-wrap gap-1.5 py-2">
        {termUp.value && (["shell", "claude", "agy"] as const).map((k) => <button class="btn btn-sm" onClick={() => launch(p.name, k)}><Icon d={IC.term} size={12} />{k === "shell" ? "Terminal" : k[0]!.toUpperCase() + k.slice(1)}</button>)}
        {p.look && <button class="btn btn-sm" onClick={() => copyBrief(p.name, false)} title="Copy the agent brief"><Icon d={IC.copy} size={12} />Brief</button>}
        <button class="btn btn-sm" onClick={() => copyPath(p.name)} title="Copy path"><Icon d={IC.copy} size={12} />Path</button>
      </div>
    </div>
  );
  const body = !p.look && tab !== "sessions" && tab !== "overview" ? <NoLookout p={p} /> : tab === "overview" ? <Overview p={p} /> : tab === "tasks" ? <Board key={p.name} p={p} /> : tab === "brain" ? <Brain p={p} /> : <Sessions name={name} />;
  return <Panel header={header}>{body}</Panel>;
}

function NoLookout({ p }: { p: Project }) {
  return (
    <Empty title="No .lookout/ in this project">
      Initialize it to get a task board, direction, memory and a work log that agents read.
      <span class="mt-3 block"><button class="btn btn-primary" onClick={() => act("/api/init", { project: p.name }, "Initialized .lookout/")}>Initialize .lookout/</button></span>
    </Empty>
  );
}

function DocBlock({ p, file, title, text, emptyText }: { p: Project; file: string; title: string; text: string; emptyText: string }) {
  const [draft, setDraft] = useState(text);
  const editing = editingDoc.value === file;
  const save = async () => { if (await act("/api/doc", { project: p.name, file, content: draft }, "Saved " + file)) editingDoc.value = null; };
  return (
    <section>
      <SecH title={title} right={!editing && <button class="btn btn-sm" onClick={() => { setDraft(text); editingDoc.value = file; }}><Icon d={IC.edit} size={12} />Edit</button>} />
      {editing ? (
        <div class="flex flex-col gap-2">
          <textarea autoFocus class="field mono h-auto min-h-[200px] resize-y py-2 text-[12.5px] leading-relaxed" value={draft} onInput={(e) => setDraft(e.currentTarget.value)} aria-label={title}
            onKeyDown={(e) => { if (e.key === "s" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } if (e.key === "Escape") editingDoc.value = null; }} />
          <div class="flex justify-end gap-2"><button class="btn btn-sm" onClick={() => (editingDoc.value = null)}>Cancel</button><button class="btn btn-sm btn-primary" onClick={save}>Save</button></div>
        </div>
      ) : text.trim() ? <Md src={text} class="rounded-lg border border-line px-4 py-3 text-ink-2" /> : <p class="text-muted">{emptyText}</p>}
    </section>
  );
}

function LogList({ log }: { log: LogEntry[] }) {
  if (!log.length) return <p class="text-muted">No log entries yet.</p>;
  return (
    <ol class="flex flex-col">
      {log.slice().reverse().map((l) => (
        <li class="flex gap-2.5 border-b border-row py-2 last:border-0">
          <Avatar agent={l.agent} size={20} />
          <div class="min-w-0 flex-1">
            <div class="text-[12px] text-muted"><span class="mono">{l.date}{l.time ? " " + l.time : ""}</span>{l.agent && <> · @{l.agent}</>}{l.task ? <> · <span class="mono">T{l.task}</span></> : null}</div>
            <MdInline src={l.text} class="text-ink-2" />
          </div>
        </li>
      ))}
    </ol>
  );
}

function LogForm({ p }: { p: Project }) {
  const [text, setText] = useState("");
  return (
    <form class="mb-2 flex gap-2" onSubmit={async (e) => {
      e.preventDefault();
      const v = text.trim();
      if (!v) return;
      setText("");
      if (!(await act("/api/log", { project: p.name, text: v }, "Added log entry"))) setText(v);
    }}>
      <input class="field min-w-0 flex-1" placeholder="Append a log note" value={text} onInput={(e) => setText(e.currentTarget.value)} aria-label="Log note" />
      <button class="btn" type="submit">Log</button>
    </form>
  );
}

function Overview({ p }: { p: Project }) {
  const tasks = flatTasks([p]);
  const doing = tasks.filter((t) => t.status === "doing");
  const open = tasks.filter((t) => t.status === "open");
  const sess = recentSessions.value.filter((s) => s.project === p.name && sessState(s, now.value) !== "ended").slice(0, 2);
  const url = remoteURL(p.remote);
  return (
    <div class="grid gap-6 p-5 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div class="flex min-w-0 flex-col gap-6">
        {p.desc && <p class="text-[14px] text-ink-2"><MdInline src={p.desc.replace(/^>\s*/, "")} /></p>}
        {p.look ? <DocBlock key={p.name + ":dir"} p={p} file="direction.md" title="Direction" text={p.look.dirText || ""} emptyText="No direction set yet." /> : <NoLookout p={p} />}
        {p.look && (
          <section>
            <SecH title={`In progress · ${doing.length}`} right={<a class="text-[12px] text-accent" href={href({ view: "project", name: p.name, tab: "tasks" })}>Open board</a>} />
            <div class="rounded-lg border border-line">{doing.length ? doing.map((t) => <TaskRow t={t} />) : <p class="px-4 py-3 text-muted">Nothing in progress.</p>}</div>
          </section>
        )}
        {open.length > 0 && <section><SecH title={`Open · ${open.length}`} /><div class="rounded-lg border border-line">{open.slice(0, 5).map((t) => <TaskRow t={t} />)}</div></section>}
        {sess.map((s) => <LiveAgent s={s} />)}
        {p.look && <section><SecH title="Work log" /><LogForm p={p} /><LogList log={p.look.log || []} /></section>}
      </div>
      <aside class="flex flex-col gap-4">
        {p.look && <Progress tasks={tasks} />}
        <div class="rounded-lg border border-line px-4 py-2">
          <PropRow icon={IC.flag} k="Bucket">{p.bucket}</PropRow>
          <PropRow icon={IC.branch} k="Branch"><span class="mono">{p.git ? p.branch || "—" : "not a git repo"}</span></PropRow>
          {p.git && <PropRow icon={IC.edit} k="Changes">{p.dirty > 0 ? <Chip tone="warn">{p.dirty} uncommitted</Chip> : "Clean"}</PropRow>}
          {p.git && <PropRow icon={IC.up} k="Unpushed">{hasAhead(p) ? <Chip tone="accent">{p.ahead === "?" ? "no upstream" : p.ahead + " commits"}</Chip> : "None"}</PropRow>}
          {p.remote && p.remote !== "none" && <PropRow icon={IC.ext} k="Remote">{url ? <a class="block truncate text-accent underline" href={url} target="_blank" rel="noopener" title={p.remote}>{p.remote.replace(/^.*[:/]([^/:]+\/[^/]+?)(\.git)?$/, "$1")}</a> : <span class="mono">{p.remote}</span>}</PropRow>}
          <PropRow icon={IC.file} k="Stack"><span class="flex flex-wrap gap-1">{(p.stack || []).map((s) => <Chip>{s}</Chip>)}</span></PropRow>
          {p.lastDate && <PropRow icon={IC.cal} k="Last commit">{p.lastDate}</PropRow>}
        </div>
        {(p.commits || []).length > 0 && (
          <div><SecH title="Commits" />
            <ul class="flex flex-col gap-1.5 text-[12px]">{(p.commits || []).slice(0, 8).map((c) => <li class="truncate text-ink-2" title={c}>{c}</li>)}</ul>
          </div>
        )}
      </aside>
    </div>
  );
}

// Compact "@agent on T# · Working" card with the last two actions (full transcript lives under Sessions).
function LiveAgent({ s }: { s: Session }) {
  const st = sessState(s, now.value);
  return (
    <section class="rounded-lg border border-accent-line">
      <div class="flex items-center gap-2 rounded-t-lg border-b border-accent-line bg-accent-soft px-3.5 py-2 text-[12px]">
        <Avatar agent={s.agent} size={18} /><strong>@{s.agent}</strong>
        <span class={st === "working" ? "text-ok" : "text-warn"}>· {st === "working" ? "Working" : "Waiting"}</span>
        <a class="ml-auto text-accent" href={href({ view: "project", name: s.project, tab: "sessions" })}>Open session</a>
      </div>
      <ul class="mono px-3.5 py-2.5 text-[12px] leading-relaxed text-ink-2">
        {(s.actions || []).slice(-2).map((a) => <li class="truncate" title={a.a}>{a.a}</li>)}
        {!(s.actions || []).length && <li class="text-muted">{s.prompt || "No actions yet"}</li>}
      </ul>
    </section>
  );
}

function Progress({ tasks }: { tasks: FlatTask[] }) {
  const n = (f: (t: FlatTask) => boolean) => tasks.filter(f).length;
  const rows: [string, number, string][] = [["Done", n((t) => t.status === "done"), "var(--color-dot-ok)"], ["Doing", n((t) => t.status === "doing" && !t.stale), "var(--color-dot-warn)"], ["Open", n((t) => t.status === "open"), "var(--color-dot-idle)"], ["Stale", n((t) => t.stale), "var(--color-bad)"]];
  const pct = tasks.length ? Math.round((rows[0]![1] / tasks.length) * 100) : 0;
  return (
    <div class="rounded-lg border border-line p-3.5">
      <div class="flex items-center gap-2.5">
        <span class="grid size-9 place-items-center rounded-full" style={{ background: `conic-gradient(var(--color-dot-ok) ${pct}%, var(--color-line-soft) 0)` }}><span class="grid size-7 place-items-center rounded-full bg-panel text-[10px]">{pct}%</span></span>
        <strong>Tasks progress</strong>
      </div>
      <div class="mt-3 grid grid-cols-4 gap-1.5 text-[11px] text-muted">
        {rows.map(([l, v, c]) => <span><span style={{ color: c }}>■</span> {l}<strong class="block text-[13px] text-ink">{v}</strong></span>)}
      </div>
    </div>
  );
}

const COLS: [TaskStatus, string][] = [["open", "Open"], ["doing", "Doing"], ["done", "Done"]];

function Board({ p }: { p: Project }) {
  // A doing task whose owner has a working session in this project shows that session's last action.
  const liveAction = (t: FlatTask) => {
    const s = recentSessions.value.find((x) => x.project === p.name && x.agent === t.owner && sessState(x, now.value) === "working");
    return s?.actions?.[s.actions.length - 1]?.a;
  };
  const [layout, setLayout] = useState<"board" | "list">("board");
  const [q, setQ] = useState("");
  const [owner, setOwner] = useState("");
  const [label, setLabel] = useState("");
  const [adding, setAdding] = useState(false);
  const addBtn = useRef<HTMLButtonElement>(null);
  const all = flatTasks([p]);
  const uniq = (xs: string[]) => [...new Set(xs)].sort();
  const owners = uniq(all.flatMap((t) => t.owner || [])), labels = uniq(all.flatMap((t) => t.labels || []));
  const tasks = all.filter((t) => taskMatches(t, q, owner) && (!label || !!t.labels?.includes(label)));
  return (
    <div class="flex h-full flex-col">
      <div class="flex flex-wrap items-center gap-2 border-b border-row px-4 py-2">
        <input class="field h-[26px] w-44 text-[12px]" type="search" placeholder="Search" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Search tasks" />
        {owners.length > 0 && <OwnerSelect value={owner} onChange={setOwner} owners={owners} />}
        {labels.length > 0 && <select class="field h-[26px] text-[12px]" value={label} onChange={(e) => setLabel(e.currentTarget.value)} aria-label="Label"><option value="">Any label</option>{labels.map((l) => <option value={l}>#{l}</option>)}</select>}
        <div class="ml-auto flex items-center gap-2">
          <Pills label="Layout" value={layout} onChange={setLayout} options={[["board", "Board"], ["list", "List"]]} />
          <button ref={addBtn} class="btn btn-sm btn-primary" aria-expanded={adding} onClick={() => setAdding(!adding)}><Icon d={IC.plus} size={12} />Add task</button>
        </div>
      </div>
      {adding && <div class="border-b border-row px-4 py-2" onKeyDown={(e) => { if (e.key === "Escape") { setAdding(false); addBtn.current?.focus(); } }}><AddTask project={p.name} focus /></div>}
      {layout === "list" ? (
        <div class="min-h-0 flex-1 overflow-y-auto">{!tasks.length && <Empty title={all.length ? "No tasks match" : "No tasks yet"} />}{COLS.map(([st, label]) => <TaskGroup label={label} status={st} tasks={tasks.filter((t) => t.status === st)} />)}</div>
      ) : (
        <div class="grid min-h-0 flex-1 gap-3 overflow-x-auto p-3 md:grid-cols-3">
          {COLS.map(([st, label]) => {
            const list = tasks.filter((t) => t.status === st);
            if (st === "done") list.sort((a, b) => b.id - a.id);
            return (
              <div class="flex min-w-[240px] flex-col self-start rounded-lg bg-sunk">
                <div class="flex items-center gap-2 px-3 py-2.5 font-medium"><StateIcon status={st} />{label}<span class="mono text-[12px] text-muted">{list.length}</span></div>
                <div class="flex flex-col gap-2 overflow-y-auto px-2 pb-2">{list.map((t) => <TaskCard t={t} live={st === "doing" ? liveAction(t) : undefined} />)}{!list.length && <p class="px-1 pb-1 text-[12px] text-muted">No tasks</p>}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TaskGroup({ label, status, tasks, showProject }: { label: string; status: TaskStatus; tasks: FlatTask[]; showProject?: boolean }) {
  if (!tasks.length) return null;
  return (
    <div>
      <div class="flex items-center gap-2 bg-sunk px-4 py-1.5 text-[12px] font-medium text-ink-2" data-status={status}>{label}<span class="mono text-muted">{tasks.length}</span></div>
      {tasks.map((t) => <TaskRow t={t} showProject={showProject} />)}
    </div>
  );
}

function StructureMap({ map }: { map: string }) {
  const [q, setQ] = useState("");
  if (!map) return <p class="text-muted">No structure map available.</p>;
  const lines = map.split("\n").filter((l) => l && !l.startsWith("## "));
  const meta = lines.filter((l) => !l.startsWith("- "));
  const files = lines.filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
  const shown = q ? files.filter((f) => f.toLowerCase().includes(q.trim().toLowerCase())) : files;
  return (
    <div class="overflow-hidden rounded-lg border border-line">
      {meta.length > 0 && <div class="mono border-b border-line bg-sunk px-4 py-2 text-[12px] text-ink-2">{meta.join(" · ")}</div>}
      <input class="w-full border-b border-line bg-transparent px-4 py-2 outline-none" type="search" placeholder="Filter files and symbols" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Filter files and symbols" />
      <ul>
        {shown.map((f) => {
          const [left = "", right] = f.split(/:\s(.+)/);
          return (
            <li class="border-b border-row px-4 py-2 last:border-0">
              <div class="mono flex items-center gap-1.5 text-[12px] font-semibold">{left.replace(" (entry)", "")}{left.includes(" (entry)") && <Chip tone="accent">entry</Chip>}</div>
              {right && <div class="mono mt-0.5 text-[11.5px] text-ink-2">{right}</div>}
            </li>
          );
        })}
        {!shown.length && <li class="px-4 py-3 text-muted">No matching files.</li>}
      </ul>
    </div>
  );
}

function Brain({ p }: { p: Project }) {
  const look = p.look!;
  return (
    <div class="grid gap-6 p-5 xl:grid-cols-2">
      <div class="flex min-w-0 flex-col gap-6">
        <DocBlock key={p.name + ":dir"} p={p} file="direction.md" title="Direction" text={look.dirText || ""} emptyText="No direction set yet." />
        <DocBlock key={p.name + ":mem"} p={p} file="memory.md" title="Memory" text={look.memory || ""} emptyText="No memory notes yet." />
        <section><SecH title="Work log" /><LogForm p={p} /><LogList log={look.log || []} /></section>
      </div>
      <section class="min-w-0"><SecH title="Structure map" /><StructureMap map={look.map} /></section>
    </div>
  );
}

function Sessions({ name }: { name: string }) {
  const list = recentSessions.value.filter((s) => s.project === name);
  if (!list.length) return <Empty title="No recent sessions">Agent sessions for {name} from the last 24 hours appear here.</Empty>;
  return <div class="flex flex-col gap-3 p-4">{list.map((s) => <SessionCard s={s} showProject={false} />)}</div>;
}
