// Live agents engine: SSE (/events), Amie-styled session cards, 24h token/cache summary, and surgical timestamp ticks.
(() => {
  const L = window.Lookout;
  const E = L.esc;
  const S = new Map();
  let got = false, agentF = "", stateF = "", showEnded = false, lastSig = "";

  const sessState = (s) => { const a = Date.now() - s.last; return a < 60000 ? "working" : a < 1800000 ? "idle" : "ended"; };
  const recent = () => [...S.values()].filter((s) => Date.now() - s.last < 86400000).sort((a, b) => (sessState(b) === "working") - (sessState(a) === "working") || b.last - a.last);

  function parseAction(raw) {
    let text = String(raw || ""), sub = false;
    if (text.startsWith("↳ ")) { sub = true; text = text.slice(2); }
    if (text.startsWith("💬 ")) return { sub, cls: "tool-chat", tag: "reply", body: text.slice(2).trim() };
    const m = text.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
    if (!m) return { sub, cls: "", tag: "", body: text };
    const name = m[1], rest = m[2];
    let cls = "";
    if (/^(Edit|Write|NotebookEdit|edit_file|write_file|replace_file_content|multi_replace_file_content)$/i.test(name)) cls = "tool-edit";
    else if (/^(Bash|run_command|command_status|send_command_input)$/i.test(name)) cls = "tool-run";
    else if (/^(Read|Grep|Glob|read_file|grep_search|find_by_name|list_dir|view_file)$/i.test(name)) cls = "tool-read";
    return { sub, cls, tag: name, body: rest };
  }

  function actionRowHTML(a) {
    const p = parseAction(a.a);
    return `${p.sub ? `<span class="tool-b tool-sub">sub</span>` : ""}${p.tag ? `<span class="tool-b ${p.cls}">${E(p.tag)}</span>` : ""}<span class="cur-txt">${L.mdInline(p.body)}</span>${a.t ? `<span class="cur-ts ago" data-ts="${a.t}">${L.ago(a.t)}</span>` : ""}`;
  }

  function tokHTML(s) {
    const t = s.tokens || {}, i = (t.in || 0) + (t.cacheWrite || 0), c = t.cacheRead || 0, o = t.out || 0;
    if (!i && !c && !o && !s.model) return "";
    const pct = (i + c) > 0 ? Math.round((c / (i + c)) * 100) : 0;
    return `<div class="tok">${s.model ? `<span class="mdl">${E(s.model)}</span>` : ""}<span>in ${L.fmtK(i)}</span><span>cached ${L.fmtK(c)}${(i + c) > 0 ? ` (${pct}%)` : ""}</span><span>out ${L.fmtK(o)}</span></div>`;
  }

  function sessHTML(s, open) {
    const st = sessState(s), cur = s.actions?.[s.actions.length - 1];
    return `<article class="sess ${st}" data-sid="${E(s.id)}">
      <div class="row">
        <span class="dot ${st}" aria-hidden="true"></span>
        <a class="proj" href="#p/${encodeURIComponent(s.project)}">${E(s.project)}</a>
        <span class="badge badge-sm badge-soft font-semibold badge-primary">${E(s.agent)}</span>
        <span class="ago" data-ts="${s.last}">${st}, ${L.ago(s.last)}</span>
      </div>
      ${s.prompt ? `<p class="p">“${E(s.prompt)}”</p>` : ""}
      ${tokHTML(s)}
      ${cur ? `<div class="cur">${actionRowHTML(cur)}</div>` : ""}
      <details data-id="${E(s.id)}"${open ? " open" : ""}>
        <summary>Last ${s.actions.length} steps${s.files?.length ? `, ${s.files.length} files edited` : ""}</summary>
        <ol>${s.actions.slice().reverse().map((a) => `<li>${actionRowHTML(a)}</li>`).join("")}</ol>
        ${s.files?.length ? `<div class="files-row">${s.files.map((f) => `<span class="badge badge-sm badge-soft font-mono">${E(f)}</span>`).join("")}</div>` : ""}
      </details>
    </article>`;
  }

  window.LookoutSessionHTML = sessHTML;

  function draw(force = false) {
    if (!got) return;
    const all = recent();
    const list = all.filter((s) => {
      if (agentF && s.agent !== agentF) return false;
      if (stateF && sessState(s) !== stateF) return false;
      return true;
    });

    const sig = list.map((s) => s.id + ":" + sessState(s) + ":" + s.last + ":" + s.actions.length).join("|") + "::" + agentF + ":" + stateF + ":" + showEnded;
    if (!force && sig === lastSig) {
      document.querySelectorAll("#sessions [data-ts]").forEach((el) => {
        const ts = +el.dataset.ts;
        if (!ts) return;
        const art = el.closest(".sess");
        const isHeader = el.classList.contains("ago") && el.parentElement.classList.contains("row");
        el.textContent = isHeader && art ? `${sessState({ last: ts })}, ${L.ago(ts)}` : L.ago(ts);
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

    const headHTML = `<div class="page-head"><div><h1>Agents</h1><p class="page-prose">${workN} working · ${idleN} idle · ${all.length} session${all.length === 1 ? "" : "s"} in the last 24h</p></div></div>
    <div class="stats stats-vertical mb-[18px] w-full rounded-2xl border border-base-content/10 bg-base-100 shadow-xs sm:stats-horizontal">
      <div class="stat py-3"><div class="stat-title text-[11.5px]">Working now</div><div class="stat-value num text-xl text-success">${workN}</div></div>
      <div class="stat py-3"><div class="stat-title text-[11.5px]">Idle (&lt;30m)</div><div class="stat-value num text-xl text-warning">${idleN}</div></div>
      <div class="stat py-3"><div class="stat-title text-[11.5px]">24h Tokens</div><div class="stat-value num text-xl">${L.fmtK(tokIn + tokCached + tokOut)}</div><div class="stat-desc">in ${L.fmtK(tokIn)} · out ${L.fmtK(tokOut)}</div></div>
      <div class="stat py-3"><div class="stat-title text-[11.5px]">Cache hit rate</div><div class="stat-value num text-xl">${cachePct}%</div><progress class="progress progress-primary mt-1 h-1.5 w-[110px]" value="${cachePct}" max="100"></progress></div>
    </div>`;

    const agents = [...new Set(all.map((s) => s.agent))].sort();
    const filterHTML = `<div class="pill-bar">
      <div class="pill-group">
        <button type="button" class="pill-btn" data-ag="" aria-pressed="${agentF === ""}">All agents</button>
        ${agents.map((a) => `<button type="button" class="pill-btn" data-ag="${E(a)}" aria-pressed="${agentF === a}">${E(a)}</button>`).join("")}
      </div>
      <div class="pill-group">
        ${[["", "All"], ["working", "Working"], ["idle", "Idle"], ["ended", "Ended"]].map(([k, lbl]) =>
          `<button type="button" class="pill-btn" data-st="${k}" aria-pressed="${stateF === k}">${lbl}</button>`
        ).join("")}
      </div>
    </div>`;

    if (all.length === 0) {
      root.innerHTML = `<div class="ag-wrap">${headHTML}<div class="empty"><h3>No agent activity</h3><p>Claude Code and Antigravity sessions from the last 24 hours show up here.</p></div></div>`;
      return;
    }

    const groups = [["working", "Working"], ["idle", "Idle"], ["ended", "Ended"]].map(([k, title]) => {
      const g = list.filter((s) => sessState(s) === k);
      if (!g.length) return "";
      const hasActive = list.some((s) => sessState(s) !== "ended");
      if (k === "ended" && hasActive && !showEnded && stateF !== "ended") {
        return `<button type="button" class="ended-toggle btn btn-ghost btn-sm" id="toggle-ended">Show ${g.length} ended sessions ▸</button>`;
      }
      return `<section style="margin-bottom:22px"><div class="sec-h"><h4>${title} <span class="num">${g.length}</span></h4>${k === "ended" && hasActive ? `<button type="button" class="ended-toggle btn btn-ghost btn-sm" id="toggle-ended" style="margin:0">Hide ▾</button>` : ""}</div><div class="sess-list">${g.map((s) => sessHTML(s, open.has(s.id))).join("")}</div></section>`;
    }).join("");

    root.innerHTML = `<div class="ag-wrap">${headHTML}${filterHTML}${groups || `<div class="empty"><h3>No matching sessions</h3><p>Clear filters to see all 24h sessions.</p></div>`}</div>`;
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
    if (c) { c.textContent = on ? "live" : "reconnecting"; c.className = on ? "conn on" : "conn"; }
    document.getElementById("brand-dot")?.classList.toggle("on", on);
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
