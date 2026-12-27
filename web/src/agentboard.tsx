// The Agent Board: the zoomed-out board. Agents on top, the projects they work on in the middle, what came out of it below.
// Lines show who worked where; each new step runs as a spark along them. Zooming into a project switches to the Agent Tree.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { actText } from "./card";
import { buildOverview, needText, OUT_KINDS, OUT_NAME, type OAgent, type OOutput, type OProject, type Overview, type OutKind, type Update } from "./overview";
import { now, projects, selected, sessions } from "./store";
import { termTabs } from "./term";
import { projectNode, sessionNode, type TNode } from "./tree";
import { IC, Icon, ProjIcon } from "./ui";
import { agentColors } from "./util";

const tone = (agent: string) => `var(--color-agent-${agent === "claude" || agent === "agy" ? agent : "other"})`;
const OUT_ICON: Record<OutKind, string> = { commits: IC.branch, done: IC.check, changes: IC.edit };
const STRIP = 12;

function AgentMark({ id, size = 26 }: { id: string; size?: number }) {
  const c = agentColors(id);
  return <span class="grid shrink-0 place-items-center rounded-md font-semibold" style={{ width: size + "px", height: size + "px", background: c.bg, color: c.ink, fontSize: Math.round(size * 0.46) + "px" }} aria-hidden="true">{(id[0] || "?").toUpperCase()}</span>;
}

// Hover or focus traces a card: its lines and the cards at their other end stay, the rest fades.
interface CardProps { id: string; label: string; lit: string; near: Set<string>; setLit: (k: string) => void; open: () => void; need?: boolean; children: ComponentChildren }
function OvCard({ id, label, lit, near, setLit, open, need, children }: CardProps) {
  return (
    <li class="flex">
      <div data-ov={id} tabIndex={0} role="button" aria-label={label} aria-selected={selected.value === id || (id.startsWith("p:") && selected.value === "needs:" + id.slice(2))}
        class={"ov-card flex cursor-pointer flex-col outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:w-full " + (need ? "ov-need " : "") + (lit && !near.has(id) ? "ov-faded" : "")}
        onClick={open} onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); open(); } }}
        onMouseEnter={() => setLit(id)} onMouseLeave={() => setLit("")} onFocus={() => setLit(id)} onBlur={() => setLit("")}>
        {children}
      </div>
    </li>
  );
}

function AgentBody({ a }: { a: OAgent }) {
  return (
    <div class="flex items-center gap-2">
      <AgentMark id={a.id} />
      <div class="min-w-0 flex-1">
        <div class="truncate font-semibold">{a.name}</div>
        <div class="truncate text-[11.5px] text-muted">{a.sessions} session{a.sessions === 1 ? "" : "s"} · {a.updates} update{a.updates === 1 ? "" : "s"}</div>
      </div>
      <span class={"size-2 shrink-0 rounded-full " + (a.working ? "bg-ok" : "bg-line")} title={a.working ? "Working" : "Not working"} />
    </div>
  );
}

function ProjectBody({ p }: { p: OProject }) {
  const need = p.need && needText(p.need);
  const pad = Math.max(0, STRIP - p.strip.length);
  return (
    <>
      <div class="flex items-center gap-2">
        <ProjIcon p={{ name: p.name, stack: projects.value.find((x) => x.name === p.name)?.stack || null }} size={26} />
        <div class="min-w-0 flex-1">
          <div class="truncate font-semibold">{p.name}</div>
          <div class="truncate text-[11.5px] text-muted">{p.meta}</div>
        </div>
        {need ? <span class="size-2 shrink-0 rounded-full bg-bad" /> : p.working ? <span class="size-2 shrink-0 rounded-full bg-ok" /> : null}
      </div>
      <div class={"mt-2.5 min-h-[62px] rounded-md px-2.5 py-2 " + (need ? "bg-bad-soft" : "bg-sunk")}>
        {need ? <>
          <div class="truncate text-[11px] font-medium text-bad">{need.who}</div>
          <p class="mt-0.5 line-clamp-2 text-[12.5px] leading-[1.4] text-bad" title={need.text}>{need.text}</p>
        </> : p.latest ? <div key={p.latest.key} class="blur-in">
          <div class="truncate text-[11px] font-medium" style={{ color: tone(p.latest.agent) }}>@{p.latest.agent}</div>
          <p class="mono mt-0.5 line-clamp-2 text-[11.5px] leading-[1.45] text-ink-2" title={p.latest.text}>{actText(p.latest.text)}</p>
        </div> : <p class="text-[12px] text-muted">No agent steps in the last 24 hours</p>}
      </div>
      <div class="mt-2.5 flex h-3.5 gap-[3px]" aria-hidden="true">
        {Array.from({ length: pad }, (_, i) => <span key={"e" + i} class="flex-1 rounded-[3px] bg-sunk" />)}
        {p.strip.map((u) => <span key={u.key} class="bar-in flex-1 rounded-[3px]" style={{ background: tone(u.agent) }} />)}
      </div>
      <div class="mt-2.5 flex min-h-7 items-center gap-1.5">
        <span class="flex -space-x-1">{p.agents.map((a) => <span class="rounded-md ring-2 ring-panel"><AgentMark id={a} size={18} /></span>)}</span>
        {need ? <>
          <span class="ml-auto text-[12px] font-medium text-bad">Needs you</span>
          <button class="btn btn-sm btn-primary" onClick={(e) => { e.stopPropagation(); selected.value = "needs:" + p.name; }}>Review</button>
        </> : <span class="ml-auto text-[11.5px] text-muted">{p.updates} update{p.updates === 1 ? "" : "s"}</span>}
      </div>
    </>
  );
}

