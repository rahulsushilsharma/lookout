// One project on one page: its terminals, agents, tasks and direction, with repository facts and notes beside them.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { act, copyBrief, copyPath } from "../api";
import { href } from "../router";
import { editingDoc, flatTasks, now, projects, sessions } from "../store";
import { projectRows, sessionStatus, taskStatus } from "../status";
import { AddTask, TaskRow } from "../tasks";
import { launch, showTab, termTabs, termUp } from "../term";
import type { FlatTask, LogEntry, Project, Session } from "../types";
import { Ago, Avatar, Chip, Empty, GitBadge, IC, Icon, Md, MdInline, ProjIcon, PropRow, SecH, StatusChip } from "../ui";
import { ctxLimit, fmtK, parseAction, remoteURL, type ActionKind } from "../util";
import { ProjectTerminals } from "./terms";

const Sec = ({ title, right, children }: { title: ComponentChildren; right?: ComponentChildren; children: ComponentChildren }) => <section><SecH title={title} right={right} />{children}</section>;

export function ProjectView({ name, session }: { name: string; session?: string }) {
  const row = projectRows(projects.value, [...sessions.value.values()], now.value, termTabs.value).find((r) => r.name === name);
  if (!row) return projects.value.length ? <Empty title="Project not found">It may have been moved or renamed. <a class="text-accent underline" href="#projects">All projects</a></Empty> : <p class="p-6 text-muted">Connecting…</p>;
  const p = row.p;
  return (
    <div class="mx-auto w-full max-w-[1200px] px-4 py-5">
      <header class="mb-5 flex flex-wrap items-center gap-2.5">
        <a href="#projects" class="text-muted hover:text-ink">Projects</a><span class="text-muted" aria-hidden="true">/</span>
        {p && <ProjIcon p={p} size={22} />}
        <h1 class="text-[18px] font-semibold">{name}</h1>
        {row.status && <StatusChip s={row.status} />}
        {p && <GitBadge p={p} />}
        {p && (
          <div class="ml-auto flex flex-wrap gap-1.5">
            {termUp.value && ([["claude", "Claude"], ["agy", "Agy"], ["shell", "Shell"]] as const).map(([k, l]) => <button class="btn btn-sm" title={`Open ${l} in a new terminal`} onClick={() => launch(name, k)}><Icon d={IC.term} size={12} />{l}</button>)}
            {p.look && <button class="btn btn-sm" onClick={() => copyBrief(name, false)}><Icon d={IC.copy} size={12} />Copy brief</button>}
            <button class="btn btn-sm" onClick={() => copyPath(name)}><Icon d={IC.copy} size={12} />Copy path</button>
          </div>
        )}
      </header>
      <div class={"grid gap-7 " + (p ? "lg:grid-cols-[minmax(0,1fr)_340px]" : "")}>
        <div class="flex min-w-0 flex-col gap-7">
          <ProjectTerminals name={name} />
          <Agents name={name} list={row.sessions} open={session} />
          {p && (p.look ? <><Tasks p={p} sessions={row.sessions} /><DocBlock p={p} file="direction.md" title="Direction" text={p.look.dirText || ""} emptyText="No direction set yet." /></> : <NoLookout p={p} />)}
        </div>
        {p && <Aside p={p} />}
      </div>
    </div>
  );
}

function Agents({ name, list, open }: { name: string; list: Session[]; open?: string }) {
  const ended = list.filter((s) => sessionStatus(s, now.value, termTabs.value) === "ended");
  const live = list.filter((s) => !ended.includes(s));
  const rows = (xs: Session[]) => <ul class="overflow-hidden rounded-md border border-line">{xs.map((s) => <AgentRow key={s.id} name={name} s={s} open={s.id === open} />)}</ul>;
  return (
    <Sec title={`Agents · ${live.length}`}>
      {live.length ? rows(live) : <p class="text-muted">No agent is running here.</p>}
      {ended.length > 0 && <details class="mt-2" open={ended.some((s) => s.id === open)}><summary class="cursor-pointer py-1 text-muted">{ended.length} ended in the last 24 hours</summary><div class="mt-1">{rows(ended)}</div></details>}
    </Sec>
  );
}

