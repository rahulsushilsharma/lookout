// Side panel for the selected board card: an agent, a subagent, a task, a project, a group, or the Needs you queue.
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { act, copyBrief, copyPath } from "./api";
import { elapsed, fmtDur, PILL, StatusPill, Tile } from "./card";
import { Sheet, SheetContent, SheetTitle } from "./components/ui/sheet";
import { buildNeeds, NEED_LABEL, type Need } from "./needs";
import { go } from "./router";
import { editingDoc, now, projects, selected, sessions } from "./store";
import { launch, showTab, termTabs, termUp } from "./term";
import { AddTask, Labels, TaskActions, TaskRow } from "./tasks";
import type { TNode } from "./tree";
import type { LogEntry, Project, Session } from "./types";
import { Ago, Avatar, Chip, Empty, IC, Icon, Md, MdInline, PropRow, SecH } from "./ui";
import { ctxLimit, fmtK, hasAhead, parseAction, remoteURL, type ActionKind } from "./util";

const mq = typeof matchMedia !== "undefined" ? matchMedia("(min-width: 1024px)") : null;
const wide = signal(!!mq?.matches);
mq?.addEventListener("change", (e) => (wide.value = e.matches));

const find = (k: string, n: TNode): TNode | undefined => (n.key === k ? n : n.children.map((c) => find(k, c)).find(Boolean));

// Desktop: a column beside the board, so the tree stays in view. Below 1024px: a sheet from the right.
export function SidePanel({ tree }: { tree: TNode }) {
  const n = selected.value ? find(selected.value, tree) : undefined;
  if (!n) return null;
  const close = () => {
    const key = selected.value;
    selected.value = "";
    document.querySelector<HTMLElement>(`li[data-key="${CSS.escape(key)}"]`)?.focus();
  };
  const body = (
    <div class="flex h-full min-h-0 flex-col">
      <header class="flex shrink-0 items-start gap-2.5 border-b border-line px-4 py-3">
        <Tile n={n} size={30} />
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2"><h2 class="truncate text-[15px] font-semibold">{n.key === "root" ? "Needs you" : n.kind === "root" ? "Needs you: " + n.title : n.title}</h2>{n.kind !== "root" && <StatusPill n={n} />}</div>
          {n.meta && n.kind !== "root" && <p class="truncate text-[12px] text-muted">{n.meta}</p>}
        </div>
        <button class="btn btn-icon btn-sm border-transparent" onClick={close} aria-label="Close details"><Icon d={IC.x} /></button>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {n.kind === "session" ? <SessionPanel n={n} />
          : n.kind === "sub" ? <SubPanel n={n} />
          : n.kind === "task" ? <TaskPanel n={n} />
          : n.kind === "project" ? <ProjectPanel n={n} zoomed={tree.kind === "project"} />
          : n.kind === "root" ? <NeedsPanel project={n.key === "root" ? undefined : n.title} />
          : <GroupPanel n={n} />}
      </div>
    </div>
  );
  if (wide.value) return <aside aria-label="Details" class="flex w-[420px] shrink-0 flex-col border-l border-line bg-panel">{body}</aside>;
  return (
    <Sheet open onOpenChange={(v) => { if (!v) close(); }}>
      <SheetContent className="right-0 left-auto w-[min(440px,94vw)] bg-panel">
        <SheetTitle className="sr-only">{n.title}</SheetTitle>
        <div class="flex w-full flex-col">{body}</div>
      </SheetContent>
    </Sheet>
  );
}

const Sec = ({ title, right, children }: { title: ComponentChildren; right?: ComponentChildren; children: ComponentChildren }) => <section class="mb-6"><SecH title={title} right={right} />{children}</section>;

// A child node as one clickable line, so the panel can walk the tree.
function NodeLink({ n }: { n: TNode }) {
  return (
    <button class="flex w-full items-center gap-2 rounded-md border border-line px-2.5 py-2 text-left hover:bg-hover" onClick={() => (selected.value = n.key)}>
      <Tile n={n} size={20} /><span class="font-medium">{n.title}</span>
      <span class="min-w-0 flex-1 truncate text-[12px] text-muted">{n.text}</span>
      <span class="spill shrink-0 bg-sunk text-muted">{PILL[n.status][0]}</span>
    </button>
  );
}

