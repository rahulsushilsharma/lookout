// The Agent Tree board: one view for every level. Zoomed out it shows all projects; #b/<project> shows one.
import { signal } from "@preact/signals";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu";
import { buildNeeds, NEED_LABEL } from "./needs";
import { go } from "./router";
import { now, projects, sessions, sessionsLoaded, isLive } from "./store";
import { termTabs } from "./term";
import { buildTree, countAll, defaultOpen, totals, type Status, type TNode } from "./tree";
import { Ago, Empty, IC, Icon, ProjIcon, StateIcon } from "./ui";
import { agentColors, fmtK, parseAction } from "./util";

export const selected = signal("");
const folds = signal<Map<string, boolean>>(new Map());
const mode = signal<"board" | "list">((typeof localStorage !== "undefined" && localStorage.getItem("lookout-board-mode") === "list") ? "list" : "board");
const narrowMq = typeof matchMedia !== "undefined" ? matchMedia("(max-width: 639px)") : null;
const narrow = signal(!!narrowMq?.matches);
narrowMq?.addEventListener("change", (e) => (narrow.value = e.matches));

const isOpen = (n: TNode) => n.children.length > 0 && (folds.value.get(n.key) ?? defaultOpen(n));
const setOpen = (n: TNode, v: boolean) => { const m = new Map(folds.value); m.set(n.key, v); folds.value = m; };

const PILL: Record<Status, [string, string]> = {
  running: ["Running", "bg-accent-soft text-accent"],
  needs: ["Needs you", "bg-warn-soft text-warn"],
  quiet: ["Quiet", "bg-warn-soft text-warn"],
  idle: ["Idle", "bg-sunk text-muted"],
  done: ["Done", "bg-ok-soft text-ok"],
  doing: ["Doing", "bg-sunk text-ink-2"],
  stale: ["Stale", "bg-bad-soft text-bad"],
  open: ["Open", "bg-sunk text-muted"],
};

export function StatusPill({ n }: { n: TNode }) {
  const [label, cls] = PILL[n.status];
  const text = n.kind === "session" && n.status === "done" ? "Ended" : label;
  return (
    <span class={"spill " + cls} title={n.why || undefined}>
      {n.status === "running" && <svg class="spin" width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.6" /><path d="M6 1.5a4.5 4.5 0 014.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>}
      {n.status === "needs" && <Icon d="M12 7v5l3 2M12 21a9 9 0 110-18 9 9 0 010 18z" size={11} />}
      {n.status === "done" && n.kind !== "session" && <Icon d={IC.check} size={11} sw={2.2} />}
      {n.status === "stale" && <Icon d="M12 9v4M12 17h.01M10.3 3.9L2.4 18a2 2 0 001.7 3h15.8a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" size={11} />}
      {text}
    </span>
  );
}

function Tile({ n, size = 26 }: { n: TNode; size?: number }) {
  const box = { width: size + "px", height: size + "px" };
  if (n.kind === "project") return <ProjIcon p={{ name: n.title, stack: projects.value.find((p) => p.name === n.title)?.stack || null }} size={size} />;
  if (n.kind === "task") return <span class="grid shrink-0 place-items-center rounded-md border border-line" style={box}><StateIcon status={n.task!.status} stale={n.task!.stale} /></span>;
  if (n.kind === "session" || n.kind === "sub") {
    const c = agentColors(n.agent || "");
    const letter = n.kind === "sub" ? (n.title[0] || "S") : (n.agent?.[0] || "?");
    return <span class={"grid shrink-0 place-items-center rounded-md font-semibold " + (n.kind === "sub" ? "border border-line" : "")} style={{ ...box, background: n.kind === "sub" ? "var(--color-panel)" : c.bg, color: c.ink, fontSize: Math.round(size * 0.46) + "px" }} aria-hidden="true">{letter.toUpperCase()}</span>;
  }
  return <span class="grid shrink-0 place-items-center rounded-md border border-line text-muted" style={box}><Icon d={n.kind === "root" ? IC.grid : IC.list} size={Math.round(size * 0.55)} /></span>;
}

const actText = (a?: string) => { const p = parseAction(a); return p.tag ? `${p.tag} ${p.body}` : p.body; };
const elapsed = (n: TNode) => n.start && n.last ? fmtDur(n.last - n.start) : "";
function fmtDur(ms: number) { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + "s" : s < 3600 ? Math.round(s / 60) + "m" : (s / 3600).toFixed(1) + "h"; }

