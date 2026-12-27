// Pieces shared by board cards and the side panel: status pill, tile, durations.
import { projects } from "./store";
import type { Status, TNode } from "./tree";
import { IC, Icon, ProjIcon, StateIcon } from "./ui";
import { agentColors, parseAction } from "./util";

export const PILL: Record<Status, [string, string]> = {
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

export function Tile({ n, size = 26 }: { n: TNode; size?: number }) {
  const box = { width: size + "px", height: size + "px" };
  if (n.kind === "project") return <ProjIcon p={{ name: n.title, stack: projects.value.find((p) => p.name === n.title)?.stack || null }} size={size} />;
  if (n.kind === "task") return <span class="grid shrink-0 place-items-center rounded-md border border-line" style={box}><StateIcon status={n.task!.status} stale={n.task!.stale} /></span>;
  if (n.kind === "session" || n.kind === "sub" || (n.kind === "group" && n.agent)) {
    const c = agentColors(n.agent || "");
    const letter = n.kind === "sub" ? (n.title[0] || "S") : (n.agent?.[0] || "?");
    return <span class={"grid shrink-0 place-items-center rounded-md font-semibold " + (n.kind === "sub" ? "border border-line" : "")} style={{ ...box, background: n.kind === "sub" ? "var(--color-panel)" : c.bg, color: c.ink, fontSize: Math.round(size * 0.46) + "px" }} aria-hidden="true">{letter.toUpperCase()}</span>;
  }
  return <span class="grid shrink-0 place-items-center rounded-md border border-line text-muted" style={box}><Icon d={n.kind === "root" ? IC.grid : IC.list} size={Math.round(size * 0.55)} /></span>;
}

export const actText = (a?: string) => { const p = parseAction(a); return p.tag ? `${p.tag} ${p.body}` : p.body; };
export const elapsed = (n: TNode) => n.start && n.last ? fmtDur(n.last - n.start) : "";
export function fmtDur(ms: number) { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + "s" : s < 3600 ? Math.round(s / 60) + "m" : (s / 3600).toFixed(1) + "h"; }