function OutputBody({ o }: { o: OOutput }) {
  return (
    <div class={"flex items-center gap-2 " + (o.count ? "" : "text-muted")}>
      <span class="grid size-[26px] shrink-0 place-items-center rounded-md border border-line text-muted"><Icon d={OUT_ICON[o.kind]} size={14} /></span>
      <div class="min-w-0 flex-1">
        <div class="truncate font-semibold">{OUT_NAME[o.kind]}</div>
        <div class="truncate text-[11.5px] text-muted" title={o.latest}>{o.count} today{o.latest ? " · " + o.latest : ""}</div>
      </div>
    </div>
  );
}

interface Line { key: string; from: string; to: string; d: string; color: string; dots: [number, number][] }

// Elbow lines in shared lanes between the rows, from measured card boxes. Each agent gets its own lane, so lines never merge.
function measure(el: HTMLElement, o: Overview): Line[] {
  const base = el.getBoundingClientRect();
  const box = (id: string) => {
    const c = el.querySelector(`[data-ov="${CSS.escape(id)}"]`);
    if (!c) return undefined;
    const r = c.getBoundingClientRect();
    return { x: r.left - base.left + r.width / 2, t: r.top - base.top, b: r.bottom - base.top };
  };
  const elbow = (x0: number, y0: number, x1: number, y1: number, lane: number) => {
    const r = Math.min(6, Math.abs(x1 - x0) / 2), s = Math.sign(x1 - x0);
    return s ? `M${x0},${y0}V${lane - r}Q${x0},${lane} ${x0 + s * r},${lane}H${x1 - s * r}Q${x1},${lane} ${x1},${lane + r}V${y1}` : `M${x0},${y0}V${y1}`;
  };
  const spread = (i: number, n: number) => (i - (n - 1) / 2) * 8;
  const out: Line[] = [];
  const agents = o.agents.map((a) => a.id);
  const aBottom = Math.max(...agents.map((a) => box("ag:" + a)?.b || 0));
  const pTop = Math.min(...o.projects.map((p) => box("p:" + p.name)?.t ?? Infinity));
  const pBottom = Math.max(...o.projects.map((p) => box("p:" + p.name)?.b || 0));
  const oTop = Math.min(...OUT_KINDS.map((k) => box("out:" + k)?.t ?? Infinity));
  for (const p of o.projects) {
    const pb = box("p:" + p.name);
    if (!pb) continue;
    p.agents.forEach((a, k) => {
      const ab = box("ag:" + a);
      if (!ab) return;
      const lane = aBottom + ((pTop - aBottom) * (agents.indexOf(a) + 1)) / (agents.length + 1);
      const x1 = pb.x + spread(k, p.agents.length);
      const red = p.need && (!p.need.session || p.need.session.agent === a);
      out.push({ key: `ag:${a}>p:${p.name}`, from: "ag:" + a, to: "p:" + p.name, d: elbow(ab.x, ab.b, x1, pb.t, lane), color: red ? "var(--color-bad)" : tone(a), dots: [[ab.x, ab.b], [x1, pb.t]] });
    });
    p.outs.forEach((k, j) => {
      const ob = box("out:" + k);
      if (!ob) return;
      const lane = pBottom + ((oTop - pBottom) * (OUT_KINDS.indexOf(k) + 1)) / (OUT_KINDS.length + 1);
      const x0 = pb.x + spread(j, p.outs.length);
      out.push({ key: `p:${p.name}>out:${k}`, from: "p:" + p.name, to: "out:" + k, d: elbow(x0, pb.b, ob.x, ob.t, lane), color: "var(--color-tree)", dots: [[x0, pb.b], [ob.x, ob.t]] });
    });
  }
  return out;
}

