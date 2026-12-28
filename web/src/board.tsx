// The Agent Tree board: one view for every level. Zoomed out it shows all projects; #b/<project> shows one.
import { computed, signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { buildNeeds } from "./needs";
import { SidePanel } from "./panel";
import { go } from "./router";
import { actText, elapsed, PILL, StatusPill, Tile } from "./card";
import { now, projects, selected, sessions, sessionsLoaded, isLive } from "./store";
import { termTabs } from "./term";
import { buildTree, countAll, defaultOpen, totals, type TNode } from "./tree";
import { Ago, Empty, IC, Icon } from "./ui";
import { fmtK } from "./util";

const folds = signal<Map<string, boolean>>(new Map());
const mode = signal<"board" | "list">((typeof localStorage !== "undefined" && localStorage.getItem("lookout-board-mode") === "list") ? "list" : "board");
const narrowMq = typeof matchMedia !== "undefined" ? matchMedia("(max-width: 639px)") : null;
const narrow = signal(!!narrowMq?.matches);
narrowMq?.addEventListener("change", (e) => (narrow.value = e.matches));

// Hover or focus traces a card: its parents, itself and everything under it stay; the rest fades.
const lit = signal("");
const shown = signal<TNode | null>(null);
const related = computed(() => {
  const root = shown.value;
  if (!lit.value || !root) return null;
  const up = (n: TNode, path: string[]): string[] | undefined => n.key === lit.value ? [...path, n.key] : n.children.map((c) => up(c, [...path, n.key])).find(Boolean);
  const path = up(root, []);
  if (!path) return null;
  const out = new Set(path);
  const down = (n: TNode) => { out.add(n.key); n.children.forEach(down); };
  let node: TNode | undefined = root;
  for (const k of path.slice(1)) node = node?.children.find((c) => c.key === k);
  if (node) down(node);
  return out;
});
const trace = { onMouseEnter: (k: string) => (lit.value = k), onMouseLeave: () => (lit.value = "") };
const faded = (k: string) => (related.value && !related.value.has(k) ? " tfaded" : "");

const isOpen = (n: TNode) => n.children.length > 0 && (folds.value.get(n.key) ?? defaultOpen(n));
const setOpen = (n: TNode, v: boolean) => { const m = new Map(folds.value); m.set(n.key, v); folds.value = m; };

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
    <div class={"tcard " + (wide ? "tcard-wide" : "") + faded(n.key)} data-card={n.key} aria-selected={selected.value === n.key} onClick={() => (selected.value = n.key)} onDblClick={() => zoomable && zoomTo(n.title)} onMouseEnter={() => trace.onMouseEnter(n.key)} onMouseLeave={trace.onMouseLeave}>
      <div class="flex items-start gap-2">
        <Tile n={n} />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2"><span class="truncate font-semibold text-ink">{n.title}</span><span class="ml-auto"><StatusPill n={n} /></span></div>
          {n.meta && <div class="truncate text-[11px] text-muted">{n.meta}</div>}
        </div>
      </div>
      {n.text && <p class="mt-2 line-clamp-2 text-[12.5px] leading-[1.45] text-ink-2">{n.text}</p>}
      {(live || (n.why && n.status !== "running")) && <p key={live ? n.act : n.why} class="blur-in mono mt-1.5 truncate text-[11.5px]" title={live ? n.act : n.why}><span class={live ? "shimmer" : "text-warn"}>{live ? actText(n.act) : n.why}</span></p>}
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
      <span key={live ? n.act : "text"} class={"blur-in min-w-0 truncate text-[12.5px] max-sm:order-last max-sm:basis-full sm:flex-1 " + (live ? "mono" : "text-ink-2")}><span class={live ? "shimmer" : ""}>{live ? actText(n.act) : n.text || n.meta}</span></span>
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
interface Spark { id: string; chain: string[]; agent: string }
const tone = (agent: string) => `var(--color-agent-${agent === "claude" || agent === "agy" ? agent : "other"})`;

// Layout motion, after AffectUI's Agent Tree: when the tree changes, cards glide to their new place (FLIP)
// and the lines are re-measured every frame until they land. New cards rise in after their line draws.
const EASE = "cubic-bezier(0.32, 0.72, 0.24, 1)";
const GLIDE = 420, RISE = 360, RISE_DELAY = 160;
const still = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function Edges({ host, deps, sparks, view }: { host: { current: HTMLDivElement | null }; deps: unknown[]; sparks: Spark[]; view: string }) {
  const [paths, setPaths] = useState<{ key: string; d: string; dot: [number, number] }[]>([]);
  const last = useRef<{ view: string; at: Map<string, { l: number; t: number }> } | null>(null);
  const drawing = useRef(new Map<string, { until: number; delay: number }>());
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    let raf = 0, until = 0;
    const base = () => el.getBoundingClientRect();
    const measure = () => {
      const b = base();
      const box = (c: Element) => { const r = c.getBoundingClientRect(); return { l: r.left - b.left, t: r.top - b.top, w: r.width, h: r.height }; };
      const out: { key: string; d: string; dot: [number, number] }[] = [];
      for (const li of el.querySelectorAll<HTMLElement>("li[role=treeitem]")) {
        const card = li.querySelector(":scope > [data-card]");
        const kids = li.querySelectorAll(":scope > ul > li > [data-card]");
        if (!card || !kids.length) continue;
        const p = box(card);
        const row = li.dataset.parentLevel === "1";
        const x0 = row ? p.l + p.w / 2 : p.l + 20, y0 = p.t + p.h;
        for (const k of kids) {
          const c = box(k);
          const key = (k as HTMLElement).dataset.card || "";
          if (row) {
            const cx = c.l + c.w / 2, my = y0 + (c.t - y0) / 2, r = Math.min(8, Math.abs(cx - x0) / 2), s = Math.sign(Math.round(cx - x0));
            out.push({ key, d: s ? `M${x0},${y0}V${my - r}Q${x0},${my} ${x0 + s * r},${my}H${cx - s * r}Q${cx},${my} ${cx},${my + r}V${c.t}` : `M${x0},${y0}V${c.t}`, dot: [x0, y0] });
          } else {
            const cy = c.t + Math.min(22, c.h / 2), r = 8;
            out.push({ key, d: `M${x0},${y0}V${cy - r}Q${x0},${cy} ${x0 + r},${cy}H${c.l}`, dot: [x0, y0] });
          }
        }
      }
      setPaths(out);
    };
    // Re-measure every frame until the glides and rises are done, so the lines follow the cards.
    const follow = (ms: number) => {
      until = Math.max(until, performance.now() + ms);
      cancelAnimationFrame(raf);
      const tick = () => { measure(); if (performance.now() < until) raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
    };

    // FLIP: cards keep their old place for one frame, then glide. Measured with running glides removed.
    const cards = [...el.querySelectorAll<HTMLElement>("[data-card]")];
    for (const c of cards) c.getAnimations().forEach((a) => a.id === "glide" && a.cancel());
    const b = base();
    const at = new Map(cards.map((c) => { const r = c.getBoundingClientRect(); return [c.dataset.card!, { l: r.left - b.left, t: r.top - b.top }]; }));
    const prev = last.current?.view === view ? last.current.at : null;
    last.current = { view, at };
    let fresh = 0;
    if (!still) {
      const t = performance.now();
      for (const c of cards) {
        const k = c.dataset.card!, now = at.get(k)!, old = prev?.get(k);
        if (old) {
          const dx = old.l - now.l, dy = old.t - now.t;
          if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) c.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], { duration: GLIDE, easing: EASE, id: "glide" });
        } else {
          // A new card, or the whole view on first show: its line draws, then the card rises, one after another.
          const delay = Math.min(fresh++, 8) * 50;
          drawing.current.set(k, { until: t + delay + RISE_DELAY + RISE + 200, delay });
          c.animate([{ opacity: 0, transform: "translateY(6px) scale(0.98)" }, { opacity: 1, transform: "none" }], { duration: RISE, delay: RISE_DELAY + delay, easing: EASE, fill: "backwards" });
        }
      }
    }
    follow(fresh ? RISE_DELAY + RISE + 8 * 50 : GLIDE + 40);
    const ro = new ResizeObserver(() => follow(0));
    ro.observe(el);
    const onEnd = () => follow(0);
    el.addEventListener("animationend", onEnd);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); el.removeEventListener("animationend", onEnd); };
  }, [...deps, view]);
  const t = performance.now();
  const draws = (k: string) => { const d = drawing.current.get(k); return d && d.until > t ? d : null; };
  return (
    <svg class="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%" aria-hidden="true">
      {paths.map((p) => <path key={p.key} class={"tline" + (draws(p.key) ? " tline-in" : "")} style={draws(p.key) ? { animationDelay: draws(p.key)!.delay + "ms" } : undefined} pathLength={1} d={p.d} fill="none" stroke="var(--color-tree)" stroke-width={related.value?.has(p.key) ? 2 : 1.5} opacity={related.value && !related.value.has(p.key) ? 0.15 : 1} />)}
      {[...new Set(paths.map((p) => p.dot.join()))].map((k) => { const [x, y] = k.split(",").map(Number); return <circle cx={x} cy={y} r="3" fill="var(--color-panel)" stroke="var(--color-tree)" stroke-width="1.5" />; })}
      {sparks.flatMap((s) => {
        const byKey = new Map(paths.map((p) => [p.key, p]));
        return s.chain.filter((k) => byKey.has(k)).flatMap((k, i) => {
          const style = { animationDelay: i * 0.45 + "s" };
          const d = byKey.get(k)!.d;
          return [
            <path key={s.id + k + "t"} class="spark-tail" d={d} pathLength={100} fill="none" stroke={tone(s.agent)} stroke-width="6" stroke-linecap="round" style={style} />,
            <path key={s.id + k} class="spark" d={d} pathLength={100} fill="none" stroke={tone(s.agent)} stroke-width="3.5" stroke-linecap="round" style={style} />,
          ];
        });
      })}
    </svg>
  );
}