// The open session is in the URL, so Back closes it and a link reopens it.
function AgentRow({ name, s, open }: { name: string; s: Session; open: boolean }) {
  return (
    <li class="border-b border-row last:border-0">
      <a href={href({ view: "project", name, session: open ? undefined : s.id })} aria-expanded={open} class="flex min-h-10 items-center gap-2.5 px-3.5 py-2 hover:bg-sunk">
        <Avatar agent={s.agent} size={20} /><span class="font-medium">@{s.agent}</span>
        <StatusChip s={sessionStatus(s, now.value, termTabs.value)} />
        {s.task ? <span class="mono text-[12px] text-muted" title="Last task it claimed">T{s.task}</span> : null}
        <span class="min-w-0 flex-1 truncate text-ink-2">{s.prompt}</span>
        <span class="shrink-0 text-[12px] text-muted"><Ago ms={s.last} suffix /></span>
        <Icon d={IC.chevron} size={12} class={"text-muted " + (open ? "rotate-180" : "")} />
      </a>
      {open && <SessionDetail s={s} />}
    </li>
  );
}

function SessionDetail({ s }: { s: Session }) {
  const tok = s.tokens || {};
  const tab = termTabs.value.find((t) => t.agentId === s.id);
  return (
    <div class="flex flex-col gap-4 border-t border-row bg-sunk px-3.5 py-3">
      <div>
        {tab && <button class="btn btn-sm mb-2" onClick={() => showTab(tab.id)}><Icon d={IC.term} size={12} />Go to its terminal</button>}
        {s.model && <PropRow icon={IC.bot} k="Model"><span class="mono">{s.model}</span></PropRow>}
        <PropRow icon={IC.flag} k="Tokens">{fmtK((tok.in || 0) + (tok.cacheRead || 0) + (tok.cacheWrite || 0))} in · {fmtK(tok.out)} out</PropRow>
        <CtxBar s={s} />
      </div>
      {(s.subs || []).length > 0 && (
        <Sec title={`Subagents · ${s.subs!.length}`}>
          <ul class="flex flex-col gap-1">{s.subs!.map((u) => <li class="flex gap-2"><span class="shrink-0 font-medium">{u.type || "Subagent"}</span><span class="min-w-0 flex-1 truncate text-ink-2" title={u.desc}>{u.desc}</span><span class="shrink-0 text-muted">{fmtK((u.tokens.in || 0) + (u.tokens.out || 0) + (u.tokens.cacheRead || 0) + (u.tokens.cacheWrite || 0))} tok · {u.done ? "done" : <Ago ms={u.last} suffix />}</span></li>)}</ul>
        </Sec>
      )}
      <Sec title="Recent steps"><Steps s={s} /></Sec>
      {(s.files || []).length > 0 && <Sec title="Files changed"><ul class="mono flex flex-col gap-1 text-[12px] text-ink-2">{(s.files || []).map((f) => <li class="truncate" title={f}>{f}</li>)}</ul></Sec>}
    </div>
  );
}

function Tasks({ p, sessions }: { p: Project; sessions: Session[] }) {
  const all = flatTasks([p]);
  const of = (st: FlatTask["status"]) => all.filter((t) => t.status === st);
  const doing = of("doing"), open = of("open"), done = of("done").reverse();
  const box = "overflow-hidden rounded-md border border-line";
  return (
    <Sec title={`Tasks · ${doing.length} doing, ${open.length} open`}>
      <div class="mb-2"><AddTask project={p.name} /></div>
      {doing.length + open.length > 0 && <div class={box}>{doing.map((t) => <TaskRow t={t} live={taskStatus(t.id, sessions, now.value, termTabs.value)} />)}{open.map((t) => <TaskRow t={t} />)}</div>}
      {done.length > 0 && <details class="mt-2"><summary class="cursor-pointer py-1 text-muted">{done.length} done</summary><div class={"mt-1 " + box}>{done.map((t) => <TaskRow t={t} />)}</div></details>}
    </Sec>
  );
}

