// Pure helpers shared by views and tests. Ported from the old app.js / live.js without behavior changes.
import type { Project, Session } from "./types";

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const mdInline = (s: unknown) =>
  esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?!\w)/g, "$1<i>$2</i>");

export function mdBlock(src: string | undefined) {
  if (!src) return "";
  let out = "", inList = false;
  const closeList = () => { if (inList) { out += "</ul>"; inList = false; } };
  for (const raw of src.split("\n")) {
    const t = raw.trim();
    if (!t || t.startsWith("# ")) { closeList(); continue; }
    if (t.startsWith("#")) { closeList(); out += "<h5>" + mdInline(t.replace(/^#+\s*/, "")) + "</h5>"; }
    else if (t.startsWith("- ") || t.startsWith("* ")) { if (!inList) { out += "<ul>"; inList = true; } out += "<li>" + mdInline(t.slice(2)) + "</li>"; }
    else { closeList(); out += "<p>" + mdInline(t) + "</p>"; }
  }
  closeList();
  return out;
}

export function ago(ms: number | undefined, now = Date.now()) {
  if (!ms) return "-";
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return Math.round(s) + "s";
  if (s < 3600) return Math.round(s / 60) + "m";
  if (s < 86400) return Math.round(s / 3600) + "h";
  const d = Math.round(s / 86400);
  return d < 30 ? d + "d" : new Date(ms).toISOString().slice(0, 10);
}
export const agoSuffix = (ms: number | undefined, now = Date.now()) => { const v = ago(ms, now); return /^\d+[smhd]$/.test(v) ? v + " ago" : v; };
export const fmtK = (n: number | undefined) => { n = n || 0; return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n); };

// Model context window in tokens, 0 if unknown. Logs name the model but never its limit.
// shortcut: published limits by model family, update when a new family ships or the logs start to carry the limit.
export function ctxLimit(model: string | undefined, ctx = 0) {
  if (/^gemini-(2\.5|3|4)\b/.test(model || "")) return 1048576;
  if (!model?.startsWith("claude-")) return 0;
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(model);
  const since: Record<string, number> = { fable: 0, mythos: 0, opus: 4.7, sonnet: 5, haiku: 5.5 };
  const native1M = !!m && Number(`${m[2]}.${m[3] || 0}`) >= (since[m[1]!] ?? Infinity);
  return native1M || ctx > 200000 ? 1000000 : 200000; // older models pass 200K only on their [1m] variant, which logs do not name
}

// First real line under "## Current focus" in direction.md; "(" lines are init's fill-in prompts.
export function currentFocus(dirText: string | undefined) {
  let on = false;
  for (const raw of (dirText || "").split("\n")) {
    const t = raw.trim();
    if (t.startsWith("#")) on = /^#+\s*current focus\s*$/i.test(t);
    else if (on && t && !t.startsWith("(")) return t.replace(/^[-*]\s+/, "");
  }
  return "";
}

export const hasAhead = (p: Project) => !!p.ahead && p.ahead !== "0";
export const needsAttention = (p: Project) => p.dirty > 0 || hasAhead(p);

export type SessState = "working" | "idle" | "ended";
export const sessState = (s: Pick<Session, "last">, now = Date.now()): SessState => {
  const a = now - s.last;
  return a < 60000 ? "working" : a < 1800000 ? "idle" : "ended";
};

export function remoteURL(raw: string | undefined) {
  if (!raw || raw === "none") return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  const proto = raw.match(/^(?:ssh|git):\/\/(?:[^@]+@)?([^/:]+)(?::\d+)?\/(.+)$/i);
  if (proto && !raw.includes(" ")) return "https://" + proto[1] + "/" + proto[2]!.replace(/\.git$/, "");
  if (raw.includes("://")) return "";
  const ssh = raw.match(/^(?:[^@]+@)?([^:/]+):(.+)$/);
  if (ssh && !raw.includes(" ")) return "https://" + ssh[1] + "/" + ssh[2]!.replace(/\.git$/, "");
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw)) return "https://github.com/" + raw;
  return "";
}

export type ActionKind = "edit" | "run" | "read" | "reply" | "";
export function parseAction(raw: string | undefined) {
  let text = String(raw || ""), sub = false;
  if (text.startsWith("↳ ")) { sub = true; text = text.slice(2); }
  if (text.startsWith("💬 ")) return { sub, kind: "reply" as ActionKind, tag: "reply", body: text.slice(2).trim() };
  const m = text.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
  if (!m) return { sub, kind: "" as ActionKind, tag: "", body: text };
  const name = m[1]!, rest = m[2]!;
  let kind: ActionKind = "";
  if (/^(Edit|Write|NotebookEdit|edit_file|write_file|replace_file_content|multi_replace_file_content)$/i.test(name)) kind = "edit";
  else if (/^(Bash|run_command|command_status|send_command_input)$/i.test(name)) kind = "run";
  else if (/^(Read|Grep|Glob|read_file|grep_search|find_by_name|list_dir|view_file)$/i.test(name)) kind = "read";
  return { sub, kind, tag: name, body: rest };
}

// Stable per-project color for the square project icon, from the stack or a name hash.
const STACK_COLOR: Record<string, string> = { go: "#2F7DB8", android: "#3B8D4E", rust: "#B5482F", python: "#3F76FF", bun: "#B7791F", node: "#3B8D4E", cloudflare: "#D9731C", firebase: "#D9731C", "c++": "#7A55C7", static: "#2FA39B" };
const PALETTE = ["#3F76FF", "#E8853B", "#9B6BDF", "#2FA39B", "#D04E7A", "#5B8C2A", "#B7791F", "#2F7DB8"];
export function projectColor(p: Pick<Project, "name" | "stack">) {
  const s0 = p.stack?.[0];
  if (s0 && STACK_COLOR[s0]) return STACK_COLOR[s0];
  let h = 0;
  for (const ch of p.name || "") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

export const agentColors = (agent: string) =>
  agent === "claude" ? { bg: "#F3E4DA", ink: "#A4441A" } : agent === "agy" ? { bg: "#E4ECFF", ink: "#1E5BD6" } : { bg: "#ECECEA", ink: "#3C3F44" };
