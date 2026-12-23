// Projects list: Plane-style table, attention first, with bucket filter.
import { useState } from "preact/hooks";
import { href } from "../router";
import { projects, waitingByProject, workingByProject, loose } from "../store";
import type { Look, Session } from "../types";
import { Ago, Chip, Empty, IC, MdInline, ProjIcon } from "../ui";
import { currentFocus, hasAhead, needsAttention } from "../util";
import { Page, Pills } from "./common";

type F = "all" | "attention" | "lookout" | "Active" | "Archive";

export function ProjectsView() {
  const [f, setF] = useState<F>("all");
  const [q, setQ] = useState("");
  const working = workingByProject.value, waiting = waitingByProject.value;
  const ps = projects.value
    .filter((p) => f === "all" ? p.bucket !== "Archive" : f === "attention" ? needsAttention(p) : f === "lookout" ? !!p.look : p.bucket === f)
    .filter((p) => !q || (p.name + " " + p.desc).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(working.has(b.name)) - Number(working.has(a.name)) || Number(waiting.has(b.name)) - Number(waiting.has(a.name)) || Number(needsAttention(b)) - Number(needsAttention(a)) || b.mtime - a.mtime);
  return (
    <Page icon={IC.grid} title="Projects" meta={`${ps.length} shown`}
      tools={<>
        <Pills label="Filter" value={f} onChange={setF} options={[["all", "All"], ["attention", "Needs attention"], ["lookout", "With .lookout/"], ["Active", "Active"], ["Archive", "Archive"]]} />
        <input class="field h-[26px] w-44 text-[12px]" placeholder="Search" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Search projects" />
      </>}>
      {!ps.length ? <Empty title="No projects match">Try another filter.</Empty> : (
        <table class="w-full border-collapse">
          <thead class="sticky top-0 bg-panel text-left text-[12px] text-muted">
            <tr class="border-b border-line">
              <th class="px-4 py-2 font-medium">Name</th>
              <th class="px-2 py-2 font-medium">State</th>
              <th class="px-2 py-2 font-medium max-xl:hidden">Current focus</th>
              <th class="px-2 py-2 font-medium max-md:hidden">Tasks</th>
              <th class="px-2 py-2 font-medium max-sm:hidden">Git</th>
              <th class="px-2 py-2 font-medium max-2xl:hidden">Stack</th>
              <th class="px-4 py-2 text-right font-medium max-sm:hidden">Updated</th>
            </tr>
          </thead>
          <tbody>
            {ps.map((p) => {
              const focus = currentFocus(p.look?.dirText);
              return (
                <tr class="border-b border-row hover:bg-sunk">
                  <td class="px-4 py-2">
                    <a href={href({ view: "project", name: p.name, tab: "overview" })} class="flex items-center gap-2.5">
                      <ProjIcon p={p} size={22} />
                      <span class="min-w-0">
                        <span class="flex items-center gap-1.5 font-medium">{p.name}</span>
                        <MdInline src={(p.desc || p.bucket).replace(/^>\s*/, "")} class="block max-w-[20ch] truncate 2xl:max-w-[34ch] text-[12px] text-muted" />
                      </span>
                    </a>
                  </td>
                  <td class="px-2 py-2"><AgentState working={working.get(p.name)} waiting={waiting.get(p.name)} /></td>
                  <td class="w-full px-2 py-2 text-ink-2 max-xl:hidden" title={focus}>{focus ? <MdInline src={focus} class="line-clamp-2 min-w-[180px]" /> : <span class="text-muted">—</span>}</td>
                  <td class="px-2 py-2 max-md:hidden">{p.look ? <TaskBar look={p.look} /> : <span class="whitespace-nowrap text-[12px] text-muted">no .lookout/</span>}</td>
                  <td class="px-2 py-2 max-sm:hidden">
                    <span class="flex flex-wrap gap-1 xl:flex-nowrap">
                      {!p.git && <span class="text-muted">—</span>}
                      {p.dirty > 0 && <Chip tone="warn">{p.dirty} changed</Chip>}
                      {hasAhead(p) && <Chip tone="accent">{p.ahead === "?" ? "no upstream" : "↑" + p.ahead}</Chip>}
                      {p.git && !needsAttention(p) && <span class="mono text-[12px] text-muted">{p.branch}</span>}
                    </span>
                  </td>
                  <td class="px-2 py-2 max-2xl:hidden"><span class="flex gap-1">{(p.stack || []).slice(0, 3).map((s) => <Chip>{s}</Chip>)}</span></td>
                  <td class="whitespace-nowrap px-4 py-2 text-right text-muted max-sm:hidden"><Ago ms={p.mtime} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {loose.value.length > 0 && f === "all" && <p class="px-4 py-3 text-[12px] text-muted">Loose files in root: {loose.value.join(", ")}</p>}
    </Page>
  );
}

function AgentState({ working, waiting }: { working?: Session[]; waiting?: Session[] }) {
  const list = working || waiting;
  if (!list) return <span class="text-muted">—</span>;
  return <Chip tone={working ? "ok" : "warn"}>@{[...new Set(list.map((s) => s.agent))].join(", @")} {working ? "working" : "waiting"}</Chip>;
}

function TaskBar({ look }: { look: Look }) {
  const done = (look.done || []).length, doing = (look.doing || []).length, stale = (look.stale || []).length;
  const total = done + doing + (look.open || []).length;
  if (!total) return <span class="text-[12px] text-muted">No tasks</span>;
  const text = `${done} of ${total} done, ${doing} doing`;
  return (
    <span class="flex items-center gap-2" title={text}>
      <span role="img" aria-label={text} class="flex h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-line">
        <span style={{ width: (done / total) * 100 + "%", background: "var(--color-dot-ok)" }} />
        <span style={{ width: (doing / total) * 100 + "%", background: "var(--color-dot-warn)" }} />
      </span>
      <span class="mono text-[12px] text-muted">{done}/{total}</span>
      {stale > 0 && <Chip tone="bad">{stale} stale</Chip>}
    </span>
  );
}