const STEP_ICON: Record<ActionKind, string> = { edit: IC.edit, run: IC.term, read: IC.file, reply: "M4 5h16v11H8l-4 4z", "": IC.circle };

// Tool Call rows: one line each, newest first; a row opens to the full text.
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

const tabOf = (s: Session) => termTabs.value.find((t) => t.agentId === s.id);
function AgentActions({ s }: { s: Session }) {
  const tab = tabOf(s);
  if (tab) return <button class="btn btn-sm btn-primary" onClick={() => showTab(tab.id)}><Icon d={IC.term} size={12} />Go to its terminal</button>;
  if (termUp.value) return <button class="btn btn-sm" onClick={() => launch(s.project, s.agent === "claude" ? "claude" : "shell")}><Icon d={IC.term} size={12} />Open terminal</button>;
  return null;
}

function SessionPanel({ n }: { n: TNode }) {
  const s = n.session!;
  const tok = s.tokens || {};
  return (
    <>
      {n.why && <div class="mb-4 flex items-center gap-2 rounded-md border border-warn-line bg-warn-soft px-3 py-2 text-warn"><span class="flex-1">@{s.agent} {n.why}</span><AgentActions s={s} /></div>}
      {s.prompt && <p class="mb-4 text-[13.5px] text-ink">“{s.prompt}”</p>}
      <div class="mb-5">
        <PropRow icon={IC.grid} k="Project"><button class="text-accent hover:underline" onClick={() => go({ view: "board", name: s.project })}>{s.project}</button></PropRow>
        {s.model && <PropRow icon={IC.bot} k="Model"><span class="mono">{s.model}</span></PropRow>}
        <PropRow icon={IC.flag} k="Tokens">{fmtK((tok.in || 0) + (tok.cacheRead || 0) + (tok.cacheWrite || 0))} in · {fmtK(tok.out)} out</PropRow>
        <CtxBar s={s} />
        <PropRow icon={IC.cal} k="Last step"><Ago ms={s.last} suffix /></PropRow>
        {!n.why && <div class="pt-2"><AgentActions s={s} /></div>}
      </div>
      {n.children.length > 0 && <Sec title={`Subagents · ${n.children.length}`}><div class="flex flex-col gap-1.5">{n.children.map((c) => <NodeLink n={c} />)}</div></Sec>}
      <Sec title={`Recent steps · ${(s.actions || []).length}`}><Steps s={s} /></Sec>
      {(s.files || []).length > 0 && <Sec title="Files changed"><ul class="mono flex flex-col gap-1 text-[12px] text-ink-2">{(s.files || []).map((f) => <li class="truncate" title={f}>{f}</li>)}</ul></Sec>}
    </>
  );
}

function SubPanel({ n }: { n: TNode }) {
  const u = n.sub!, s = n.session!;
  return (
    <>
      {u.desc && <p class="mb-4 text-[13.5px] text-ink">{u.desc}</p>}
      <div class="mb-5">
        <PropRow icon={IC.user} k="Started by"><button class="text-accent hover:underline" onClick={() => (selected.value = "s:" + s.id)}>@{s.agent} · {s.prompt ? s.prompt.slice(0, 40) : s.id.slice(0, 8)}</button></PropRow>
        {u.type && <PropRow icon={IC.bot} k="Type">{u.type}</PropRow>}
        {u.model && <PropRow icon={IC.bot} k="Model"><span class="mono">{u.model}</span></PropRow>}
        <PropRow icon={IC.flag} k="Tokens">{fmtK(n.tokens)}</PropRow>
        {u.start > 0 && <PropRow icon={IC.cal} k="Ran">{elapsed(n) || fmtDur(0)} · started <Ago ms={u.start} suffix /></PropRow>}
        {u.act && <PropRow icon={IC.term} k="Last step"><span class="mono text-[12px]">{u.act}</span></PropRow>}
      </div>
      <p class="text-[12px] text-muted">Its steps also appear, marked ↳, in the parent session's steps.</p>
    </>
  );
}

