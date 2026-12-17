// Projects list: Plane-style table, attention first, with bucket filter.
import { useState } from "preact/hooks";
import { href } from "../router";
import { projects, workingByProject, loose } from "../store";
import { Ago, Chip, Dot, Empty, IC, MdInline, ProjIcon } from "../ui";
import { hasAhead, needsAttention } from "../util";
import { Page, Pills } from "./common";

type F = "all" | "attention" | "lookout" | "Active" | "Archive";

export function ProjectsView() {
  const [f, setF] = useState<F>("all");
  const [q, setQ] = useState("");
  const working = workingByProject.value;
  const ps = projects.value
    .filter((p) => f === "all" ? p.bucket !== "Archive" : f === "attention" ? needsAttention(p) : f === "lookout" ? !!p.look : p.bucket === f)
    .filter((p) => !q || (p.name + " " + p.desc).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(working.has(b.name)) - Number(working.has(a.name)) || Number(needsAttention(b)) - Number(needsAttention(a)) || b.mtime - a.mtime);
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
              <th class="px-2 py-2 font-medium max-md:hidden">Stack</th>
              <th class="px-2 py-2 font-medium">Git</th>
              <th class="px-2 py-2 font-medium max-md:hidden">Tasks</th>
              <th class="px-2 py-2 font-medium max-lg:hidden">Last commit</th>
              <th class="px-4 py-2 text-right font-medium">Updated</th>
            </tr>
          </thead>
          <tbody>
            {ps.map((p) => {
              const open = (p.look?.open || []).length, doing = (p.look?.doing || []).length, stale = (p.look?.stale || []).length;
              return (
                <tr class="border-b border-row hover:bg-sunk">
                  <td class="px-4 py-2">
                    <a href={href({ view: "project", name: p.name, tab: "overview" })} class="flex items-center gap-2.5">
                      <ProjIcon p={p} size={22} />
                      <span class="min-w-0">
                        <span class="flex items-center gap-1.5 font-medium">{p.name}{working.has(p.name) && <Dot tone="ok" />}</span>
                        <MdInline src={(p.desc || p.bucket).replace(/^>\s*/, "")} class="block max-w-[46ch] truncate text-[12px] text-muted" />
                      </span>
                    </a>
                  </td>
                  <td class="px-2 py-2 max-md:hidden"><span class="flex flex-wrap gap-1">{(p.stack || []).slice(0, 3).map((s) => <Chip>{s}</Chip>)}</span></td>
                  <td class="px-2 py-2">
                    <span class="flex flex-wrap gap-1">
                      {!p.git && <span class="text-muted">—</span>}
                      {p.dirty > 0 && <Chip tone="warn">{p.dirty} changed</Chip>}
                      {hasAhead(p) && <Chip tone="accent">{p.ahead === "?" ? "no upstream" : "↑" + p.ahead}</Chip>}
                      {p.git && !needsAttention(p) && <span class="mono text-[12px] text-muted">{p.branch}</span>}
                    </span>
                  </td>
                  <td class="px-2 py-2 max-md:hidden">
                    {p.look ? <span class="flex gap-1">{doing > 0 && <Chip tone="warn">{doing} doing</Chip>}{open > 0 && <Chip>{open} open</Chip>}{stale > 0 && <Chip tone="bad">{stale} stale</Chip>}{!doing && !open && <span class="text-muted">—</span>}</span> : <span class="text-[12px] text-muted">no .lookout/</span>}
                  </td>
                  <td class="max-w-[32ch] truncate px-2 py-2 text-ink-2 max-lg:hidden">{p.last}</td>
                  <td class="px-4 py-2 text-right text-muted"><Ago ms={p.mtime} /></td>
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
