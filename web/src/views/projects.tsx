// Projects: one row each, agents that need you or are working first. Archived projects stay folded.
import { useState } from "preact/hooks";
import { href } from "../router";
import { now, projects, sessions, sessionsLoaded } from "../store";
import { projectRows, type ProjectRow } from "../status";
import { termTabs } from "../term";
import { Ago, Empty, GitBadge, MdInline, ProjIcon, StatusChip } from "../ui";
import { currentFocus } from "../util";

export function ProjectsView() {
  const [archived, setArchived] = useState(false);
  if (!projects.value.length && !sessionsLoaded.value) return <p class="p-6 text-muted">Connecting…</p>;
  const rows = projectRows(projects.value, [...sessions.value.values()], now.value, termTabs.value);
  if (!rows.length) return <Empty title="No projects yet">Every folder inside the root folder is a project. Add one, then rescan.</Empty>;
  const old = (r: ProjectRow) => r.p?.bucket === "Archive" && !r.status;
  const hidden = rows.filter(old);
  return (
    <div class="mx-auto w-full max-w-[1100px] px-4 py-6">
      <h1 class="mb-4 text-[18px] font-semibold">Projects</h1>
      <div class="panel overflow-hidden">
        <table class="w-full table-fixed border-collapse">
          <thead class="text-left text-[12px] text-muted">
            <tr class="border-b border-line">
              <th class="px-4 py-2 font-medium">Project</th>
              <th class="w-28 px-2 py-2 font-medium">Agents</th>
              <th class="w-32 px-2 py-2 font-medium max-md:hidden">Tasks</th>
              <th class="w-44 px-2 py-2 font-medium max-md:hidden">Git</th>
              <th class="w-20 px-4 py-2 text-right font-medium max-sm:hidden">Updated</th>
            </tr>
          </thead>
          <tbody>{rows.filter((r) => archived || !old(r)).map((r) => <Row key={r.name} r={r} />)}</tbody>
        </table>
      </div>
      {hidden.length > 0 && <button class="btn mt-3" aria-expanded={archived} onClick={() => setArchived(!archived)}>{archived ? "Hide" : "Show"} {hidden.length} archived</button>}
    </div>
  );
}

function Row({ r }: { r: ProjectRow }) {
  const { p } = r;
  const doing = p?.look?.doing?.length || 0, open = p?.look?.open?.length || 0;
  const about = p ? currentFocus(p.look?.dirText) || p.desc.replace(/^>\s*/, "") : "Not a project folder";
  return (
    <tr class="border-b border-row last:border-0 hover:bg-sunk">
      <td class="px-4 py-2.5">
        <a href={href({ view: "project", name: r.name })} class="flex items-center gap-2.5">
          <ProjIcon p={p || { name: r.name.replace(/^\W+/, ""), stack: null }} size={24} />
          <span class="min-w-0 flex-1"><span class="block truncate font-medium">{r.name}</span>{about && <MdInline src={about} class="block truncate text-[12px] text-muted" />}</span>
        </a>
      </td>
      <td class="px-2">{r.status ? <StatusChip s={r.status} /> : <span class="text-muted">–</span>}</td>
      <td class="px-2 text-ink-2 max-md:hidden">{doing + open ? [doing && `${doing} doing`, open && `${open} open`].filter(Boolean).join(", ") : <span class="text-muted">–</span>}</td>
      <td class="px-2 max-md:hidden">{p && <GitBadge p={p} />}</td>
      <td class="px-4 text-right text-muted max-sm:hidden"><Ago ms={Math.max(p?.mtime || 0, r.sessions[0]?.last || 0)} /></td>
    </tr>
  );
}