function Aside({ p }: { p: Project }) {
  const look = p.look, url = remoteURL(p.remote);
  return (
    <aside class="flex min-w-0 flex-col gap-7">
      <Sec title="Repository">
        {p.desc && <p class="mb-2 text-ink-2"><MdInline src={p.desc.replace(/^>\s*/, "")} /></p>}
        <PropRow icon={IC.branch} k="Branch"><span class="mono">{p.git ? p.branch || "–" : "not a git repo"}</span></PropRow>
        {p.remote && p.remote !== "none" && <PropRow icon={IC.ext} k="Remote">{url ? <a class="block truncate text-accent underline" href={url} target="_blank" rel="noopener" title={p.remote}>{p.remote.replace(/^.*[:/]([^/:]+\/[^/]+?)(\.git)?$/, "$1")}</a> : <span class="mono">{p.remote}</span>}</PropRow>}
        {(p.stack || []).length > 0 && <PropRow icon={IC.file} k="Stack"><span class="flex flex-wrap gap-1">{(p.stack || []).map((s) => <Chip>{s}</Chip>)}</span></PropRow>}
        {(p.commits || []).length > 0 && <ul class="mt-2 flex flex-col gap-1 text-[12px]">{(p.commits || []).slice(0, 6).map((c) => <li class="truncate text-ink-2" title={c}>{c}</li>)}</ul>}
      </Sec>
      {look && <>
        <DocBlock p={p} file="memory.md" title="Memory" text={look.memory || ""} emptyText="No memory notes yet." />
        <Sec title="Work log"><LogForm p={p} /><LogList log={look.log || []} /></Sec>
        {look.map && <details><summary class="cursor-pointer font-semibold">Structure map</summary><div class="mt-2"><StructureMap map={look.map} /></div></details>}
      </>}
    </aside>
  );
}

const STEP_ICON: Record<ActionKind, string> = { edit: IC.edit, run: IC.term, read: IC.file, reply: "M4 5h16v11H8l-4 4z", "": IC.circle };

