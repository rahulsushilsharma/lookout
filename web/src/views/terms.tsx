// The terminals of one project, shown on its page.
import { useLayoutEffect, useRef } from "preact/hooks";
import { waitingFor } from "../needs";
import { closeTab, connectTermd, focusTab, refit, termBusy, termConfigured, termCur, termHost, termTabs, termUp, termURL, xtermLoaded } from "../term";
import { Chip, IC, Icon, SecH } from "../ui";

function TerminalHost() {
  const ref = useRef<HTMLDivElement>(null);
  // Layout effect: focusTab focuses on the next frame, and only an attached terminal can take focus.
  useLayoutEffect(() => {
    ref.current!.appendChild(termHost);
    refit();
    const ro = new ResizeObserver(() => refit());
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} class="min-h-0 flex-1 bg-term p-2" />;
}

export function ProjectTerminals({ name }: { name: string }) {
  const tabs = termTabs.value.filter((t) => t.project === name);
  // The selected tab may belong to another project. Not keyed on termCur: showTab selects the next project's tab before its page opens.
  useLayoutEffect(() => {
    if (tabs.length && !tabs.some((t) => t.id === termCur.value)) focusTab(tabs[0]!.id, false);
  }, [name, tabs.map((t) => t.id).join()]);
  if (!termUp.value) return <TerminalsOff />;
  if (!tabs.length) return null;
  return (
    <section>
      <SecH title={`Terminals · ${tabs.length}`} />
      <div class="flex h-[420px] min-h-[200px] resize-y flex-col overflow-hidden rounded-md border border-line">
        <div class="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-2 py-1.5">
          {tabs.map((t, i) => (
            <span key={t.id} class={"flex h-7 shrink-0 items-center gap-1 rounded-md pr-1 pl-2.5 text-[12px] " + (t.id === termCur.value ? "bg-hover font-medium" : "text-muted hover:bg-hover")}>
              <button aria-pressed={t.id === termCur.value} onClick={() => focusTab(t.id)} title={waitingFor(t) || undefined}>{t.kind} {i + 1}</button>
              {waitingFor(t) && <Chip tone="warn">needs you</Chip>}
              <button class="rounded p-0.5 hover:bg-line" aria-label={`Close ${t.kind} ${i + 1}`} onClick={() => closeTab(t.id)}><Icon d={IC.x} size={12} /></button>
            </span>
          ))}
        </div>
        <TerminalHost />
      </div>
    </section>
  );
}

function TerminalsOff() {
  if (termBusy.value) return null;
  return (
    <details class="rounded-md border border-line px-3.5 py-2.5 text-ink-2">
      <summary class="cursor-pointer">{!termConfigured.value ? "Terminals are off" : xtermLoaded() ? "The terminal service is not answering" : "Could not load the terminal library"}</summary>
      <div class="mt-2 text-muted">
        {!termConfigured.value ? <>They need the optional terminal service. Run <code class="mono">lookout -root &lt;projects folder&gt; term</code>, then restart Lookout.</>
          : xtermLoaded() ? <>Lookout tried <code class="mono">{termURL.value}</code>. If you stopped it with Ctrl+Z, run <code class="mono">fg</code> in that terminal. If it is not running, start it with <code class="mono">lookout -root &lt;projects folder&gt; term</code>, or, if you installed it as a service, <code class="mono">systemctl --user start termd</code> (Linux), <code class="mono">launchctl kickstart gui/$(id -u)/lookout.term</code> (macOS), or <code class="mono">lookout -root &lt;projects folder&gt; term start</code> (Windows).</>
          : <>It comes from <code class="mono">cdn.jsdelivr.net</code>. Check your connection.</>}
        {termConfigured.value && <span class="mt-2 block"><button class="btn btn-sm" onClick={connectTermd}>Try again</button></span>}
      </div>
    </details>
  );
}
