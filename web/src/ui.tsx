// Small shared pieces: icons, chips, avatars, status marks, property rows, markdown.
import type { ComponentChildren } from "preact";
import { now } from "./store";
import { ago, agentColors, hasAhead, mdBlock, mdInline, projectColor } from "./util";
import type { Status } from "./status";
import type { Project } from "./types";

export const IC = {
  home: "M3 11l9-8 9 8v10H3z",
  list: "M4 6h16M4 12h16M4 18h10",
  grid: "M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z",
  bot: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0",
  term: "M4 17l6-5-6-5M12 19h8",
  cube: "M12 2l9 5v10l-9 5-9-5V7zM12 22V12M21 7l-9 5-9-5",
  inbox: "M3 13h5l2 3h4l2-3h5M5 5h14l2 8v6H3v-6z",
  doc: "M6 2h9l5 5v15H6zM14 2v6h6",
  search: "M11 18a7 7 0 110-14 7 7 0 010 14zM21 21l-4-4",
  plus: "M12 5v14M5 12h14",
  filter: "M3 5h18l-7 8v6l-4-2v-4z",
  refresh: "M21 12a9 9 0 11-3-6.7M21 4v5h-5",
  moon: "M21 13A9 9 0 1111 3a7 7 0 0010 10z",
  sidebar: "M3 5h18v14H3zM9 5v14",
  branch: "M6 3v12M18 9a3 3 0 100-6 3 3 0 000 6zM6 21a3 3 0 100-6 3 3 0 000 6zM18 9a9 9 0 01-9 9",
  up: "M12 19V5M5 12l7-7 7 7",
  file: "M14 3v4a1 1 0 001 1h4M5 3h9l5 5v13H5z",
  cal: "M4 5h16v16H4zM4 10h16M9 3v4M15 3v4",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0",
  circle: "M12 3a9 9 0 100 18 9 9 0 000-18z",
  edit: "M4 20h4L20 8l-4-4L4 16z",
  flag: "M5 21V4h11l-2 4 2 4H5",
  check: "M5 13l4 4L19 7",
  x: "M6 6l12 12M18 6L6 18",
  copy: "M8 8h12v12H8zM4 16V4h12",
  ext: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  chevron: "M6 9l6 6 6-6",
};

export function Icon({ d, size = 14, class: cls = "", sw = 1.8 }: { d: string; size?: number; class?: string; sw?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={sw} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class={"shrink-0 " + cls}>
      <path d={d} />
    </svg>
  );
}

export const Md = ({ src, class: cls = "" }: { src: string; class?: string }) => <div class={"md " + cls} dangerouslySetInnerHTML={{ __html: mdBlock(src) }} />;
export const MdInline = ({ src, class: cls = "" }: { src: string; class?: string }) => <span class={"md-inline " + cls} dangerouslySetInnerHTML={{ __html: mdInline(src) }} />;

export const Ago = ({ ms, suffix = false }: { ms?: number; suffix?: boolean }) => {
  const v = ago(ms, now.value);
  return <>{suffix && /^\d+[smhd]$/.test(v) ? v + " ago" : v}</>;
};

export function ProjIcon({ p, size = 20 }: { p: Pick<Project, "name" | "stack">; size?: number }) {
  return (
    <span class="inline-flex shrink-0 items-center justify-center rounded-[5px] font-semibold text-white" style={{ width: size + "px", height: size + "px", background: projectColor(p), fontSize: Math.round(size * 0.55) + "px" }} aria-hidden="true">
      {(p.name[0] || "?").toUpperCase()}
    </span>
  );
}

export function Avatar({ agent, size = 20 }: { agent?: string; size?: number }) {
  const c = agent ? agentColors(agent) : { bg: "var(--color-row)", ink: "var(--color-muted)" };
  return (
    <span class="inline-flex shrink-0 items-center justify-center rounded-full font-semibold" style={{ width: size + "px", height: size + "px", background: c.bg, color: c.ink, fontSize: Math.round(size * 0.5) + "px" }} title={agent ? "@" + agent : "No owner"}>
      {agent ? agent[0]!.toUpperCase() : "–"}
    </span>
  );
}