// Tool call rows: one line each, newest first; a row opens to the full text.
function Steps({ s }: { s: Session }) {
  const acts = (s.actions || []).slice().reverse();
  if (!acts.length) return <p class="text-muted">No steps yet.</p>;
  return (
    <ul class="flex flex-col gap-1.5">
      {acts.map((a) => {
        const p = parseAction(a.a);
        return (
          <li>
            <details class="group rounded-md border border-line bg-panel open:bg-sunk">
              <summary class="flex cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 text-[12px]">
                <Icon d={STEP_ICON[p.kind]} size={13} class="text-muted" />
                {p.sub && <span class="text-muted" title="Subagent step">↳</span>}
                {p.tag && <span class="mono shrink-0 font-medium">{p.tag}</span>}
                <span class="mono min-w-0 flex-1 truncate text-ink-2">{p.body}</span>
                <span class="shrink-0 text-muted">{a.t ? <Ago ms={a.t} /> : ""}</span>
                <Icon d={IC.chevron} size={12} class="text-muted group-open:rotate-180" />
              </summary>
              <p class="mono border-t border-line px-2.5 py-2 text-[12px] [overflow-wrap:anywhere] whitespace-pre-wrap text-ink-2">{p.body || a.a}</p>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

function CtxBar({ s }: { s: Session }) {
  if (!s.ctx) return null;
  const max = ctxLimit(s.model, s.ctx);
  if (!max) return <PropRow icon={IC.doc} k="Context">{fmtK(s.ctx)} tokens</PropRow>;
  const pct = Math.min(100, Math.round((s.ctx / max) * 100));
  const text = `${pct}% of the context window: ${fmtK(s.ctx)} of ${fmtK(max)} tokens`;
  return (
    <PropRow icon={IC.doc} k="Context">
      <span class="flex flex-col gap-1" title={text}>
        <span class="text-[12px]">{fmtK(s.ctx)} / {fmtK(max)} · {pct}%</span>
        <span role="img" aria-label={text} class="h-1.5 overflow-hidden rounded-full bg-line"><span class="block h-full" style={{ width: pct + "%", background: pct >= 80 ? "var(--color-dot-warn)" : "var(--color-accent)" }} /></span>
      </span>
    </PropRow>
  );
}

function NoLookout({ p }: { p: Project }) {
  return (
    <div class="rounded-md border border-line px-4 py-3 text-ink-2">
      No <code class="mono">.lookout/</code> here yet. It adds a task list, direction, memory and a work log that agents read.
      <span class="mt-3 block"><button class="btn btn-sm btn-primary" onClick={() => act("/api/init", { project: p.name }, "Initialized .lookout/")}>Initialize .lookout/</button></span>
    </div>
  );
}

function DocBlock({ p, file, title, text, emptyText }: { p: Project; file: string; title: string; text: string; emptyText: string }) {
  const [draft, setDraft] = useState(text);
  const editing = editingDoc.value === p.name + "/" + file;
  const save = async () => { if (await act("/api/doc", { project: p.name, file, content: draft }, "Saved " + file)) editingDoc.value = null; };
  return (
    <Sec title={title} right={!editing && <button class="btn btn-sm" onClick={() => { setDraft(text); editingDoc.value = p.name + "/" + file; }}><Icon d={IC.edit} size={12} />Edit</button>}>
      {editing ? (
        <div class="flex flex-col gap-2">
          <textarea autoFocus class="field mono h-auto min-h-[200px] resize-y py-2 text-[12.5px] leading-relaxed" value={draft} onInput={(e) => setDraft(e.currentTarget.value)} aria-label={title}
            onKeyDown={(e) => { if (e.key === "s" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } if (e.key === "Escape") { e.stopPropagation(); editingDoc.value = null; } }} />
          <div class="flex justify-end gap-2"><button class="btn btn-sm" onClick={() => (editingDoc.value = null)}>Cancel</button><button class="btn btn-sm btn-primary" onClick={save}>Save</button></div>
        </div>
      ) : text.trim() ? <Md src={text} class="rounded-md border border-line px-3.5 py-2.5 text-ink-2" /> : <p class="text-muted">{emptyText}</p>}
    </Sec>
  );
}

function LogList({ log }: { log: LogEntry[] }) {
  if (!log.length) return <p class="text-muted">No log entries yet.</p>;
  return (
    <ol class="flex flex-col">
      {log.slice(-12).reverse().map((l) => (
        <li class="flex gap-2.5 border-b border-row py-2 last:border-0">
          <Avatar agent={l.agent} size={18} />
          <div class="min-w-0 flex-1">
            <div class="text-[11.5px] text-muted"><span class="mono">{l.date}{l.time ? " " + l.time : ""}</span>{l.agent && <> · @{l.agent}</>}{l.task ? <> · <span class="mono">T{l.task}</span></> : null}</div>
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

function StructureMap({ map }: { map: string }) {
  const [q, setQ] = useState("");
  const lines = map.split("\n").filter((l) => l && !l.startsWith("## "));
  const files = lines.filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
  const shown = q ? files.filter((f) => f.toLowerCase().includes(q.trim().toLowerCase())) : files;
  return (
    <div class="overflow-hidden rounded-md border border-line">
      <div class="mono border-b border-line bg-sunk px-3 py-2 text-[11.5px] text-ink-2">{lines.filter((l) => !l.startsWith("- ")).join(" · ")}</div>
      <input class="w-full border-b border-line bg-transparent px-3 py-2 outline-none" type="search" placeholder="Filter files and symbols" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Filter files and symbols" />
      <ul class="max-h-80 overflow-y-auto">
        {shown.map((f) => {
          const [left = "", right] = f.split(/:\s(.+)/);
          return <li class="border-b border-row px-3 py-1.5 last:border-0"><div class="mono text-[12px] font-semibold">{left}</div>{right && <div class="mono text-[11.5px] text-ink-2">{right}</div>}</li>;
        })}
        {!shown.length && <li class="px-3 py-2 text-muted">No matching files.</li>}
      </ul>
    </div>
  );
}