// New steps since the last render, for sparks and the screen reader. The first render only records what is there.
function useFresh(updates: Update[]) {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Update[]>([]);
  useEffect(() => {
    if (!seen.current) { seen.current = new Set(updates.map((u) => u.key)); return; }
    const add = updates.filter((u) => !seen.current!.has(u.key));
    if (!add.length) return;
    add.forEach((u) => seen.current!.add(u.key));
    setFresh((f) => [...f, ...add].slice(-8));
    const keys = new Set(add.map((u) => u.key));
    const t = setTimeout(() => setFresh((f) => f.filter((u) => !keys.has(u.key))), 2200);
    return () => clearTimeout(t);
  }, [updates]);
  return fresh;
}

export function AgentBoard({ onMore }: { onMore: () => void }) {
  const o = useMemo(() => buildOverview(projects.value, [...sessions.value.values()], now.value, termTabs.value), [projects.value, sessions.value, now.value, termTabs.value]);
  const host = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [lit, setLit] = useState("");
  const fresh = useFresh(o.updates);
  const shape = o.agents.map((a) => a.id).join() + "|" + o.projects.map((p) => p.name + ":" + p.agents.join("+") + ":" + p.outs.join("+") + ":" + !!p.need).join();

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    let raf = 0;
    const draw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => setLines(measure(el, o))); };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    el.addEventListener("animationend", draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); el.removeEventListener("animationend", draw); };
  }, [shape]);

  const near = useMemo(() => {
    const s = new Set<string>(lit ? [lit] : []);
    for (const l of lines) if (l.from === lit || l.to === lit) { s.add(l.from); s.add(l.to); }
    return s;
  }, [lit, lines]);
  const byKey = new Map(lines.map((l) => [l.key, l]));
  const last = fresh[fresh.length - 1];
  const say = last ? `${o.agents.find((a) => a.id === last.agent)?.name || last.agent}: ${actText(last.text)} in ${last.project}` : "";

  if (!o.agents.length && !o.projects.length) {
    return <p class="mx-auto max-w-md p-8 text-center text-muted">No agent has worked in a project in the last 24 hours, and no project has a task in Doing. Switch to List to see every project.</p>;
  }
  const card = { lit, near, setLit };
  return (
    <div ref={host} class="relative mx-auto flex w-max min-w-full flex-col items-center gap-16 px-8 pt-6 pb-16 max-sm:w-full max-sm:gap-6 max-sm:px-3" onKeyDown={(e) => { if (e.key === "Escape" && selected.value) selected.value = ""; }}>
      <svg class="pointer-events-none absolute inset-0 overflow-visible max-sm:hidden" width="100%" height="100%" aria-hidden="true">
        {lines.map((l) => <path key={l.key} class="ov-line" d={l.d} fill="none" stroke={l.color} stroke-width={lit && (l.from === lit || l.to === lit) ? 2 : 1.5} opacity={lit && l.from !== lit && l.to !== lit ? 0.15 : 1} />)}
        {lines.flatMap((l) => l.dots.map(([x, y]) => <circle key={l.key + x + y} cx={x} cy={y} r="2.5" fill="var(--color-panel)" stroke={l.color} stroke-width="1.5" />))}
        {fresh.map((u) => {
          const a = byKey.get(`ag:${u.agent}>p:${u.project}`);
          const b = u.out ? byKey.get(`p:${u.project}>out:${u.out}`) : undefined;
          return [a, b].map((l, i) => l && [
            <path key={u.key + i + "t"} class="spark-tail" d={l.d} pathLength={100} fill="none" stroke={tone(u.agent)} stroke-width="6" stroke-linecap="round" style={{ animationDelay: i * 0.85 + "s" }} />,
            <path key={u.key + i} class="spark" d={l.d} pathLength={100} fill="none" stroke={tone(u.agent)} stroke-width="3.5" stroke-linecap="round" style={{ animationDelay: i * 0.85 + "s" }} />,
          ]);
        })}
      </svg>
      <ul aria-label="Agents" class="relative flex flex-wrap justify-center gap-4 max-sm:grid max-sm:w-full max-sm:grid-cols-2 max-sm:gap-2">
        {o.agents.map((a) => <OvCard key={a.id} {...card} id={"ag:" + a.id} label={`${a.name}: ${a.working ? "working" : "not working"}, ${a.updates} updates`} open={() => (selected.value = "ag:" + a.id)}><AgentBody a={a} /></OvCard>)}
      </ul>
      <ul aria-label="Projects" class="relative flex justify-center gap-4 max-sm:flex-col max-sm:w-full max-sm:gap-2">
        {o.projects.map((p) => {
          const n = p.need && needText(p.need);
          return <OvCard key={p.name} {...card} id={"p:" + p.name} need={!!n} label={n ? `${p.name}, needs you: ${n.who} ${n.text}` : `${p.name}: ${p.updates} updates${p.latest ? ", latest " + actText(p.latest.text) : ""}`} open={() => (selected.value = "p:" + p.name)}><ProjectBody p={p} /></OvCard>;
        })}
        {o.more.length > 0 && (
          <OvCard key="more" {...card} id="more" label={`${o.more.length} more projects, show them in the list`} open={onMore}>
            <div class="flex items-center gap-2"><span class="grid size-[26px] place-items-center rounded-md border border-line text-muted"><Icon d={IC.list} size={14} /></span><span class="font-semibold">{o.more.length} more</span></div>
            <p class="mt-2 line-clamp-3 text-[12.5px] text-ink-2">{o.more.join(", ")}</p>
            <p class="mt-auto pt-2 text-[11.5px] text-accent">Show in list</p>
          </OvCard>
        )}
      </ul>
      <ul aria-label="Outputs" class="relative flex flex-wrap justify-center gap-4 max-sm:grid max-sm:w-full max-sm:grid-cols-2 max-sm:gap-2">
        {o.outputs.map((x) => <OvCard key={x.kind} {...card} id={"out:" + x.kind} label={`${OUT_NAME[x.kind]}: ${x.count} today${x.latest ? ", latest " + x.latest : ""}`} open={() => (selected.value = "out:" + x.kind)}><OutputBody o={x} /></OvCard>)}
      </ul>
      <p class="sr-only" aria-live="polite">{say}</p>
    </div>
  );
}