function TaskPanel({ n }: { n: TNode }) {
  const t = n.task!;
  return (
    <>
      <MdInline src={t.title} class="mb-4 block text-[14px] text-ink" />
      <div class="mb-5">
        <PropRow icon={IC.user} k="Owner"><span class="flex items-center gap-1.5"><Avatar agent={t.owner} size={18} />{t.owner ? "@" + t.owner : "No owner"}</span></PropRow>
        <PropRow icon={IC.grid} k="Project"><button class="text-accent hover:underline" onClick={() => go({ view: "board", name: t.project })}>{t.project}</button></PropRow>
        {(t.labels || []).length > 0 && <PropRow icon={IC.flag} k="Labels"><span class="flex flex-wrap gap-1"><Labels t={t} /></span></PropRow>}
        {t.date && <PropRow icon={IC.cal} k="Date"><span class="mono">{t.date}</span></PropRow>}
        {t.stale && <PropRow icon={IC.flag} k="Stale"><Chip tone="bad">No log line in 3 days</Chip></PropRow>}
        <div class="pt-2"><TaskActions t={t} /></div>
      </div>
      <Sec title={`Agents · ${n.children.length}`}>
        {n.children.length ? <div class="flex flex-col gap-1.5">{n.children.map((c) => <NodeLink n={c} />)}</div> : <p class="text-muted">No session has claimed it in the last 24 hours. Agents claim with <code class="mono">lookout task start {t.id}</code>.</p>}
      </Sec>
    </>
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

function ProjectPanel({ n, zoomed }: { n: TNode; zoomed: boolean }) {
  const p = projects.value.find((x) => x.name === n.title);
  if (!p) return null;
  const look = p.look;
  const url = remoteURL(p.remote);
  const doing = n.children.filter((c) => c.kind === "task" || c.kind === "session");
  const open = (look?.open || []).map((t) => ({ ...t, project: p.name, status: "open" as const, stale: false }));
  return (
    <>
      <div class="mb-5 flex flex-wrap gap-1.5">
        {!zoomed && <button class="btn btn-sm btn-primary" onClick={() => go({ view: "board", name: p.name })}>Zoom in</button>}
        {termUp.value && (["shell", "claude", "agy"] as const).map((k) => <button class="btn btn-sm" onClick={() => launch(p.name, k)}><Icon d={IC.term} size={12} />{k === "shell" ? "Terminal" : k[0]!.toUpperCase() + k.slice(1)}</button>)}
        {look && <button class="btn btn-sm" onClick={() => copyBrief(p.name, false)} title="Copy the agent brief"><Icon d={IC.copy} size={12} />Brief</button>}
        <button class="btn btn-sm" onClick={() => copyPath(p.name)} title="Copy path"><Icon d={IC.copy} size={12} />Path</button>
      </div>
      {p.desc && <p class="mb-5 text-ink-2"><MdInline src={p.desc.replace(/^>\s*/, "")} /></p>}
      {!look ? <div class="mb-6"><NoLookout p={p} /></div> : <>
        <DocBlock key={p.name + ":dir"} p={p} file="direction.md" title="Direction" text={look.dirText || ""} emptyText="No direction set yet." />
        {doing.length > 0 && <Sec title={`In progress · ${doing.length}`}><div class="flex flex-col gap-1.5">{doing.map((c) => <NodeLink n={c} />)}</div></Sec>}
        <Sec title={`Open · ${open.length}`}>
          <div class="mb-2"><AddTask project={p.name} /></div>
          {open.length > 0 && <div class="overflow-hidden rounded-md border border-line">{open.map((t) => <TaskRow t={t} />)}</div>}
        </Sec>
        <DocBlock key={p.name + ":mem"} p={p} file="memory.md" title="Memory" text={look.memory || ""} emptyText="No memory notes yet." />
        <Sec title="Work log"><LogForm p={p} /><LogList log={look.log || []} /></Sec>
      </>}
      <Sec title="Repository">
        <PropRow icon={IC.flag} k="Bucket">{p.bucket}</PropRow>
        <PropRow icon={IC.branch} k="Branch"><span class="mono">{p.git ? p.branch || "—" : "not a git repo"}</span></PropRow>
        {p.git && <PropRow icon={IC.edit} k="Changes">{p.dirty > 0 ? <Chip tone="warn">{p.dirty} uncommitted</Chip> : "Clean"}</PropRow>}
        {p.git && <PropRow icon={IC.up} k="Unpushed">{hasAhead(p) ? <Chip tone="accent">{p.ahead === "?" ? "no upstream" : p.ahead + " commits"}</Chip> : "None"}</PropRow>}
        {p.remote && p.remote !== "none" && <PropRow icon={IC.ext} k="Remote">{url ? <a class="block truncate text-accent underline" href={url} target="_blank" rel="noopener" title={p.remote}>{p.remote.replace(/^.*[:/]([^/:]+\/[^/]+?)(\.git)?$/, "$1")}</a> : <span class="mono">{p.remote}</span>}</PropRow>}
        {(p.stack || []).length > 0 && <PropRow icon={IC.file} k="Stack"><span class="flex flex-wrap gap-1">{(p.stack || []).map((s) => <Chip>{s}</Chip>)}</span></PropRow>}
        {(p.commits || []).length > 0 && <ul class="mt-2 flex flex-col gap-1 text-[12px]">{(p.commits || []).slice(0, 6).map((c) => <li class="truncate text-ink-2" title={c}>{c}</li>)}</ul>}
      </Sec>
      {look?.map && <details class="mb-6"><summary class="cursor-pointer font-semibold">Structure map</summary><div class="mt-2"><StructureMap map={look.map} /></div></details>}
    </>
  );
}

function GroupPanel({ n }: { n: TNode }) {
  if (n.key.startsWith("o:")) {
    return (
      <>
        <div class="mb-3"><AddTask project={n.project} /></div>
        <div class="overflow-hidden rounded-md border border-line">{n.children.map((c) => <TaskRow t={c.task!} />)}</div>
      </>
    );
  }
  return <div class="flex flex-col gap-1.5">{n.children.map((c) => <NodeLink n={c} />)}</div>;
}

function NeedAction({ x }: { x: Need }) {
  const t = { project: x.project, id: x.taskId || 0 };
  if (x.tabId) return <button class="btn btn-sm btn-primary" onClick={() => showTab(x.tabId!)}>Go to terminal</button>;
  if (x.session) return <button class="btn btn-sm" onClick={() => { go({ view: "board", name: x.project }); selected.value = "s:" + x.session!.id; }}>View agent</button>;
  if (x.kind === "stale") return <span class="flex gap-1"><button class="btn btn-sm" onClick={() => act("/api/tasks/reopen", t, `Moved T${t.id} to Open`)}>Unclaim</button><button class="btn btn-sm btn-ok" onClick={() => act("/api/tasks/done", t, `Completed T${t.id}`)}>Done</button></span>;
  if (x.kind === "unclaimed") return <button class="btn btn-sm" onClick={() => { go({ view: "board", name: x.project }); selected.value = `t:${x.project}:${x.taskId}`; }}>View task</button>;
  return termUp.value ? <button class="btn btn-sm" onClick={() => launch(x.project, "shell")}>Open terminal</button> : <button class="btn btn-sm" onClick={() => { go({ view: "board", name: x.project }); selected.value = "p:" + x.project; }}>View project</button>;
}

// The Decision Inbox: everything that waits on a human, with one action each.
export function NeedsPanel({ project }: { project?: string }) {
  const list = buildNeeds(projects.value, sessions.value.values(), now.value, termTabs.value).filter((x) => !project || x.project === project);
  if (!list.length) return <Empty title="All caught up">No waiting or quiet agents, stale tasks, unpushed commits or uncommitted changes.</Empty>;
  return (
    <ul class="flex flex-col gap-2">
      {list.map((x) => (
        <li class="rounded-md border border-line px-3 py-2.5">
          <div class="flex items-center gap-2 text-[11.5px] text-muted"><span class="mono truncate">{x.project}{x.taskId ? " T" + x.taskId : ""}</span><span class="ml-auto shrink-0">{NEED_LABEL[x.kind]} · <Ago ms={x.at} suffix /></span></div>
          <p class="mt-1 font-medium">{x.title}</p>
          {x.detail && <p class="mono mt-0.5 truncate text-[11.5px] text-muted" title={x.detail}>{x.detail}</p>}
          <div class="mt-2"><NeedAction x={x} /></div>
        </li>
      ))}
    </ul>
  );
}