function NeedsChip({ zoomed }: { zoomed: boolean }) {
  const count = useMemo(() => buildNeeds(projects.value, sessions.value.values(), now.value, termTabs.value).length, [projects.value, sessions.value, now.value, termTabs.value]);
  if (!count) return <span class="spill bg-ok-soft text-ok"><Icon d={IC.check} size={11} sw={2.2} />All caught up</span>;
  return <button class="spill cursor-pointer bg-warn-soft text-warn hover:brightness-95" aria-pressed={selected.value === "root"} onClick={() => { if (zoomed) go({ view: "board", name: "" }); selected.value = selected.value === "root" ? "" : "root"; }}>{count} need{count === 1 ? "s" : ""} you</button>;
}

// A new step in a session or subagent sends a spark down the tree, from the project to that card.
// The first render, and every zoom change, only records what is there.
function useSparks(tree: TNode, zoom: string) {
  const prev = useRef<{ zoom: string; stamps: Map<string, string> } | null>(null);
  const [sparks, setSparks] = useState<Spark[]>([]);
  useEffect(() => {
    const stamps = new Map<string, string>();
    const chains = new Map<string, Spark>();
    const walk = (n: TNode, chain: string[]) => {
      const c = n.kind === "root" ? chain : [...chain, n.key];
      if (n.kind === "session" || n.kind === "sub") {
        const stamp = `${n.last || 0}:${n.act || ""}`;
        stamps.set(n.key, stamp);
        chains.set(n.key, { id: n.key + "@" + stamp, chain: c, agent: n.agent || "" });
      }
      n.children.forEach((k) => walk(k, c));
    };
    walk(tree, []);
    const old = prev.current;
    prev.current = { zoom, stamps };
    if (!old || old.zoom !== zoom) return;
    // Only cards already on screen: sessions arriving with the first poll are not new steps.
    const add = [...stamps].filter(([k, v]) => old.stamps.has(k) && old.stamps.get(k) !== v).map(([k]) => chains.get(k)!);
    if (!add.length) return;
    setSparks((s) => [...s, ...add].slice(-8));
    const ids = new Set(add.map((s) => s.id));
    const t = setTimeout(() => setSparks((s) => s.filter((x) => !ids.has(x.id))), 3000);
    return () => clearTimeout(t);
  }, [tree, zoom]);
  return sparks;
}