export type Tone = "ok" | "warn" | "bad" | "accent" | "idle";
const DOT: Record<Tone, string> = { ok: "var(--color-dot-ok)", warn: "var(--color-dot-warn)", bad: "var(--color-bad)", accent: "var(--color-accent)", idle: "var(--color-dot-idle)" };
export const Dot = ({ tone, size = 6 }: { tone: Tone; size?: number }) => <span class="inline-block shrink-0 rounded-full" style={{ width: size + "px", height: size + "px", background: DOT[tone] }} aria-hidden="true" />;

// Status ring like Plane's state icons: dashed for open, half for doing, filled for done.
export function StateIcon({ status }: { status: "open" | "doing" | "done" }) {
  const color = status === "done" ? "var(--color-dot-ok)" : status === "doing" ? "var(--color-dot-warn)" : "var(--color-dot-idle)";
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" class="shrink-0">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke={color} stroke-width="1.6" stroke-dasharray={status === "open" ? "2.4 2" : undefined} />
      {status === "doing" && <path d="M8 3.4a4.6 4.6 0 010 9.2z" fill={color} />}
      {status === "done" && <><circle cx="8" cy="8" r="6.2" fill={color} /><path d="M5.2 8.2l1.9 1.9 3.7-3.9" fill="none" stroke="#fff" stroke-width="1.6" /></>}
    </svg>
  );
}

const CHIP_TONE: Record<Tone, string> = {
  ok: "border-ok-line bg-ok-soft text-ok",
  warn: "border-warn-line bg-warn-soft text-warn",
  bad: "border-bad-line bg-bad-soft text-bad",
  accent: "border-accent-line bg-accent-soft text-accent",
  idle: "",
};
export const Chip = ({ tone = "idle", children, title }: { tone?: Tone; children: ComponentChildren; title?: string }) => <span class={"chip " + CHIP_TONE[tone]} title={title}>{children}</span>;

const STATUS: Record<Status, [string, Tone]> = { needs: ["Needs you", "warn"], working: ["Working", "ok"], quiet: ["Quiet", "idle"], paused: ["Paused", "idle"], ended: ["Ended", "idle"] };
export const StatusChip = ({ s }: { s: Status }) => <Chip tone={STATUS[s][1]}>{STATUS[s][0]}</Chip>;

export function GitBadge({ p }: { p: Project }) {
  if (!p.git) return <span class="text-[12px] text-muted">no git</span>;
  if (!p.dirty && !hasAhead(p)) return <span class="text-[12px] text-muted">clean</span>;
  return (
    <span class="flex flex-wrap gap-1">
      {p.dirty > 0 && <Chip tone="warn">{p.dirty} uncommitted</Chip>}
      {hasAhead(p) && <Chip tone="accent">{p.ahead === "?" ? "no upstream" : `${p.ahead} unpushed`}</Chip>}
    </span>
  );
}

export function PropRow({ icon, k, children }: { icon: string; k: string; children: ComponentChildren }) {
  return (
    <div class="grid grid-cols-[18px_96px_minmax(0,1fr)] items-center gap-2 py-1.5">
      <Icon d={icon} class="text-muted" />
      <span class="text-muted">{k}</span>
      <span class="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ComponentChildren }) {
  return (
    <div class="flex flex-col items-center gap-1.5 px-5 py-14 text-center text-muted">
      <h3 class="text-[15px] font-semibold text-ink">{title}</h3>
      {children && <p class="max-w-[46ch]">{children}</p>}
    </div>
  );
}

export const SecH = ({ title, right }: { title: ComponentChildren; right?: ComponentChildren }) => (
  <div class="mb-2 flex items-center justify-between gap-2"><h2 class="text-[13px] font-semibold">{title}</h2>{right}</div>
);
