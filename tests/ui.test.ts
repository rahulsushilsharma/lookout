import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildNeeds } from "../web/src/needs";
import { parseHash } from "../web/src/router";
import { flatTasks } from "../web/src/store";
import { taskMatches } from "../web/src/tasks";
import type { TermTab } from "../web/src/term";
import type { FlatTask, Project, Session } from "../web/src/types";
import { ago, ctxLimit, currentFocus, esc, fmtK, mdBlock, mdInline, parseAction, remoteURL, sessState } from "../web/src/util";

const WEB = join(import.meta.dir, "..", "web");

describe("built assets", () => {
  test("index.html loads the bundle and stylesheet", () => {
    const html = readFileSync(join(WEB, "index.html"), "utf8");
    expect(html).toContain('src="/dist/main.js"');
    expect(html).toContain('href="/dist/ui.css"');
    expect(html).toContain(" live\">");
  });
  test("dist and three.min.js exist", () => {
    for (const f of ["dist/main.js", "dist/ui.css", "three.min.js"]) expect(existsSync(join(WEB, f))).toBe(true);
    expect(readFileSync(join(WEB, "three.min.js"), "utf8")).toContain("OrbitControls");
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
  test("taskMatches filters by owner, no owner and text", () => {
    const t = { id: 1, title: "Fix Login", owner: "claude", project: "app", status: "open", stale: false } as FlatTask;
    expect(taskMatches(t, "", "")).toBe(true);
    expect(taskMatches(t, "login", "claude")).toBe(true);
    expect(taskMatches(t, "", "agy")).toBe(false);
    expect(taskMatches(t, "", "-")).toBe(false);
    expect(taskMatches({ ...t, owner: undefined }, "", "-")).toBe(true);
    expect(taskMatches(t, "other", "")).toBe(false);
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
  test("parses views, projects and legacy links", () => {
    expect(parseHash("")).toEqual({ view: "board", name: "" });
    expect(parseHash("#b")).toEqual({ view: "board", name: "" });
    expect(parseHash("#b/my%20app")).toEqual({ view: "board", name: "my app" });
    expect(parseHash("#studio")).toEqual({ view: "needs" });
    expect(parseHash("#tasks")).toEqual({ view: "tasks" });
    expect(parseHash("#p/my%20app/brain")).toEqual({ view: "project", name: "my app", tab: "brain" });
    expect(parseHash("#p/x/workspace")).toEqual({ view: "project", name: "x", tab: "overview" });
    expect(parseHash("#p/x/bogus")).toEqual({ view: "project", name: "x", tab: "overview" });
    expect(parseHash("#p/%E0%A4")).toEqual({ view: "project", name: "%E0%A4", tab: "overview" });
  });
});

const proj = (o: Partial<Project>): Project => ({ name: "a", desc: "", stack: [], mtime: 1, git: true, branch: "main", last: "", lastDate: "", commits: [], dirty: 0, ahead: "", remote: "", shortcuts: 0, bucket: "Active", look: null, ...o });
const look = (o: Partial<NonNullable<Project["look"]>>) => ({ direction: "", dirText: "", open: [], doing: [], done: [], done7: 0, stale: [], memory: "", log: [], map: "", ...o });

describe("tasks and needs", () => {
  test("flatTasks flattens and marks stale doing tasks", () => {
    const t = flatTasks([proj({ look: look({ doing: [{ id: 1, title: "x" }, { id: 2, title: "y" }], open: [{ id: 3, title: "z" }], stale: [2] }) })]);
    expect(t.map((x) => [x.id, x.status, x.stale])).toEqual([[1, "doing", false], [2, "doing", true], [3, "open", false]]);
  });
  test("sessState ages working, idle, ended", () => {
    const now = 10_000_000;
    expect(sessState({ last: now - 1000 }, now)).toBe("working");
    expect(sessState({ last: now - 10 * 60_000 }, now)).toBe("idle");
    expect(sessState({ last: now - 2 * 3600_000 }, now)).toBe("ended");
  });
  test("buildNeeds ranks quiet agents, stale, git, unclaimed", () => {
    const now = 10_000_000;
    const ps = [
      proj({ name: "a", dirty: 2, ahead: "1", look: look({ doing: [{ id: 4, title: "s", owner: "claude" }], stale: [4], open: [{ id: 5, title: "u" }, { id: 6, title: "mine", owner: "agy" }] }) }),
      proj({ name: "old", bucket: "Dormant", look: look({ open: [{ id: 1, title: "skip" }] }) }),
      proj({ name: "zero", ahead: "0" }),
    ];
    const s: Session[] = [
      { agent: "claude", id: "s1", project: "a", prompt: "p", last: now - 5 * 60_000, actions: [{ a: "Bash: ls" }], files: [] },
      { agent: "claude", id: "s2", project: "a", prompt: "p", last: now - 1000, actions: [], files: [] },
    ];
    expect(buildNeeds(ps, s, now).map((n) => n.key)).toEqual(["a:s1", "s:a:4", "g:a", "o:a:5"]);
  });
  test("a waiting terminal tab ranks first and replaces the quiet guess", () => {
    const now = 10_000_000;
    const quiet = (id: string): Session => ({ agent: "claude", id, project: "a", prompt: "p", last: now - 5 * 60_000, actions: [], files: [] });
    const tabs: TermTab[] = [
      { id: "t1", project: "a", kind: "claude", agentId: "s1", state: "approval", since: now - 9000 },
      { id: "t2", project: "a", kind: "claude", agentId: "s2", state: "working" },
      { id: "t3", project: "a", kind: "claude", agentId: "s3", state: "idle" },
      { id: "t4", project: "a", kind: "agy" },
    ];
    const n = buildNeeds([proj({ dirty: 1 })], ["s1", "s2", "s3"].map(quiet), now, tabs);
    expect(n.map((x) => x.key)).toEqual(["w:t1", "a:s3", "g:a"]);
    expect(n[0]).toMatchObject({ title: "@claude needs your approval", at: now - 9000, tabId: "t1" });
  });
});
