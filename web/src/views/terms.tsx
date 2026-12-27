// Terminals: the full-page view and the tab bar the bottom dock shares.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { waitingFor } from "../needs";
import { go } from "../router";
import { projects } from "../store";
import { closeTab, connectTermd, focusTab, launch, refit, setDocked, termBusy, termConfigured, termCur, termHost, termTabs, termUp, termURL, xtermLoaded } from "../term";
import { Chip, Empty, IC, Icon } from "../ui";
import { Page } from "./common";

export function TerminalHost({ class: cls = "" }: { class?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // Layout effect: focusTab focuses on the next frame, and only an attached terminal can take focus.
  useLayoutEffect(() => {
    ref.current!.appendChild(termHost);
    refit();
    const ro = new ResizeObserver(() => refit());
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} class={"min-h-0 flex-1 bg-term p-2 " + cls} />;
}

export function TabBar({ docked }: { docked?: boolean }) {
  return (
    <div role="tablist" class="flex items-center gap-1 overflow-x-auto border-b border-line px-2 py-1.5">
      {termTabs.value.map((t) => (
        <span role="tab" aria-selected={t.id === termCur.value} class={"flex h-7 max-w-52 items-center gap-1 rounded-md pl-2.5 pr-1 text-[12px] " + (t.id === termCur.value ? "bg-hover font-medium" : "text-muted hover:bg-hover")}>
          <button class="truncate" onClick={() => focusTab(t.id)} title={`${t.project} · ${t.kind}${waitingFor(t) && ": " + waitingFor(t)}`}>{t.project} · {t.kind}</button>
          {waitingFor(t) && <Chip tone="bad">waiting</Chip>}
          <button class="rounded p-0.5 hover:bg-line" aria-label={`Close ${t.project} ${t.kind}`} onClick={() => closeTab(t.id)}><Icon d={IC.x} size={12} /></button>
        </span>
      ))}
      <span class="ml-auto flex gap-1">
        {docked ? <>
          <button class="btn btn-sm" onClick={() => { setDocked(false); go({ view: "terms" }); }}>Full view</button>
        </> : termTabs.value.length > 0 && <button class="btn btn-sm" onClick={() => { setDocked(true); go({ view: "board", name: "" }); }}>Dock bottom</button>}
      </span>
    </div>
  );
}

function TerminalsOff() {
  if (!termConfigured.value) return <Empty title="Terminal tabs are off">They need the optional terminal service. Run <code class="mono">lookout -root &lt;projects folder&gt; term</code>, then restart Lookout.</Empty>;
  if (termBusy.value) return <Empty title="Connecting to the terminal service" />;
  return (
    <Empty title={xtermLoaded() ? "The terminal service is not answering" : "Could not load the terminal library"}>
      {xtermLoaded()
        ? <>Lookout tried <code class="mono">{termURL.value}</code>. Start it with <code class="mono">lookout -root &lt;projects folder&gt; term</code>, or, if you installed it as a service, <code class="mono">systemctl --user start termd</code> (Linux), <code class="mono">launchctl kickstart gui/$(id -u)/lookout.term</code> (macOS), or <code class="mono">lookout -root &lt;projects folder&gt; term start</code> (Windows).</>
        : <>It comes from <code class="mono">cdn.jsdelivr.net</code>. Check your connection.</>}
      <span class="mt-3 block"><button class="btn btn-primary" onClick={connectTermd}>Try again</button></span>
    </Empty>
  );
}

export function TerminalsView() {
  const [picked, setProj] = useState("");
  const proj = picked || projects.value[0]?.name || ""; // projects may load after this view mounts
  return (
    <Page icon={IC.term} title="Terminals" meta={termTabs.value.length ? `${termTabs.value.length} open` : ""}
      tools={termUp.value && <>
        <select class="field h-[26px] text-[12px]" value={proj} onChange={(e) => setProj(e.currentTarget.value)} aria-label="Project">{projects.value.map((p) => <option value={p.name}>{p.name}</option>)}</select>
        {(["shell", "claude", "agy"] as const).map((k) => <button class={"btn btn-sm " + (k === "shell" ? "btn-primary" : "")} onClick={() => launch(proj, k)}>{k === "shell" ? "New terminal" : k}</button>)}
      </>}>
      {!termUp.value ? <TerminalsOff />
        : !termTabs.value.length ? <Empty title="No terminals open">Pick a project and open a shell, Claude or Agy.</Empty>
        : <div class="flex h-full flex-col"><TabBar /><TerminalHost /></div>}
    </Page>
  );
}
