import { describe, expect, test } from "bun:test";
import { buildOverview, classify, localDay, MAX_PROJECTS, needText } from "../web/src/overview";
import type { Project, Session } from "../web/src/types";

const NOW = new Date(2026, 11, 27, 15, 0).getTime();
const TODAY = localDay(NOW);
const proj = (name: string, extra: Partial<Project> = {}, doing: { id: number; title: string; owner?: string }[] = []): Project => ({
  name, desc: "", stack: null, mtime: NOW - 86400_000 * 3, git: true, branch: "main", last: "", lastDate: "", commits: null, dirty: 0, ahead: "0", remote: "", shortcuts: 0, bucket: "Active",
  look: { direction: "", dirText: "", open: [], doing, done: [], done7: 0, stale: [], memory: "", log: [], map: "" }, ...extra,
});
const sess = (id: string, agent: string, project: string, ago: number, actions: string[]): Session => ({
  agent, id, project, prompt: "", last: NOW - ago, actions: actions.map((a, i) => ({ t: NOW - ago - (actions.length - 1 - i) * 1000, a })), files: [],
});

describe("agent board overview", () => {
  test("classify maps steps to outputs", () => {
    expect(classify("Edit: src/a.ts")).toBe("changes");
    expect(classify("replace_file_content: a.go")).toBe("changes");
    expect(classify("Bash: git commit -m fix")).toBe("commits");
    expect(classify("Bash: Commit the website")).toBe("commits");
    expect(classify("Bash: lookout task done 12")).toBe("done");
    expect(classify("run_command: Mark T7 done")).toBe("done");
    expect(classify("Bash: Run the tests")).toBeUndefined();
    expect(classify("Read: commit.go")).toBeUndefined();
    expect(classify(undefined)).toBeUndefined();
  });

  test("agents, projects, strips and outputs come from the last 24h", () => {
    const ps = [
      proj("shop", { today: 2, lastDate: TODAY, last: "Add discount codes", dirty: 3, look: { direction: "", dirText: "", open: [], doing: [], done: [{ id: 9, title: "Cart drawer", date: TODAY, done: true }, { id: 8, title: "Old", date: "2020-01-01", done: true }], done7: 1, stale: [], memory: "", log: [], map: "" } }),
      proj("api"),
      proj("idle"),
      proj("old", { bucket: "Archive" }),
    ];
    const ss = [
      sess("a", "claude", "shop", 5_000, ["Read: a.ts", "Edit: a.ts", "Bash: git commit -m x"]),
      sess("b", "agy", "shop", 10_000, ["view_file: b.ts"]),
      sess("c", "claude", "api", 600_000, ["Read: x.go"]),
      sess("d", "claude", "old", 5_000, ["Read: y"]),
      sess("e", "agy", "api", 2 * 86400_000, ["Read: ancient"]),
    ];
    const o = buildOverview(ps, ss, NOW);
    expect(o.agents.map((a) => [a.id, a.name, a.sessions, a.updates, a.working])).toEqual([["agy", "Antigravity", 1, 1, true], ["claude", "Claude Code", 3, 5, true]]);
    expect(o.projects.map((p) => p.name)).toEqual(["api", "shop"]); // api's agent went quiet, so it waits on you
    const shop = o.projects[1]!;
    expect(shop.agents).toEqual(["claude", "agy"]);
    expect(shop.updates).toBe(4);
    expect(shop.latest?.text).toBe("Bash: git commit -m x");
    expect(shop.latest?.out).toBe("commits");
    expect(shop.outs).toEqual(["commits", "done", "changes"]);
    expect(o.projects[0]!.working).toBe(false);
    expect(o.projects[0]!.need?.kind).toBe("agent");
    expect(shop.need).toBeUndefined();
    expect(o.outputs.map((x) => [x.kind, x.count, x.latest])).toEqual([["commits", 2, "Add discount codes"], ["done", 1, "T9 Cart drawer"], ["changes", 3, "in 1 project"]]);
    expect(o.more).toEqual([]);
  });

  test("a project waiting on you turns red and comes first; extra projects fold into more", () => {
    const ps = Array.from({ length: 8 }, (_, i) => proj("p" + i));
    const ss = ps.map((p, i) => sess("s" + i, "claude", p.name, i === 5 ? 120_000 : 5_000, i === 5 ? ["💬 Should I return 429?"] : ["Read: x"]));
    const o = buildOverview(ps, ss, NOW);
    expect(o.projects.length).toBe(MAX_PROJECTS - 1);
    expect(o.projects[0]!.name).toBe("p5"); // waiting on you leads; the rest by name
    expect(needText(o.projects[0]!.need!)).toEqual({ who: "@claude asks", text: "Should I return 429?" });
    expect(o.more.length).toBe(3);
    const rest = o.projects.slice(1).map((p) => p.name);
    expect(rest).toEqual([...rest].sort());
  });

  test("a project with only a Doing task still shows; nothing at all hides it", () => {
    const o = buildOverview([proj("a", {}, [{ id: 1, title: "x" }]), proj("b")], [], NOW);
    expect(o.projects.map((p) => p.name)).toEqual(["a"]);
    expect(o.agents).toEqual([]);
  });
});
