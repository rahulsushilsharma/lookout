import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { agentState, buildNeeds } from "../web/src/needs";
import { href, parseHash } from "../web/src/router";
import { projectRows, taskStatus } from "../web/src/status";
import { flatTasks } from "../web/src/store";
import type { TermTab } from "../web/src/term";
import type { Project, Session } from "../web/src/types";
import { ago, ctxLimit, currentFocus, esc, fmtK, mdBlock, mdInline, parseAction, remoteURL, sessState } from "../web/src/util";

const WEB = join(import.meta.dir, "..", "web");

describe("built assets", () => {
  test("index.html loads the bundle and stylesheet", () => {
    const html = readFileSync(join(WEB, "index.html"), "utf8");
    expect(html).toContain('src="/dist/main.js"');
    expect(html).toContain('href="/dist/ui.css"');
    expect(html).toContain(" live\">");
  });
  test("dist exists", () => {
    for (const f of ["dist/main.js", "dist/ui.css"]) expect(existsSync(join(WEB, f))).toBe(true);
  });
});

describe("markdown and formatting", () => {
  test("currentFocus reads the first real line of its section only", () => {
    expect(currentFocus("# Direction\n\n## Goal\nShip\n\n## Current focus\n\n- Fix `x`\nmore\n\n## Out of scope\nno")).toBe("Fix `x`");
    expect(currentFocus("## Current focus\n(what matters now)\n\n## Out of scope\nno")).toBe("");
    expect(currentFocus(undefined)).toBe("");
  });
  test("ctxLimit knows model families and leaves unknown ones at 0", () => {
    for (const m of ["claude-opus-5-6", "claude-opus-4-7", "claude-sonnet-5", "claude-haiku-5-5", "claude-fable-5-2"]) expect(ctxLimit(m)).toBe(1000000);
    for (const m of ["claude-opus-4-6", "claude-sonnet-4-20250514", "claude-haiku-4-5-20251001", "claude-3-5-sonnet-20241022"]) expect(ctxLimit(m)).toBe(200000);
    expect(ctxLimit("claude-opus-4-6", 250000)).toBe(1000000);
    expect(ctxLimit("gemini-4-neon-high")).toBe(1048576);
    expect(ctxLimit("gemini-3.8-flash-high")).toBe(1048576);
    expect(ctxLimit("other-model", 5000)).toBe(0);
    expect(ctxLimit(undefined)).toBe(0);
  });
  test("esc escapes HTML and handles nullish values", () => {
    expect(esc(`<script>"a"&'b'</script>`)).toBe(`&lt;script&gt;&quot;a&quot;&amp;'b'&lt;/script&gt;`);
    expect(esc(null)).toBe("");
    expect(esc(undefined)).toBe("");
  });
  test("mdInline formats safe markdown and blocks javascript: URLs", () => {
    const out = mdInline("Run `go test` with **bold** and *italic* [docs](https://example.com) and <img src=x>");
    expect(out).toContain("<code>go test</code>");
    expect(out).toContain("<b>bold</b>");
    expect(out).toContain("<i>italic</i>");
    expect(out).toContain('<a href="https://example.com" target="_blank" rel="noopener">docs</a>');
    expect(out).toContain("&lt;img src=x&gt;");
    expect(mdInline("[xss](javascript:alert(1))")).not.toContain("<a ");
  });
  test("mdBlock renders headings, lists and paragraphs", () => {
    const out = mdBlock("# Title\n## Section\n- item 1\n* item 2\nplain <x>\n");
    expect(out).not.toContain("Title");
    expect(out).toContain("<h5>Section</h5>");
    expect(out).toContain("<ul><li>item 1</li><li>item 2</li></ul>");
    expect(out).toContain("<p>plain &lt;x&gt;</p>");
  });
  test("ago and fmtK", () => {
    const now = Date.now();
    expect(ago(0, now)).toBe("-");
    expect(ago(now - 5 * 60_000, now)).toBe("5m");
    expect(ago(now - 3 * 3600_000, now)).toBe("3h");
    expect(ago(now - 5 * 86400_000, now)).toBe("5d");
    expect(ago(now - 60 * 86400_000, now)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(fmtK(0)).toBe("0");
    expect(fmtK(1200)).toBe("1k");
    expect(fmtK(2_500_000)).toBe("2.5M");
  });
  test("remoteURL turns git remotes into web links", () => {
    expect(remoteURL("git@github.com:me/repo.git")).toBe("https://github.com/me/repo");
    expect(remoteURL("me/repo")).toBe("https://github.com/me/repo");
    expect(remoteURL("none")).toBe("");
    expect(remoteURL("javascript:alert(1)")).toMatch(/^https:\/\//); // never a script URL
  });
  test("parseAction tags tools, replies and sub-agents", () => {
    expect(parseAction("Edit: a.go")).toMatchObject({ kind: "edit", tag: "Edit", body: "a.go", sub: false });
    expect(parseAction("↳ Bash: ls")).toMatchObject({ kind: "run", sub: true });
    expect(parseAction("💬 done")).toMatchObject({ kind: "reply", body: "done" });
  });
});

describe("router", () => {
  test("parses the three screens and sends removed views to the closest one", () => {
    expect(parseHash("")).toEqual({ view: "projects" });
    expect(parseHash("#projects")).toEqual({ view: "projects" });
    expect(parseHash("#needs")).toEqual({ view: "needs" });
    expect(parseHash("#p/my%20app")).toEqual({ view: "project", name: "my app" });
    expect(parseHash("#p/my%20app/abc-1")).toEqual({ view: "project", name: "my app", session: "abc-1" });
    for (const old of ["#b", "#terms", "#tasks", "#studio", "#p/"]) expect(parseHash(old)).toEqual({ view: "projects" });
    expect(parseHash("#b/app")).toEqual({ view: "project", name: "app" });
    expect(parseHash("#p/%E0%A4")).toEqual({ view: "project", name: "%E0%A4" });
  });
  test("href round-trips", () => {
    for (const r of [{ view: "needs" }, { view: "projects" }, { view: "project", name: "(projects root)", session: "a/b" }] as const) expect(parseHash(href(r))).toEqual(r);
  });
});

const proj = (o: Partial<Project>): Project => ({ name: "a", desc: "", stack: [], mtime: 1, git: true, branch: "main", last: "", lastDate: "", commits: [], dirty: 0, ahead: "", remote: "", shortcuts: 0, bucket: "Active", look: null, ...o });
const look = (o: Partial<NonNullable<Project["look"]>>) => ({ direction: "", dirText: "", open: [], doing: [], done: [], done7: 0, memory: "", log: [], map: "", ...o });

describe("tasks and needs", () => {
  test("flatTasks gives each task the status of its section", () => {
    const t = flatTasks([proj({ look: look({ doing: [{ id: 1, title: "x" }, { id: 2, title: "y" }], open: [{ id: 3, title: "z" }] }) })]);
    expect(t.map((x) => [x.id, x.status])).toEqual([[1, "doing"], [2, "doing"], [3, "open"]]);
  });
  test("sessState ages working, idle, ended", () => {
    const now = 10_000_000;
    expect(sessState({ last: now - 1000 }, now)).toBe("working");
    expect(sessState({ last: now - 10 * 60_000 }, now)).toBe("idle");
    expect(sessState({ last: now - 2 * 3600_000 }, now)).toBe("ended");
  });
  test("agentState: the terminal screen beats the age of the log", () => {
    const now = 10_000_000;
    const st = (ago: number, state?: TermTab["state"], agentId = "s") => agentState({ agent: "claude", id: "s", project: "a", prompt: "", last: now - ago, actions: [], files: [] }, now, [{ id: "t", project: "a", kind: "claude", agentId, state }]);
    expect(st(5 * 60_000, "working")).toBe("working"); // a long build writes no log lines
    expect(st(1000, "idle")).toBe("idle");
    expect(st(1000, "approval")).toBe("waiting");
    expect(st(2 * 3600_000, "idle")).toBe("ended");
    expect(st(1000)).toBe("working"); // screen unknown: fall back to the log
    expect(st(5 * 60_000, "working", "other")).toBe("idle");
  });
  test("buildNeeds lists only agents whose screen asks something, longest wait first", () => {
    const now = 10_000_000;
    const sessions = new Map<string, Session>([["s1", { agent: "claude", id: "s1", project: "a", prompt: "fix it", last: now, actions: [], files: [] }]]);
    const tabs: TermTab[] = [
      { id: "t1", project: "a", kind: "claude", agentId: "s1", state: "approval", since: now - 1000 },
      { id: "t2", project: "a", kind: "claude", state: "working" },
      { id: "t3", project: "a", kind: "claude", state: "idle" },
      { id: "t4", project: "b", kind: "agy" },
      { id: "t5", project: "b", kind: "agy", state: "question", since: now - 9000 },
    ];
    const n = buildNeeds(tabs, sessions, now);
    expect(n.map((x) => x.tabId)).toEqual(["t5", "t1"]);
    expect(n[1]).toMatchObject({ project: "a", title: "@claude needs your approval", detail: "fix it", at: now - 1000 });
  });
});

describe("status", () => {
  const now = 1_000_000_000_000;
  const sess = (id: string, project: string, ago: number, task?: number): Session => ({ agent: "claude", id, project, prompt: "work on T1", last: now - ago, actions: [], files: [], task });

  test("a Doing task is paused unless a live session claimed it", () => {
    const st = (ago: number, task?: number) => taskStatus(1, [sess("s", "a", ago, task)], now);
    expect(st(5_000, 1)).toBe("working");
    expect(st(5 * 60_000, 1)).toBe("quiet");
    expect(st(3 * 3600_000, 1)).toBe("paused");
    expect(st(5_000)).toBe("paused"); // names T1 in its prompt but never claimed it
    expect(taskStatus(0, [sess("s", "a", 0)], now)).toBe("paused"); // hand-written task without an ID
    expect(taskStatus(1, [sess("s", "a", 0, 1)], now, [{ id: "t", project: "a", kind: "claude", agentId: "s", state: "approval" }])).toBe("needs");
  });

  test("projectRows puts urgent projects first and hides nothing that runs", () => {
    const ps = [proj({ name: "idle", mtime: now }), proj({ name: "busy", mtime: 1 }), proj({ name: "asks", mtime: 1 })];
    const ss = [sess("q", "busy", 5 * 60_000), sess("w", "busy", 5_000), sess("r", "(projects root)", 5 * 60_000), sess("old", "gone", 2 * 86400_000)];
    const tabs: TermTab[] = [{ id: "t", project: "asks", kind: "agy", state: "question" }];
    const rows = projectRows(ps, ss, now, tabs);
    expect(rows.map((r) => [r.name, r.status])).toEqual([["asks", "needs"], ["busy", "working"], ["(projects root)", "quiet"], ["idle", undefined]]);
    expect(rows[1]!.sessions.map((s) => s.id)).toEqual(["w", "q"]);
    expect(rows[2]!.p).toBeUndefined();
    // An agent that has not written a session log yet still counts, from its screen.
    expect(projectRows([proj({ name: "new" })], [], now, [{ id: "n", project: "new", kind: "claude", state: "working" }])[0]!.status).toBe("working");
  });
});