function Fold({ n }: { n: TNode }) {
  if (!n.children.length) return null;
  const open = isOpen(n);
  return (
    <button tabIndex={-1} class="ml-auto flex items-center gap-0.5 rounded px-1 text-[12px] text-muted hover:bg-hover" aria-label={(open ? "Fold " : "Unfold ") + countAll(n) + " below"} onClick={(e) => { e.stopPropagation(); setOpen(n, !open); }}>
      {countAll(n)}<Icon d={IC.chevron} size={12} class={open ? "rotate-180" : ""} />
    </button>
  );
}

function Card({ n, wide }: { n: TNode; wide?: boolean }) {
  const live = n.status === "running" && n.act;
  const zoomable = n.kind === "project" && route_zoom.value !== n.title;
  return (
    <div class={"tcard " + (wide ? "tcard-wide" : "")} data-card={n.key} aria-selected={selected.value === n.key} onClick={() => (selected.value = n.key)} onDblClick={() => zoomable && zoomTo(n.title)}>
      <div class="flex items-start gap-2">
        <Tile n={n} />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2"><span class="truncate font-semibold text-ink">{n.title}</span><span class="ml-auto"><StatusPill n={n} /></span></div>
          {n.meta && <div class="truncate text-[11px] text-muted">{n.meta}</div>}
        </div>
      </div>
      {n.text && <p class="mt-2 line-clamp-2 text-[12.5px] leading-[1.45] text-ink-2">{n.text}</p>}
      {(live || (n.why && n.status !== "running")) && <p class={"mono mt-1.5 truncate text-[11.5px] " + (live ? "shimmer" : "text-warn")} title={live ? n.act : n.why}>{live ? actText(n.act) : n.why}</p>}
      <div class="mt-2 flex items-center gap-1.5 text-[11.5px] text-muted">
        {n.tokens > 0 && <span><span class="font-medium text-ink">{fmtK(n.tokens)}</span> tok</span>}
        {n.tokens > 0 && (n.last || elapsed(n)) && <span aria-hidden="true">·</span>}
        {n.kind === "sub" && elapsed(n) ? <span>{elapsed(n)}</span> : n.last ? <Ago ms={n.last} suffix /> : null}
        {zoomable && <button tabIndex={-1} class="rounded px-1 text-accent hover:bg-accent-soft" onClick={(e) => { e.stopPropagation(); zoomTo(n.title); }}>Open</button>}
        <Fold n={n} />
      </div>
    </div>
  );
}

function Row({ n }: { n: TNode }) {
  const live = n.status === "running" && n.act;
  return (
    <div class="tcard flex w-full max-w-[760px] flex-wrap items-center gap-x-2.5 gap-y-1 py-2" data-card={n.key} aria-selected={selected.value === n.key} onClick={() => (selected.value = n.key)} onDblClick={() => n.kind === "project" && zoomTo(n.title)}>
      <Tile n={n} size={22} />
      <span class="min-w-0 truncate font-semibold max-sm:flex-1 sm:w-28 sm:shrink-0">{n.title}</span>
      <span class={"min-w-0 truncate text-[12.5px] max-sm:order-last max-sm:basis-full sm:flex-1 " + (live ? "mono shimmer" : "text-ink-2")}>{live ? actText(n.act) : n.text || n.meta}</span>
      <span class="hidden shrink-0 text-[11.5px] text-muted sm:inline">{n.tokens > 0 ? fmtK(n.tokens) + " tok" : ""}</span>
      <StatusPill n={n} />
      <span class="flex w-10 shrink-0 justify-end"><Fold n={n} /></span>
    </div>
  );
}

const route_zoom = signal("");
const zoomTo = (name: string) => go({ view: "board", name });

