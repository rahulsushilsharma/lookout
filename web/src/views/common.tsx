// Page frame (the white panel with a toolbar) and the agent session card.
import type { ComponentChildren } from "preact";
import { now } from "../store";
import type { Session } from "../types";
import { Ago, Avatar, Chip, Dot, IC, Icon } from "../ui";
import { fmtK, parseAction, sessState } from "../util";
import { launch, termUp } from "../term";
import { openProject } from "../router";

export const Panel = ({ header, children }: { header: ComponentChildren; children: ComponentChildren }) => (
  <section class="panel flex min-h-0 flex-1 flex-col overflow-hidden">
    {header}
    <div class="min-h-0 flex-1 overflow-y-auto">{children}</div>
  </section>
);

export function Page({ icon, title, meta, tools, children }: { icon: string; title: ComponentChildren; meta?: ComponentChildren; tools?: ComponentChildren; children: ComponentChildren }) {
  return (
    <Panel header={
      <div class="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        <Icon d={icon} class="text-muted" />
        <h1 class="text-[14px] font-semibold">{title}</h1>
        {meta && <span class="text-muted">{meta}</span>}
        <div class="ml-auto flex flex-wrap items-center gap-2">{tools}</div>
      </div>
    }>{children}</Panel>
  );
}

export function Pills<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div class="flex gap-1" role="group" aria-label={label}>
      {options.map(([v, l]) => <button class="pill" aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

const KIND_TONE = { edit: "accent", run: "warn", read: "idle", reply: "ok", "": "idle" } as const;

export function SessionCard({ s, showProject = true }: { s: Session; showProject?: boolean }) {
  const st = sessState(s, now.value);
  const acts = (s.actions || []).slice(-6).reverse();
  const tok = s.tokens || {};
  return (
    <article class="rounded-lg border border-line bg-panel">
      <header class="flex flex-wrap items-center gap-2 border-b border-row px-3.5 py-2.5">
        <Avatar agent={s.agent} size={22} />
        <span class="font-semibold">@{s.agent}</span>
        {showProject && <button class="chip hover:bg-hover" onClick={() => openProject(s.project, "sessions")}>{s.project}</button>}
        <span class="flex items-center gap-1.5 text-[12px]"><Dot tone={st === "working" ? "ok" : st === "idle" ? "warn" : "idle"} />{st}</span>
        <span class="ml-auto text-[12px] text-muted"><Ago ms={s.last} suffix /></span>
      </header>
      <div class="px-3.5 py-2.5">
        {s.prompt && <p class="mb-2 line-clamp-2 text-ink-2">“{s.prompt}”</p>}
        <ul class="flex flex-col gap-1">
          {acts.map((a) => {
            const p = parseAction(a.a);
            return (
              <li class={"flex min-w-0 items-center gap-2 text-[12px] " + (p.sub ? "pl-4" : "")}>
                {p.tag && <Chip tone={KIND_TONE[p.kind]}>{p.tag}</Chip>}
                <span class="mono min-w-0 flex-1 truncate text-ink-2" title={p.body}>{p.body}</span>
              </li>
            );
          })}
          {!acts.length && <li class="text-[12px] text-muted">No actions yet</li>}
        </ul>
      </div>
      <footer class="flex flex-wrap items-center gap-3 border-t border-row px-3.5 py-2 text-[12px] text-muted">
        {s.model && <span class="mono">{s.model}</span>}
        {s.ctx ? <span title="Context in use">ctx {fmtK(s.ctx)}</span> : null}
        <span title="Input / output tokens">{fmtK((tok.in || 0) + (tok.cacheRead || 0) + (tok.cacheWrite || 0))} in · {fmtK(tok.out)} out</span>
        {(s.files || []).length > 0 && <span title={(s.files || []).join("\n")}>{(s.files || []).length} files</span>}
        {termUp.value && <button class="btn btn-sm ml-auto" onClick={() => launch(s.project, s.agent === "claude" ? "claude" : "shell")}><Icon d={IC.term} size={12} />Open terminal</button>}
      </footer>
    </article>
  );
}