export function BoardView({ zoom }: { zoom: string }) {
  route_zoom.value = zoom;
  const tree = useMemo(() => buildTree(projects.value, [...sessions.value.values()], now.value, termTabs.value, zoom), [projects.value, sessions.value, now.value, termTabs.value, zoom]);
  const t = totals(tree);
  const sparks = useSparks(tree, zoom);
  useEffect(() => { shown.value = tree; }, [tree]);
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
    } else if (e.key === "Escape" && selected.value) selected.value = "";
    else if (e.key === "Escape" && zoomed) go({ view: "board", name: "" });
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
          <NeedsChip zoomed={zoomed} />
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
        <div class="flex min-h-0 flex-1">
        <div class="min-h-0 min-w-0 flex-1 overflow-auto">
          <div ref={host} class={"relative " + (list ? "p-4" : "mx-auto w-max min-w-full px-8 pt-4 pb-16")}>
            {!list && <Edges host={host} deps={[tree, folds.value, list]} sparks={sparks} view={zoom} />}
            <ul role="tree" aria-label={zoomed ? tree.title + " agents" : "All projects"} onKeyDown={onKey} onFocusIn={(e) => { const k = (e.target as HTMLElement).dataset?.key; if (k) { setFocus(k); lit.value = k; } }} onFocusOut={() => (lit.value = "")} class={list ? "flex flex-col" : "relative flex justify-center"}>
              <Branch n={tree} level={1} list={list} focus={cur} />
            </ul>
          </div>
        </div>
        <SidePanel tree={tree} />
        </div>
      )}
    </section>
  );
}