// Panel entries for the board's own cards, added beside the tree so the side panel can show them.
export function overviewNodes(tree: TNode): TNode[] {
  const t = now.value;
  const o = buildOverview(projects.value, [...sessions.value.values()], t, termTabs.value);
  const recent = [...sessions.value.values()].filter((s) => t - s.last <= 86400000).sort((a, b) => b.last - a.last);
  const find = (k: string, n: TNode): TNode | undefined => (n.key === k ? n : n.children.map((c) => find(k, c)).find(Boolean));
  const proj = (name: string) => find("p:" + name, tree) || projectNode(projects.value.find((p) => p.name === name)!, recent, t, termTabs.value);
  const agents = o.agents.map((a): TNode => ({
    key: "ag:" + a.id, kind: "group", title: a.name, meta: `${a.sessions} session${a.sessions === 1 ? "" : "s"} in 24h`, text: "", status: a.working ? "running" : "idle", tokens: 0, agent: a.id,
    children: recent.filter((s) => s.agent === a.id).map((s) => sessionNode(s, t, termTabs.value)),
  }));
  const outs = o.outputs.map((x): TNode => ({
    key: "out:" + x.kind, kind: "group", title: OUT_NAME[x.kind], meta: `${x.count} today`, text: "", status: "idle", tokens: 0,
    children: x.items.map((i) => ({ ...proj(i.project), text: `${i.count} · ${i.text}` })),
  }));
  const needs = o.projects.filter((p) => p.need).map((p): TNode => ({ key: "needs:" + p.name, kind: "root", title: p.name, meta: "", text: "", status: "needs", tokens: 0, project: p.name, children: [] }));
  const ps = o.projects.map((p) => proj(p.name));
  return [...ps, ...agents, ...outs, ...needs];
}
