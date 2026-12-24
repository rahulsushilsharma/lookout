// Cross-project views: Needs you, All tasks, Agents, Terminals, Scene.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { act } from "../api";
import { NEED_LABEL, buildNeeds, waitingFor, type Need } from "../needs";
import { go, href, openProject } from "../router";
import { allTasks, knownOwners, now, projects, recentSessions, sessions, sessionsLoaded } from "../store";
import { closeTab, connectTermd, focusTab, launch, refit, setDocked, showTab, termBusy, termConfigured, termCur, termHost, termTabs, termUp, termURL, xtermLoaded } from "../term";
import { mountScene, type SceneHandle } from "../scene";
import { currentTheme } from "../shell";
import type { Session, TaskStatus } from "../types";
import { Ago, Avatar, Chip, Empty, IC, Icon, MdInline, ProjIcon, PropRow, SecH, type Tone } from "../ui";
import { ctxLimit, fmtK, sessState } from "../util";
import { AddTask, OwnerSelect, taskMatches } from "../tasks";
import { Page, Pills, SessionCard } from "./common";
import { TaskGroup } from "./project";

const NEED_TONE: Record<Need["kind"], Tone> = { waiting: "bad", agent: "warn", stale: "bad", git: "accent", unclaimed: "idle" };

// List on the left, the selected item's detail and actions on the right (Plane's Intake).
export function NeedsView() {
  const list = useMemo(() => buildNeeds(projects.value, sessions.value.values(), now.value, termTabs.value), [projects.value, sessions.value, now.value, termTabs.value]);
  const [sel, setSel] = useState("");
  const cur = list.find((n) => n.key === sel) || list[0];
  const byProject = new Map(projects.value.map((p) => [p.name, p]));
  return (
    <Page icon={IC.inbox} title="Needs you" meta={list.length ? `${list.length} open` : ""}>
      {!list.length || !cur ? <Empty title="Nothing needs you">No waiting or quiet agents, stale tasks, unpushed commits or uncommitted changes.</Empty> : (
        <div class="flex h-full flex-wrap">
          <ul class="min-w-0 flex-[1_1_320px] overflow-y-auto border-line md:max-w-[400px] md:border-r" aria-label="Items">
            {list.map((n) => {
              const p = byProject.get(n.project);
              const on = n.key === cur.key;
              return (
                <li>
                  <button aria-current={on ? "true" : undefined} onClick={() => setSel(n.key)} class={"flex w-full gap-2.5 border-b border-row px-4 py-2.5 text-left " + (on ? "bg-accent-soft" : "hover:bg-sunk")}>
                    {n.session ? <Avatar agent={n.session.agent} size={20} /> : p ? <ProjIcon p={p} size={20} /> : null}
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="flex items-center justify-between gap-2 text-[11px] text-muted"><span class="mono truncate">{n.project}{n.taskId ? " T" + n.taskId : ""}</span><Chip tone={NEED_TONE[n.kind]}>{NEED_LABEL[n.kind]}</Chip></span>
                      <span class="truncate font-medium">{n.title}</span>
                      <span class="text-[12px] text-muted"><Ago ms={n.at} suffix /></span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <NeedDetail n={cur} />
        </div>
      )}
    </Page>
  );
}

function NeedDetail({ n }: { n: Need }) {
  const p = projects.value.find((x) => x.name === n.project);
  const acts = (n.session?.actions || []).slice(-6).reverse();
  const log = (p?.look?.log || []).slice(-5).reverse();
  return (
    <section class="min-w-0 flex-[999_1_420px] overflow-y-auto">
      <div class="flex flex-wrap items-center gap-2 border-b border-row px-5 py-2.5">
        <a class="mono text-muted hover:underline" href={href({ view: "project", name: n.project, tab: "overview" })}>{n.project}</a>
        <Chip tone={NEED_TONE[n.kind]}>{NEED_LABEL[n.kind]}</Chip>
        <span class="text-[12px] text-muted"><Ago ms={n.at} suffix /></span>
        <span class="ml-auto"><NeedAction n={n} /></span>
      </div>
      <div class="flex max-w-[720px] flex-col gap-5 p-5">
        <h2 class="text-[18px] font-semibold">{n.title}</h2>
        {n.kind === "agent" && n.detail && <div class="mono rounded-lg bg-term px-3.5 py-3 text-[12px] text-term-ink">{n.detail}</div>}
        <div>
          <SecH title="Properties" />
          {n.session && <PropRow icon={IC.bot} k="Agent"><span class="flex items-center gap-1.5"><Avatar agent={n.session.agent} size={18} />{n.session.agent}</span></PropRow>}
          {n.taskId ? <PropRow icon={IC.list} k="Task"><span class="mono">T{n.taskId}</span></PropRow> : null}
          {p?.git && <PropRow icon={IC.branch} k="Branch"><span class="mono">{p.branch || "—"}</span></PropRow>}
          {n.kind !== "agent" && n.detail && n.detail !== p?.branch && <PropRow icon={IC.flag} k="Detail">{n.detail}</PropRow>}
          {n.session?.ctx ? <PropRow icon={IC.doc} k="Context">{fmtK(n.session.ctx)} tokens</PropRow> : null}
        </div>
        {(acts.length > 0 || log.length > 0) && (
          <div class="border-t border-row pt-4">
            <SecH title="Activity" />
            <ul class="flex flex-col gap-1.5 text-ink-2">
              {acts.length ? acts.map((x) => <li class="mono truncate text-[12px]" title={x.a}>{x.a}</li>)
                : log.map((l) => <li><span class="mono text-[11px] text-muted">{l.date} {l.time}</span> {l.agent && <strong>@{l.agent}</strong>} <MdInline src={l.text} /></li>)}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

function NeedAction({ n }: { n: Need }) {
  const t = { project: n.project, id: n.taskId || 0 };
  if (n.tabId) return <button class="btn btn-sm btn-primary" onClick={() => showTab(n.tabId!)}>Go to terminal</button>;
  if (n.kind === "agent") return termUp.value ? <button class="btn btn-sm btn-primary" onClick={() => launch(n.project, n.session?.agent === "claude" ? "claude" : "shell")}>Open terminal</button> : <button class="btn btn-sm" onClick={() => go({ view: "agents" })}>View agent</button>;
  if (n.kind === "stale") return <span class="flex gap-1"><button class="btn btn-sm" onClick={() => act("/api/tasks/reopen", t, `Moved T${t.id} to Open`)}>Unclaim</button><button class="btn btn-sm btn-ok" onClick={() => act("/api/tasks/done", t, `Completed T${t.id}`)}>Done</button></span>;
  if (n.kind === "unclaimed") return <button class="btn btn-sm" onClick={() => openProject(n.project, "tasks")}>Open board</button>;
  return termUp.value ? <button class="btn btn-sm btn-primary" onClick={() => launch(n.project, "shell")}>Open terminal</button> : <button class="btn btn-sm" onClick={() => openProject(n.project)}>Open project</button>;
}

type SF = "active" | TaskStatus | "all";
export function TasksView() {
  const [st, setSt] = useState<SF>("active");
  const [owner, setOwner] = useState("");
  const [q, setQ] = useState("");
  const tasks = allTasks.value.filter((t) => (st === "all" || (st === "active" ? t.status !== "done" : t.status === st)) && taskMatches(t, q, owner));
  const names = projects.value.filter((p) => p.look).map((p) => p.name);
  return (
    <Page icon={IC.list} title="All tasks" meta={`${tasks.length} shown`}
      tools={<>
        <Pills label="Status" value={st} onChange={setSt} options={[["active", "Active"], ["doing", "Doing"], ["open", "Open"], ["done", "Done"], ["all", "All"]]} />
        <OwnerSelect value={owner} onChange={setOwner} owners={knownOwners.value} />
        <input class="field h-[26px] w-40 text-[12px]" placeholder="Search" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Search tasks" />
      </>}>
      {names.length > 0 && <div class="border-b border-row px-4 py-2"><AddTask projects={names} /></div>}
      {!tasks.length ? <Empty title={names.length ? "No tasks match" : "No .lookout/ projects yet"}>{names.length ? "Try another filter." : "Run lookout init in a project to start a task list."}</Empty> : (
        <>{([["doing", "Doing"], ["open", "Open"], ["done", "Done"]] as const).map(([s, l]) => <TaskGroup label={l} status={s} tasks={tasks.filter((t) => t.status === s)} showProject />)}</>
      )}
    </Page>
  );
}

export function AgentsView() {
  const [agent, setAgent] = useState("");
  const [showEnded, setShowEnded] = useState(false);
  const all = recentSessions.value;
  const agents = [...new Set(all.map((s) => s.agent))].sort();
  const list = all.filter((s) => (!agent || s.agent === agent) && (showEnded || sessState(s, now.value) !== "ended"));
  const tok = all.reduce((a, s) => a + (s.tokens?.in || 0) + (s.tokens?.out || 0) + (s.tokens?.cacheRead || 0) + (s.tokens?.cacheWrite || 0), 0);
  const working = all.filter((s) => sessState(s, now.value) === "working").length;
  return (
    <Page icon={IC.bot} title="Agents" meta={`${working} working · ${fmtK(tok)} tokens in 24h`}
      tools={<>
        <Pills label="Agent" value={agent} onChange={setAgent} options={[["", "All"], ...agents.map((a) => [a, "@" + a] as [string, string])]} />
        <label class="flex items-center gap-1.5 text-[12px] text-ink-2"><input type="checkbox" checked={showEnded} onChange={(e) => setShowEnded(e.currentTarget.checked)} />Show ended</label>
      </>}>
      {!sessionsLoaded.value ? <p class="p-4 text-muted">Connecting…</p> : !list.length ? <Empty title="No agents running">Sessions from Claude Code and Antigravity in the last 24 hours appear here.</Empty> : (
        <AgentTable list={list} />
      )}
    </Page>
  );
}

const STATE_TONE = { working: "ok", idle: "warn", ended: "idle" } as const;
const STATE_LABEL = { working: "Working", idle: "Waiting", ended: "Ended" } as const;

function CtxBar({ s }: { s: Session }) {
  if (!s.ctx) return <span class="text-[12px] text-muted">—</span>;
  const max = ctxLimit(s.model, s.ctx);
  if (!max) return <span class="text-[12px] text-muted" title="Context in use; model limit unknown">{fmtK(s.ctx)}</span>;
  const pct = Math.min(100, Math.round((s.ctx / max) * 100));
  const text = `${pct}% of ${s.model}'s context window: ${fmtK(s.ctx)} of ${fmtK(max)} tokens`;
  return (
    <span class="flex flex-col gap-1" title={text}>
      <span class="whitespace-nowrap text-[12px] text-muted">{pct}% · {fmtK(s.ctx)}</span>
      <span role="img" aria-label={text} class="h-1.5 overflow-hidden rounded-full bg-line">
        <span class="block h-full" style={{ width: pct + "%", background: pct >= 80 ? "var(--color-dot-warn)" : "var(--color-dot-ok)" }} />
      </span>
    </span>
  );
}

// One row per session; the full transcript card opens under its row.
function AgentTable({ list }: { list: Session[] }) {
  const [open, setOpen] = useState("");
  const cols = "grid grid-cols-[180px_110px_minmax(200px,1fr)_160px_90px_190px] items-center gap-3 px-4";
  return (
    <div class="overflow-x-auto">
      <div class="min-w-[960px]">
        <div class={cols + " border-b border-line py-2 text-[12px] text-muted"}><span>Agent</span><span>State</span><span>Last action</span><span>Project</span><span>Context</span><span /></div>
        {list.map((s) => {
          const st = sessState(s, now.value);
          const last = s.actions?.[s.actions.length - 1]?.a || s.prompt || "—";
          return (
            <div class={"border-b border-row " + (st === "idle" ? "bg-warn-soft/40" : "")}>
              <div class={cols + " py-2.5"}>
                <span class="flex items-center gap-2.5"><Avatar agent={s.agent} size={26} /><strong>@{s.agent}</strong></span>
                <span><Chip tone={STATE_TONE[st]}>{STATE_LABEL[st]}</Chip></span>
                <span class="mono truncate text-[12px] text-ink-2" title={last}>{last}</span>
                <button class="truncate text-left text-[12px] hover:underline" onClick={() => openProject(s.project, "sessions")}>{s.project}</button>
                <CtxBar s={s} />
                <span class="flex justify-end gap-1.5">
                  {termUp.value && <button class="btn btn-sm" onClick={() => launch(s.project, s.agent === "claude" ? "claude" : "shell")}>Terminal</button>}
                  <button class="btn btn-sm" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? "" : s.id)}>Transcript</button>
                </span>
              </div>
              {open === s.id && <div class="px-4 pb-3"><SessionCard s={s} /></div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TerminalHost({ class: cls = "" }: { class?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // Layout effect: focusTab focuses on the next frame, and only an attached terminal can take focus.
  useLayoutEffect(() => {
    ref.current!.appendChild(termHost);
    refit();
    const ro = new ResizeObserver(() => refit());
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} class={"min-h-0 flex-1 bg-term p-2 " + cls} />;
}

export function TabBar({ docked }: { docked?: boolean }) {
  return (
    <div role="tablist" class="flex items-center gap-1 overflow-x-auto border-b border-line px-2 py-1.5">
      {termTabs.value.map((t) => (
        <span role="tab" aria-selected={t.id === termCur.value} class={"flex h-7 max-w-52 items-center gap-1 rounded-md pl-2.5 pr-1 text-[12px] " + (t.id === termCur.value ? "bg-hover font-medium" : "text-muted hover:bg-hover")}>
          <button class="truncate" onClick={() => focusTab(t.id)} title={`${t.project} · ${t.kind}${waitingFor(t) && ": " + waitingFor(t)}`}>{t.project} · {t.kind}</button>
          {waitingFor(t) && <Chip tone="bad">waiting</Chip>}
          <button class="rounded p-0.5 hover:bg-line" aria-label={`Close ${t.project} ${t.kind}`} onClick={() => closeTab(t.id)}><Icon d={IC.x} size={12} /></button>
        </span>
      ))}
      <span class="ml-auto flex gap-1">
        {docked ? <>
          <button class="btn btn-sm" onClick={() => { setDocked(false); go({ view: "terms" }); }}>Full view</button>
        </> : termTabs.value.length > 0 && <button class="btn btn-sm" onClick={() => { setDocked(true); go({ view: "needs" }); }}>Dock bottom</button>}
      </span>
    </div>
  );
}

function TerminalsOff() {
  if (!termConfigured.value) return <Empty title="Terminal tabs are off">They need the optional terminal service. Run <code class="mono">lookout -root &lt;projects folder&gt; term</code>, then restart Lookout.</Empty>;
  if (termBusy.value) return <Empty title="Connecting to the terminal service" />;
  return (
    <Empty title={xtermLoaded() ? "The terminal service is not answering" : "Could not load the terminal library"}>
      {xtermLoaded()
        ? <>Lookout tried <code class="mono">{termURL.value}</code>. Start it with <code class="mono">lookout -root &lt;projects folder&gt; term</code>, or, if you installed it as a service, <code class="mono">systemctl --user start termd</code> (Linux), <code class="mono">launchctl kickstart gui/$(id -u)/lookout.term</code> (macOS), or <code class="mono">lookout -root &lt;projects folder&gt; term start</code> (Windows).</>
        : <>It comes from <code class="mono">cdn.jsdelivr.net</code>. Check your connection.</>}
      <span class="mt-3 block"><button class="btn btn-primary" onClick={connectTermd}>Try again</button></span>
    </Empty>
  );
}

export function TerminalsView() {
  const [picked, setProj] = useState("");
  const proj = picked || projects.value[0]?.name || ""; // projects may load after this view mounts
  return (
    <Page icon={IC.term} title="Terminals" meta={termTabs.value.length ? `${termTabs.value.length} open` : ""}
      tools={termUp.value && <>
        <select class="field h-[26px] text-[12px]" value={proj} onChange={(e) => setProj(e.currentTarget.value)} aria-label="Project">{projects.value.map((p) => <option value={p.name}>{p.name}</option>)}</select>
        {(["shell", "claude", "agy"] as const).map((k) => <button class={"btn btn-sm " + (k === "shell" ? "btn-primary" : "")} onClick={() => launch(proj, k)}>{k === "shell" ? "New terminal" : k}</button>)}
      </>}>
      {!termUp.value ? <TerminalsOff />
        : !termTabs.value.length ? <Empty title="No terminals open">Pick a project and open a shell, Claude or Agy.</Empty>
        : <div class="flex h-full flex-col"><TabBar /><TerminalHost /></div>}
    </Page>
  );
}

export function SceneView() {
  const stage = useRef<HTMLDivElement>(null);
  const handle = useRef<SceneHandle | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    mountScene(stage.current!, { onFocus: setFocus, openProject: (n) => openProject(n), openAgents: () => go({ view: "agents" }) }).then((h) => {
      if (!alive) { h?.dispose(); return; }
      handle.current = h;
      h?.update(projects.value, sessions.value, currentTheme());
    });
    const onTheme = () => handle.current?.update(projects.value, sessions.value, currentTheme());
    addEventListener("lookout-theme", onTheme);
    return () => { alive = false; removeEventListener("lookout-theme", onTheme); handle.current?.dispose(); handle.current = null; };
  }, []);
  useEffect(() => { handle.current?.update(projects.value, sessions.value, currentTheme()); }, [projects.value, sessions.value]);
  const ps = projects.value;
  return (
    <Page icon={IC.cube} title="Scene" meta={`${ps.length} projects · ${ps.filter((p) => p.look).length} with .lookout/`}
      tools={<span class="text-[12px] text-muted" aria-live="polite">{focus ? `Focused: ${focus}. Click again to open, Esc to zoom out.` : "Drag to orbit, scroll to zoom, click a platform."}</span>}>
      <div ref={stage} class="h-full min-h-[420px]" />
    </Page>
  );
}
