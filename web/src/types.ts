// Shapes of the Go JSON payloads (internal/project, internal/knowledge, internal/live).
export interface Task {
  id: number;
  title: string;
  owner?: string;
  labels?: string[];
  date?: string;
  done?: boolean;
}
export interface LogEntry { date: string; time?: string; agent?: string; task?: number; text: string }
export interface Look {
  direction: string;
  dirText: string;
  open: Task[] | null;
  doing: Task[] | null;
  done: Task[] | null;
  done7: number;
  stale: number[] | null;
  memory: string;
  log: LogEntry[] | null;
  map: string;
}
export interface Project {
  name: string;
  desc: string;
  stack: string[] | null;
  mtime: number;
  git: boolean;
  branch: string;
  last: string;
  lastDate: string;
  commits: string[] | null;
  today?: number; // commits since local midnight
  dirty: number;
  ahead: string;
  remote: string;
  shortcuts: number;
  bucket: string;
  look: Look | null;
}
export interface Payload { root?: string; projects?: Project[]; loose?: string[]; scannedAt?: number }
export interface Action { t?: number; a: string }
export interface Session {
  agent: string;
  id: string;
  project: string;
  prompt: string;
  last: number;
  actions: Action[];
  files: string[] | null;
  model?: string;
  tokens?: { in?: number; out?: number; cacheRead?: number; cacheWrite?: number };
  ctx?: number;
  subs?: Sub[];
  task?: number;
}
export interface Sub {
  id: string;
  type?: string;
  desc?: string;
  model?: string;
  done: boolean;
  start: number;
  last: number;
  act?: string;
  tokens: { in: number; out: number; cacheRead: number; cacheWrite: number };
}
export type TaskStatus = "doing" | "open" | "done";
export interface FlatTask extends Task { project: string; status: TaskStatus; stale: boolean }