// role=tree with one focusable treeitem at a time; arrows follow the visible order.
function Branch({ n, level, list, focus }: { n: TNode; level: number; list: boolean; focus: string }) {
  const open = isOpen(n);
  const rowKids = !list && level === 1;
  return (
    <li role="treeitem" aria-level={level} aria-expanded={n.children.length ? open : undefined} aria-selected={selected.value === n.key} aria-label={`${n.title}, ${PILL[n.status][0]}`} data-key={n.key} data-parent-level={level} tabIndex={focus === n.key ? 0 : -1}
      class={"group/ti flex flex-col outline-none " + (list ? "items-stretch" : rowKids ? "items-center" : "items-start")}>
      {list ? <Row n={n} /> : <Card n={n} wide={level === 1} />}
      {open && (
        <ul role="group" class={rowKids ? "flex items-start gap-6 pt-10" : list ? "ml-3 flex flex-col gap-1.5 border-l border-line pt-1.5 pl-5 max-sm:ml-2 max-sm:pl-2.5" : "flex flex-col gap-3 pt-3 pl-9"}>
          {n.children.map((c) => <Branch key={c.key} n={c} level={level + 1} list={list} focus={focus} />)}
        </ul>
      )}
    </li>
  );
}

// Elbow lines drawn over the laid-out cards: one row under the root, stacked branches below that.
function Edges({ host, deps }: { host: { current: HTMLDivElement | null }; deps: unknown[] }) {
  const [paths, setPaths] = useState<{ d: string; dot: [number, number] }[]>([]);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    let raf = 0;
    const draw = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const base = el.getBoundingClientRect();
        const box = (c: Element) => { const r = c.getBoundingClientRect(); return { l: r.left - base.left, t: r.top - base.top, w: r.width, h: r.height }; };
        const out: { d: string; dot: [number, number] }[] = [];
        for (const li of el.querySelectorAll<HTMLElement>("li[role=treeitem]")) {
          const card = li.querySelector(":scope > [data-card]");
          const kids = li.querySelectorAll(":scope > ul > li > [data-card]");
          if (!card || !kids.length) continue;
          const p = box(card);
          const row = li.dataset.parentLevel === "1";
          const x0 = row ? p.l + p.w / 2 : p.l + 20, y0 = p.t + p.h;
          for (const k of kids) {
            const c = box(k);
            if (row) {
              const cx = c.l + c.w / 2, my = y0 + (c.t - y0) / 2, r = Math.min(8, Math.abs(cx - x0) / 2), s = Math.sign(cx - x0);
              out.push({ d: s ? `M${x0},${y0}V${my - r}Q${x0},${my} ${x0 + s * r},${my}H${cx - s * r}Q${cx},${my} ${cx},${my + r}V${c.t}` : `M${x0},${y0}V${c.t}`, dot: [x0, y0] });
            } else {
              const cy = c.t + Math.min(22, c.h / 2), r = 8;
              out.push({ d: `M${x0},${y0}V${cy - r}Q${x0},${cy} ${x0 + r},${cy}H${c.l}`, dot: [x0, y0] });
            }
          }
        }
        setPaths(out);
      });
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    el.addEventListener("animationend", draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); el.removeEventListener("animationend", draw); };
  }, deps);
  return (
    <svg class="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%" aria-hidden="true">
      {paths.map((p) => <path d={p.d} fill="none" stroke="var(--color-tree)" stroke-width="1.5" />)}
      {[...new Set(paths.map((p) => p.dot.join()))].map((k) => { const [x, y] = k.split(",").map(Number); return <circle cx={x} cy={y} r="3" fill="var(--color-panel)" stroke="var(--color-tree)" stroke-width="1.5" />; })}
    </svg>
  );
}

