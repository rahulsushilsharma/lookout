// Live agents engine: SSE (/events), daisyUI session cards, 24h token/cache summary, and surgical timestamp ticks.
(() => {
  const L = window.Lookout;
  const E = L.esc;
  const S = new Map();
  let got = false, agentF = "", stateF = "", showEnded = false, lastSig = "", lastStateSig = "";

  const sessState = (s) => { const a = Date.now() - s.last; return a < 60000 ? "working" : a < 1800000 ? "idle" : "ended"; };
  const recent = () => [...S.values()].filter((s) => Date.now() - s.last < 86400000).sort((a, b) => (sessState(b) === "working") - (sessState(a) === "working") || b.last - a.last);

  function parseAction(raw) {
    let text = String(raw || ""), sub = false;
    if (text.startsWith("↳ ")) { sub = true; text = text.slice(2); }
    if (text.startsWith("💬 ")) return { sub, cls: "badge-success", tag: "reply", body: text.slice(2).trim() };
    const m = text.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
    if (!m) return { sub, cls: "", tag: "", body: text };
    const name = m[1], rest = m[2];
    let cls = "";
    if (/^(Edit|Write|NotebookEdit|edit_file|write_file|replace_file_content|multi_replace_file_content)$/i.test(name)) cls = "badge-primary";
    else if (/^(Bash|run_command|command_status|send_command_input)$/i.test(name)) cls = "badge-warning";
    else if (/^(Read|Grep|Glob|read_file|grep_search|find_by_name|list_dir|view_file)$/i.test(name)) cls = "badge-secondary";
    return { sub, cls, tag: name, body: rest };
  }

  function actionRowHTML(a) {
    const p = parseAction(a.a);
    return `${p.sub ? `<span class="badge badge-xs badge-ghost uppercase">sub</span>` : ""}${p.tag ? `<span class="badge badge-xs badge-soft ${p.cls} shrink-0 uppercase">${E(p.tag)}</span>` : ""}<span class="min-w-0 flex-1">${L.mdInline(p.body)}</span>${a.t ? `<span class="shrink-0 text-[11px] text-base-content/50" data-ts="${a.t}">${L.ago(a.t)}</span>` : ""}`;
  }

  function tokHTML(s) {
    const t = s.tokens || {}, i = (t.in || 0) + (t.cacheWrite || 0), c = t.cacheRead || 0, o = t.out || 0;
    if (!i && !c && !o && !s.model) return "";
    const pct = (i + c) > 0 ? Math.round((c / (i + c)) * 100) : 0;
    return `<div class="flex flex-wrap items-center gap-2.5 font-mono text-[11.5px] text-base-content/50">${s.model ? `<span class="font-semibold text-base-content/70">${E(s.model)}</span>` : ""}<span>in ${L.fmtK(i)}</span><span>cached ${L.fmtK(c)}${(i + c) > 0 ? ` (${pct}%)` : ""}</span><span>out ${L.fmtK(o)}</span>${s.ctx ? `<span class="font-semibold text-base-content/70">ctx ${L.fmtK(s.ctx)}</span>` : ""}</div>`;
  }

  function sessHTML(s, open) {
    const st = sessState(s), cur = s.actions?.[s.actions.length - 1];
    const dot = st === "working" ? "status-neutral" : st === "idle" ? "status-warning" : "";
    const card = `<article class="card card-border bg-base-100 text-base-content" data-sid="${E(s.id)}">
      <div class="card-body gap-2.5 p-4">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <span class="status ${dot}" aria-hidden="true"></span>
          <a class="link link-hover font-bold text-base-content" href="#p/${encodeURIComponent(s.project)}">${E(s.project)}</a>
          <span class="badge badge-sm badge-soft badge-primary">${E(s.agent)}</span>
          <span class="text-xs text-base-content/50" data-ts="${s.last}" data-hdr>${st}, ${L.ago(s.last)}</span>
        </div>
        ${s.prompt ? `<p class="text-[13.5px] text-base-content/70">“${E(s.prompt)}”</p>` : ""}
        ${tokHTML(s)}
        ${cur ? `<div class="flex items-center gap-2 rounded-box bg-base-200 px-3 py-2 font-mono text-xs [overflow-wrap:anywhere]">${actionRowHTML(cur)}</div>` : ""}
        <details class="collapse collapse-arrow border border-base-content/10" data-id="${E(s.id)}"${open ? " open" : ""}>
          <summary class="collapse-title min-h-0 py-2.5 text-xs font-semibold">Last ${s.actions.length} steps${s.files?.length ? `, ${s.files.length} files edited` : ""}</summary>
          <div class="collapse-content">
            <ul class="flex flex-col gap-1.5">${s.actions.slice().reverse().map((a) => `<li class="flex items-baseline gap-2 font-mono text-[11.5px] text-base-content/70 [overflow-wrap:anywhere]">${actionRowHTML(a)}</li>`).join("")}</ul>
            ${s.files?.length ? `<div class="mt-2 flex flex-wrap gap-1">${s.files.map((f) => `<span class="badge badge-sm badge-ghost font-mono">${E(f)}</span>`).join("")}</div>` : ""}
          </div>
        </details>
      </div>
    </article>`;
    return st === "working" ? `<div class="aura text-primary block min-w-0">${card}</div>` : card;
  }

  window.LookoutSessionHTML = sessHTML;

  function draw(force = false) {
    if (!got) return;
    const all = recent();
    if (agentF && !all.some((s) => s.agent === agentF)) agentF = "";
    const stateSig = all.map((s) => s.id + ":" + sessState(s)).join("|");
    if (!force && stateSig !== lastStateSig) {
      lastStateSig = stateSig;
      L.setSessions(S);
    } else if (force) {
      lastStateSig = stateSig;
    }

    const list = all.filter((s) => {
      if (agentF && s.agent !== agentF) return false;
      if (stateF && sessState(s) !== stateF) return false;
      return true;
    });

    const sig = all.map((s) => s.id + ":" + sessState(s) + ":" + s.last + ":" + s.actions.length).join("|") + "::" + agentF + ":" + stateF + ":" + showEnded;
    if (!force && sig === lastSig) {
      document.querySelectorAll("#sessions [data-ts]").forEach((el) => {
        const ts = +el.dataset.ts;
        if (!ts) return;
        el.textContent = el.hasAttribute("data-hdr") ? `${sessState({ last: ts })}, ${L.ago(ts)}` : L.ago(ts);
      });
      return;
    }
    lastSig = sig;

    const root = document.getElementById("sessions");
    if (!root) return;
    const open = new Set([...root.querySelectorAll("details[open]")].map((d) => d.dataset.id));

    let workN = 0, idleN = 0, tokIn = 0, tokCached = 0, tokOut = 0;
    for (const s of all) {
      const st = sessState(s);
      if (st === "working") workN++;
      else if (st === "idle") idleN++;
      const t = s.tokens || {};
      tokIn += (t.in || 0) + (t.cacheWrite || 0);
      tokCached += (t.cacheRead || 0);
      tokOut += (t.out || 0);
    }
    const cachePct = (tokIn + tokCached) > 0 ? Math.round((tokCached / (tokIn + tokCached)) * 100) : 0;

    const headHTML = `${L.pageHead("Agents", `${workN} working · ${idleN} idle · ${all.length} session${all.length === 1 ? "" : "s"} in the last 24h`)}
    <div class="stats stats-vertical mb-5 w-full border border-base-content/10 bg-base-100 sm:stats-horizontal">
      <div class="stat py-3"><div class="stat-title text-[11.5px]">Working now</div><div class="stat-value tabular-nums text-xl text-primary">${workN}</div></div>
      <div class="stat py-3"><div class="stat-title text-[11.5px]">Idle (&lt;30m)</div><div class="stat-value tabular-nums text-xl text-warning">${idleN}</div></div>
      <div class="stat py-3"><div class="stat-title text-[11.5px]">24h Tokens</div><div class="stat-value tabular-nums text-xl">${L.fmtK(tokIn + tokCached + tokOut)}</div><div class="stat-desc">in ${L.fmtK(tokIn)} · out ${L.fmtK(tokOut)}</div></div>
      <div class="stat py-3"><div class="stat-title text-[11.5px]">Cache hit rate</div><div class="stat-value tabular-nums text-xl">${cachePct}%</div><progress class="progress progress-primary mt-1 h-1.5 w-[110px]" value="${cachePct}" max="100"></progress></div>
    </div>`;

    const agents = [...new Set(all.map((s) => s.agent))].sort();
    const filterHTML = `<div class="mb-5 flex flex-wrap items-center gap-2">
      ${L.pills("data-ag", [["", "All agents"], ...agents.map((a) => [a, a])], agentF)}
      ${L.pills("data-st", [["", "All"], ["working", "Working"], ["idle", "Idle"], ["ended", "Ended"]], stateF)}
    </div>`;

    if (all.length === 0) {
      root.innerHTML = `<div class="mx-auto max-w-4xl">${headHTML}${L.empty("No agent activity", "Claude Code and Antigravity sessions from the last 24 hours show up here.")}</div>`;
      return;
    }

    const groups = [["working", "Working"], ["idle", "Idle"], ["ended", "Ended"]].map(([k, title]) => {
      const g = list.filter((s) => sessState(s) === k);
      if (!g.length) return "";
      const hasActive = list.some((s) => sessState(s) !== "ended");
      if (k === "ended" && hasActive && !showEnded && stateF !== "ended") {
        return `<button type="button" class="btn btn-ghost btn-sm" id="toggle-ended">Show ${g.length} ended sessions ▸</button>`;
      }
      return `<section class="mb-6">${L.secH(`${title} <span class="tabular-nums">${g.length}</span>`, k === "ended" && hasActive ? `<button type="button" class="btn btn-ghost btn-xs" id="toggle-ended">Hide ▾</button>` : "")}<div class="flex flex-col gap-3">${g.map((s) => sessHTML(s, open.has(s.id))).join("")}</div></section>`;
    }).join("");

    root.innerHTML = `<div class="mx-auto max-w-4xl">${headHTML}${filterHTML}${groups || L.empty("No matching sessions", "Clear filters to see all 24h sessions.")}</div>`;
  }

  document.addEventListener("click", (e) => {
    const ag = e.target.closest("#sessions [data-ag]");
    if (ag) { agentF = ag.dataset.ag; draw(true); return; }
    const st = e.target.closest("#sessions [data-st]");
    if (st) { stateF = st.dataset.st; draw(true); return; }
    if (e.target.closest("#toggle-ended")) { showEnded = !showEnded; draw(true); }
  });

  function setConn(on) {
    const c = document.getElementById("conn");
    if (c) c.className = on ? "status status-success" : "status status-warning";
    const t = document.getElementById("conn-txt");
    if (t) t.textContent = on ? "live" : "reconnecting";
  }

  function connect() {
    const es = new EventSource("/events");
    es.onopen = () => setConn(true);
    es.onerror = () => setConn(false);
    es.addEventListener("sessions", (e) => {
      got = true;
      for (const s of JSON.parse(e.data)) S.set(s.id, s);
      L.setSessions(S);
      draw(true);
    });
    es.addEventListener("projects", (e) => {
      L.setProjects(JSON.parse(e.data));
      draw();
    });
  }

  connect();
  setInterval(() => draw(false), 5000);
})();
