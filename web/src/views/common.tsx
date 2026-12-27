// Page frame: the white panel with a toolbar, used by Terminals.
import type { ComponentChildren } from "preact";
import { Icon } from "../ui";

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