function NeedsChip() {
  const list = useMemo(() => buildNeeds(projects.value, sessions.value.values(), now.value, termTabs.value), [projects.value, sessions.value, now.value, termTabs.value]);
  if (!list.length) return <span class="spill bg-ok-soft text-ok"><Icon d={IC.check} size={11} sw={2.2} />All caught up</span>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="spill cursor-pointer bg-warn-soft text-warn hover:brightness-95">{list.length} need{list.length === 1 ? "s" : ""} you<Icon d={IC.chevron} size={11} /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[60vh] w-80 overflow-y-auto">
        {list.map((x) => (
          <DropdownMenuItem onSelect={() => { zoomTo(x.project); selected.value = x.session ? "s:" + x.session.id : x.taskId ? `t:${x.project}:${x.taskId}` : "p:" + x.project; }}>
            <span class="flex min-w-0 flex-col">
              <span class="truncate font-medium">{x.title}</span>
              <span class="truncate text-[11px] text-muted">{x.project} · {NEED_LABEL[x.kind]}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function BoardView({ zoom }: { zoom: string }) {
  route_zoom.value = zoom;
  const tree = useMemo(() => buildTree(projects.value, [...sessions.value.values()], now.value, termTabs.value, zoom), [projects.value, sessions.value, now.value, termTabs.value, zoom]);
  const t = totals(tree);
  const list = mode.value === "list" || narrow.value;
  const host = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState("");
  const cur = focus || tree.key;
  const zoomed = tree.kind === "project";

  const onKey = (e: KeyboardEvent) => {
    const items = [...(host.current?.querySelectorAll<HTMLElement>("li[role=treeitem]") || [])];
    const i = items.findIndex((x) => x.dataset.key === cur);
    const find = (k: string, n: TNode = tree): TNode | undefined => n.key === k ? n : n.children.map((c) => find(k, c)).find(Boolean);
    const node = find(cur);
    const move = (el?: HTMLElement | null) => { if (el?.dataset.key) { e.preventDefault(); setFocus(el.dataset.key); el.focus(); } };
    if (e.key === "ArrowDown") move(items[i + 1]);
    else if (e.key === "ArrowUp") move(items[i - 1]);
    else if (e.key === "Home") move(items[0]);
    else if (e.key === "End") move(items[items.length - 1]);
    else if (e.key === "ArrowRight" && node?.children.length) { e.preventDefault(); if (!isOpen(node)) setOpen(node, true); else move(items[i + 1]); }
    else if (e.key === "ArrowLeft" && node) {
      e.preventDefault();
      if (isOpen(node)) setOpen(node, false);
      else move(items[i]?.parentElement?.closest<HTMLElement>("li[role=treeitem]"));
    } else if ((e.key === "Enter" || e.key === " ") && node) {
      e.preventDefault();
      if (e.key === "Enter" && node.kind === "project" && !zoomed) zoomTo(node.title);
      else selected.value = node.key;
    } else if (e.key === "Escape" && zoomed) go({ view: "board", name: "" });
  };

  return (
    <section class="flex min-h-0 flex-1 flex-col">
      <header class="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
        <span class="text-accent" aria-hidden="true">✦</span>
        <nav aria-label="Zoom" class="flex items-center gap-1.5 text-[14px]">
          {zoomed ? <><a href="#b" class="text-muted hover:text-ink">All projects</a><span class="text-muted">/</span><h1 class="font-semibold">{tree.title}</h1></> : <h1 class="font-semibold">All projects</h1>}
        </nav>
        <div class="ml-auto flex flex-wrap items-center gap-2.5 text-[12.5px]">
          {!zoomed && <span class="text-muted">{t.projects} projects</span>}
          <span class="text-muted">{t.agents} agent{t.agents === 1 ? "" : "s"}</span>
          {t.running > 0 && <span class="text-accent">{t.running} running</span>}
          <NeedsChip />
          <span class="text-muted"><span class="font-medium text-ink">{fmtK(t.tokens)}</span> tok · 24h</span>
          {!narrow.value && (
            <div class="flex rounded-md border border-line bg-panel p-0.5" role="group" aria-label="Layout">
              {(["board", "list"] as const).map((m) => <button class={"rounded px-2 py-0.5 text-[12px] capitalize " + (mode.value === m ? "bg-hover font-medium text-ink" : "text-muted")} aria-pressed={mode.value === m} onClick={() => { mode.value = m; localStorage.setItem("lookout-board-mode", m); }}>{m}</button>)}
            </div>
          )}
        </div>
      </header>
      {isLive && !sessionsLoaded.value && !projects.value.length ? <p class="p-4 text-muted">Connecting…</p>
        : !projects.value.length ? <Empty title="No projects yet">Lookout scans the root folder for projects. Run <code class="mono">lookout init</code> in one to give it a task list.</Empty> : (
        <div class="min-h-0 flex-1 overflow-auto">
          <div ref={host} class={"relative " + (list ? "p-4" : "mx-auto w-max min-w-full px-8 pt-4 pb-16")}>
            {!list && <Edges host={host} deps={[tree, folds.value, list]} />}
            <ul role="tree" aria-label={zoomed ? tree.title + " agents" : "All projects"} onKeyDown={onKey} onFocusIn={(e) => { const k = (e.target as HTMLElement).dataset?.key; if (k) setFocus(k); }} class={list ? "flex flex-col" : "relative flex justify-center"}>
              <Branch n={tree} level={1} list={list} focus={cur} />
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
