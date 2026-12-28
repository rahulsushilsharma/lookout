import { describe, expect, test } from "bun:test";
import type { TermTab } from "../web/src/term";
import { buildTree, countAll, defaultOpen, linkTask, totals } from "../web/src/tree";
import type { FlatTask, Project, Session } from "../web/src/types";

const NOW = 1_000_000_000_000;
const proj = (name: string, doing: { id: number; title: string; owner?: string }[] = [], open: { id: number; title: string }[] = []): Project => ({
  name, desc: "", stack: null, mtime: NOW - 3600_000, git: true, branch: "main", last: "", lastDate: "", commits: null, dirty: 0, ahead: "0", remote: "", shortcuts: 0, bucket: "Active",
  look: { direction: "", dirText: "## Current focus\nShip it", open, doing, done: [], done7: 0, memory: "", log: [], map: "" },
});
const sess = (id: string, project: string, ago: number, extra: Partial<Session> = {}): Session => ({
  agent: "claude", id, project, prompt: "do things", last: NOW - ago, actions: [{ t: NOW - ago, a: "Read: a.go" }], files: [], tokens: { in: 10, out: 5 }, ...extra,
});
const sub = (id: string, done: boolean, last: number) => ({ id, type: "Explore", desc: "look around", done, start: last - 5000, last, act: "Grep: x", tokens: { in: 1, out: 1, cacheRead: 0, cacheWrite: 0 } });

describe("agent tree", () => {
  test("a session sits under the Doing task it claimed, subagents under the session", () => {
    const p = proj("app", [{ id: 3, title: "Fix bug", owner: "claude" }, { id: 4, title: "Other", owner: "claude" }], [{ id: 9, title: "Later" }]);
    const s = sess("s1", "app", 10_000, { task: 4, subs: [sub("a", true, NOW - 20_000), sub("b", false, NOW - 5_000)] });
    const root = buildTree([p], [s], NOW, [], "app");
    expect(root.kind).toBe("project");
    const t4 = root.children.find((c) => c.key === "t:app:4")!;
    expect(t4.children.map((c) => c.key)).toEqual(["s:s1"]);
    expect(t4.status).toBe("running");
    expect(t4.children[0]!.children.map((c) => [c.title, c.status])).toEqual([["Explore", "done"], ["Explore", "running"]]);
    expect(root.children.find((c) => c.key === "t:app:3")!.children).toEqual([]);
    const open = root.children.find((c) => c.kind === "group")!;
    expect(open.title).toBe("1 open task");
    expect(open.children[0]!.status).toBe("open");
    expect(totals(root)).toEqual({ projects: 1, agents: 3, running: 2, tokens: 15 });
  });

  test("linkTask uses the claim only, never the owner or a task ID in the text", () => {
    const t = (id: number, owner?: string): FlatTask => ({ id, title: "x", owner, project: "app", status: "doing" });
    const s = sess("s", "app", 0);
    expect(linkTask({ ...s, task: 5 }, [t(22), t(5)])?.id).toBe(5);
    expect(linkTask({ ...s, task: 9 }, [t(5, "claude")])).toBeUndefined();
    expect(linkTask({ ...s, prompt: "work on T1", actions: [{ a: "Bash: lookout task done T1" }] }, [t(1, "claude")])).toBeUndefined();
  });

  test("a Doing task is paused unless a live session claimed it", () => {
    const status = (ago: number, task?: number) => {
      const root = buildTree([proj("app", [{ id: 1, title: "x", owner: "claude" }])], [sess("s1", "app", ago, { task })], NOW, [], "app");
      return root.children.find((c) => c.kind === "task")!.status;
    };
    expect(status(5_000, 1)).toBe("running");
    expect(status(5 * 60_000, 1)).toBe("quiet");
    expect(status(3 * 3600_000, 1)).toBe("paused");
    expect(status(5_000)).toBe("paused"); // same owner, working, but never claimed it
  });

  test("a working agent outranks a quiet one in the project status", () => {
    const root = buildTree([proj("app")], [sess("quiet", "app", 5 * 60_000), sess("busy", "app", 5_000)], NOW, [], "app");
    expect(root.status).toBe("running");
  });

  test("a waiting terminal tab marks its session and rolls up as needs you", () => {
    const p = proj("app", [{ id: 1, title: "x", owner: "claude" }]);
    const tabs: TermTab[] = [{ id: "tab", project: "app", kind: "claude", agentId: "s1", state: "approval" }];
    const root = buildTree([p], [sess("s1", "app", 120_000, { task: 1 })], NOW, tabs, "app");
    const s = root.children[0]!.children[0]!;
    expect([s.status, s.why]).toEqual(["needs", "needs your approval"]);
    expect(root.children[0]!.status).toBe("needs");
    expect(root.status).toBe("needs");
  });

  test("zoomed out: busy projects get branches, quiet ones fold into one card", () => {
    const busy = proj("busy", [{ id: 1, title: "x", owner: "claude" }]);
    const quiet = proj("quiet");
    const root = buildTree([quiet, busy], [sess("s1", "busy", 5_000, { task: 1 }), sess("old", "busy", 2 * 86400_000)], NOW);
    expect(root.children.map((c) => c.key)).toEqual(["p:busy", "q"]);
    expect(root.children[1]!.children.map((c) => c.title)).toEqual(["quiet"]);
    expect(countAll(root)).toBe(5); // busy, T1, s1, the quiet group, quiet; the 2-day-old session is dropped
    expect(defaultOpen(root.children[0]!)).toBe(true);
    expect(defaultOpen(root.children[1]!)).toBe(false);
  });

  test("ended sessions with no task are left off", () => {
    const root = buildTree([proj("app", [{ id: 1, title: "x", owner: "agy" }])], [sess("gone", "app", 3 * 3600_000)], NOW, [], "app");
    expect(root.children.map((c) => [c.key, c.status])).toEqual([["t:app:1", "paused"]]);
  });
});
