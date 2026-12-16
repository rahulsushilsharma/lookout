// Lookout Amie Studio: warm minimalism, multi-pane split workspace, bento gallery, centered todo sheet, Spotlight ⌘K.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const isLive = document.body.classList.contains("live");
  const BUCKETS = ["Active", "Recent", "Dormant", "Archive"];
  const SCALES = ["am-sky", "am-mint", "am-rose", "am-amber", "am-violet", "am-teal", "am-indigo", "am-coral", "am-lime", "am-pink"];
  const STACK_SCALE = { go: "am-sky", android: "am-mint", rust: "am-coral", python: "am-indigo", bun: "am-amber", node: "am-lime", cloudflare: "am-amber", firebase: "am-rose", "c++": "am-violet", static: "am-teal" };

  let boot = { root: "", projects: [], loose: [], scannedAt: Date.now() };
  try { boot = JSON.parse($("#boot")?.textContent || "{}"); } catch {}

  const state = {
    root: boot.root || "",
    projects: boot.projects || [],
    loose: boot.loose || [],
    sessions: new Map(),
    view: "studio",
    studio: {
      selected: null,
      tab: "workspace",
      q: "",
      pill: "all", // all | active | att | look
      collapsed: localStorage.getItem("lookout-st-col") === "1",
      mobileDetail: false,
      editingDoc: null,
      mapFilter: "",
    },
    gallery: { bucket: "", stack: "", lookOnly: false, sort: "recent" },
    taskFilter: { status: "active", project: "", owner: "", label: "" },
    openStartMenu: null,
    cmdkIdx: 0,
  };

  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const mdInline = (s) => esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?!\w)/g, "$1<i>$2</i>");

  function mdBlock(src) {
    if (!src) return "";
    let out = "", inList = false;
    const closeList = () => { if (inList) { out += "</ul>"; inList = false; } };
    for (const raw of src.split("\n")) {
      const t = raw.trim();
      if (!t || t.startsWith("# ")) { closeList(); continue; }
      if (t.startsWith("#")) { closeList(); out += "<h5>" + mdInline(t.replace(/^#+\s*/, "")) + "</h5>"; }
      else if (t.startsWith("- ") || t.startsWith("* ")) { if (!inList) { out += "<ul>"; inList = true; } out += "<li>" + mdInline(t.slice(2)) + "</li>"; }
      else { closeList(); out += "<p>" + mdInline(t) + "</p>"; }
    }
    closeList();
    return out;
  }

  const ago = (ms) => {
    if (!ms) return "-";
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return Math.round(s) + "s";
    if (s < 3600) return Math.round(s / 60) + "m";
    if (s < 86400) return Math.round(s / 3600) + "h";
    const d = Math.round(s / 86400);
    return d < 30 ? d + "d" : new Date(ms).toISOString().slice(0, 10);
  };
  const fmtK = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n || 0);
  const needsAttention = (p) => p.dirty > 0 || (p.ahead && p.ahead !== "0");
  const sessState = (s) => { const a = Date.now() - s.last; return a < 60000 ? "working" : a < 1800000 ? "idle" : "ended"; };
  const recentSessions = () => [...state.sessions.values()].filter((s) => Date.now() - s.last < 86400000).sort((a, b) => (sessState(b) === "working") - (sessState(a) === "working") || b.last - a.last);

  function projectColor(p) {
    const s0 = p.stack?.[0];
    if (s0 && STACK_SCALE[s0]) return STACK_SCALE[s0];
    let h = 0;
    for (const ch of p.name || "") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return SCALES[h % SCALES.length];
  }

  function remoteURL(raw) {
    if (!raw || raw === "none") return "";
    if (/^https?:\/\//i.test(raw)) return raw;
    const ssh = raw.match(/^(?:[^@]+@)?([^:]+):(.+)$/);
    if (ssh && !raw.includes(" ")) return "https://" + ssh[1] + "/" + ssh[2].replace(/\.git$/, "");
    if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw)) return "https://github.com/" + raw;
    return "";
  }

  function knownOwners() {
    const set = new Set(["claude", "agy"]);
    for (const p of state.projects) {
      for (const arr of [p.look?.doing || [], p.look?.open || []]) {
        for (const t of arr) if (t.owner) set.add(t.owner);
      }
    }
    return [...set].sort();
  }

  function workingByProject() {
    const m = new Map();
    for (const s of recentSessions()) {
      if (sessState(s) !== "working") continue;
      if (!m.has(s.project)) m.set(s.project, []);
      m.get(s.project).push(s);
    }
    return m;
  }

  function allTasks() {
    const out = [];
    for (const p of state.projects) {
      if (!p.look) continue;
      const stale = new Set(p.look.stale || []);
      for (const [status, arr] of [["doing", p.look.doing || []], ["open", p.look.open || []], ["done", p.look.done || []]]) {
        for (const t of arr) out.push({ ...t, project: p.name, status, stale: status === "doing" && stale.has(t.id) });
      }
    }
    return out;
  }

  function toast(msg, kind = "ok") {
    const box = $("#toasts");
    if (!box) return;
    const el = document.createElement("div");
    el.className = kind === "err" ? "alert pointer-events-auto flex gap-2 rounded-full border-error/45 bg-base-100 py-2.5 text-[13px] font-semibold text-error shadow-xl" : "alert pointer-events-auto flex gap-2 rounded-full border-base-content/10 bg-base-100 py-2.5 text-[13px] font-semibold shadow-xl [&_.ic]:text-success";
    el.innerHTML = (kind === "err" ? "⚠ " : '<i class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 13l4 4L19 7"/></svg></i>') + "<span>" + esc(msg) + "</span>";
    box.appendChild(el);
    setTimeout(() => el.remove(), 2500);
  }

  async function api(path, body) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Lookout": "1" },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    if (data.payload) setProjects(data.payload);
    return data;
  }

  async function copyBrief(name, full) {
    try {
      const res = await fetch("/api/brief?project=" + encodeURIComponent(name) + (full ? "&full=1" : ""));
      if (!res.ok) throw new Error("No .lookout/ brief");
      const txt = await res.text();
      await navigator.clipboard.writeText(txt);
      toast(`Copied ${full ? "full " : ""}brief (~${Math.round(txt.length / 4)} tok)`);
    } catch (err) { toast(err.message, "err"); }
  }

  async function copyPath(name) {
    try {
      await navigator.clipboard.writeText(state.root.replace(/\/$/, "") + "/" + name);
      toast("Copied path");
    } catch (err) { toast(err.message, "err"); }
  }

  function currentTheme() {
    const saved = localStorage.getItem("lookout-theme");
    if (saved === "light" || saved === "dark") return saved;
    return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(mode) {
    if (mode === "light" || mode === "dark") {
      localStorage.setItem("lookout-theme", mode);
      document.documentElement.dataset.theme = mode;
    } else {
      localStorage.removeItem("lookout-theme");
      delete document.documentElement.dataset.theme;
      mode = "auto";
    }
    const btn = $("#theme-btn");
    if (btn) {
      const icons = {
        light: '<i class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg></i>',
        dark: '<i class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg></i>',
        auto: '<i class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg></i>',
      };
      btn.innerHTML = icons[mode] || icons.auto;
      btn.title = "Appearance: " + mode + " (click to cycle)";
    }
    dispatchEvent(new CustomEvent("lookout-theme", { detail: currentTheme() }));
  }

  function updateRailBadges() {
    const tasks = allTasks();
    const activeTasks = tasks.filter((t) => t.status === "doing" || t.status === "open").length;
    const staleCount = tasks.filter((t) => t.stale).length;
    const workCount = recentSessions().filter((s) => sessState(s) === "working").length;
    const setB = (id, v, hideZ = false) => { const el = $(id); if (el) { el.textContent = String(v); if (hideZ) el.hidden = !v; } };
    setB("#np", state.projects.length);
    setB("#ntk", activeTasks, true);
    if ($("#ntk-stale")) $("#ntk-stale").hidden = !staleCount;
    setB("#nb", workCount, true);
  }

  // Live updates re-render whole panes: keep typed-but-unsaved text, focus and open <details> when the pane shows the same thing.
  function rerender(root, key, html) {
    const same = root.dataset.key === key, act = document.activeElement;
    const vals = same ? $$("input[id],textarea[id],select[id]", root).map((el) => [el.id, el.value]) : [];
    const opened = new Map($$("details[data-id]", root).map((d) => [d.dataset.id, d.open]));
    const foc = same && act && root.contains(act) && act.id ? [act.id, act.selectionStart, act.selectionEnd] : null;
    root.innerHTML = html;
    root.dataset.key = key;
    for (const [id, v] of vals) { const el = root.querySelector("#" + id); if (el) el.value = v; }
    for (const d of $$("details[data-id]", root)) if (opened.has(d.dataset.id)) d.open = opened.get(d.dataset.id);
    if (foc) { const el = root.querySelector("#" + foc[0]); if (el) { el.focus(); try { el.setSelectionRange(foc[1], foc[2]); } catch {} } }
  }

  function taskRowHTML(t, showProject, workMap) {
    const activeAgent = workMap?.get(t.project)?.find((s) => s.agent === t.owner);
    return `<div class="task-row${t.done ? " is-done" : ""}">
      ${isLive ? `<button type="button" class="chk${t.done ? " done" : ""}" data-task-toggle="${esc(t.project)}:${t.id}:${t.done ? "reopen" : "done"}" aria-label="${t.done ? "Reopen" : "Complete"} task T${t.id}">${t.done ? "✓" : ""}</button>` : `<span class="chk${t.done ? " done" : ""}">${t.done ? "✓" : ""}</span>`}
      <div class="task-body">
        <div class="task-title">${t.id ? `<span class="num" style="color:var(--ink-3);margin-right:6px">T${t.id}</span>` : ""}${mdInline(t.title)}</div>
        <div class="task-meta">
          ${showProject ? `<button type="button" class="badge badge-sm badge-soft font-semibold badge-primary cursor-pointer" data-open-proj="${esc(t.project)}">${esc(t.project)}</button>` : ""}
          ${t.owner ? `<span class="badge badge-sm badge-soft font-semibold badge-primary">@${esc(t.owner)}</span>` : ""}
          ${(t.labels || []).map((l) => `<span class="badge badge-sm badge-soft font-semibold">#${esc(l)}</span>`).join("")}
          ${t.stale ? `<span class="badge badge-sm badge-soft font-semibold badge-warning">stale</span>` : ""}
          ${t.date ? `<span class="badge badge-sm badge-soft font-semibold">${esc(t.date)}</span>` : ""}
          ${activeAgent ? `<span class="badge badge-sm badge-soft font-semibold badge-success">● ${esc(activeAgent.agent)} live</span>` : ""}
        </div>
      </div>
      ${isLive && t.id ? `<div class="task-acts relative flex shrink-0 gap-1">
        ${t.status === "open" ? `<div class="start-wrap join relative">
          <button type="button" class="btn btn-xs join-item rounded-l-full" data-task-start="${esc(t.project)}:${t.id}:">Start</button>
          <button type="button" class="btn btn-xs join-item rounded-r-full px-1.5 text-[10px]" data-start-menu="${esc(t.project)}:${t.id}" aria-label="Choose owner">▾</button>
          ${state.openStartMenu === `${t.project}:${t.id}` ? `<ul class="menu menu-sm absolute top-[calc(100%+6px)] right-0 z-[35] min-w-[146px] rounded-box border border-base-content/10 bg-base-100 p-1 shadow-xl" role="menu">
            <li><button type="button" data-task-start="${esc(t.project)}:${t.id}:">Me (default)</button></li>
            ${knownOwners().map((o) => `<li><button type="button" data-task-start="${esc(t.project)}:${t.id}:${esc(o)}">@${esc(o)}</button></li>`).join("")}
          </ul>` : ""}
        </div>` : ""}
        ${t.status === "doing" ? `<button type="button" class="btn btn-xs rounded-full" data-task-reopen="${esc(t.project)}:${t.id}">Pause</button>` : ""}
      </div>` : ""}
    </div>`;
  }

  function renderStructureMap(mapText) {
    if (!mapText) return `<div class="am-card am-pad"><span class="st-desc">No structure map available.</span></div>`;
    const lines = mapText.split("\n").filter((l) => l && !l.startsWith("## "));
    const meta = [], files = [];
    for (const l of lines) l.startsWith("- ") ? files.push(l.slice(2)) : meta.push(l);
    const q = state.studio.mapFilter.trim().toLowerCase();
    const shown = q ? files.filter((f) => f.toLowerCase().includes(q)) : files;
    return `<div class="am-card">
      ${meta.length ? `<div class="map-meta">${meta.map(esc).join(" · ")}</div>` : ""}
      <input class="input input-ghost input-sm w-full rounded-none border-0 border-b border-base-content/10 bg-base-200 px-3.5 focus:bg-base-200" id="map-q" type="search" value="${esc(state.studio.mapFilter)}" placeholder="Filter files & symbols…" autocomplete="off">
      <div>${shown.length ? shown.map((f) => {
        const [left, right] = f.split(/:\s(.+)/);
        const isEntry = left.includes(" (entry)");
        return `<div class="map-row"><div class="map-file"><span>${esc(left.replace(" (entry)", ""))}</span>${isEntry ? `<span class="badge badge-sm badge-soft font-semibold badge-primary">entry</span>` : ""}</div>${right ? `<div class="map-syms">${esc(right)}</div>` : ""}</div>`;
      }).join("") : `<div class="am-pad st-desc">No matching files.</div>`}</div>
    </div>`;
  }

  function studioFilteredProjects() {
    const q = state.studio.q.trim().toLowerCase();
    return state.projects.filter((p) => {
      if (q) {
        const hay = (p.name + " " + p.desc + " " + (p.stack || []).join(" ") + " " + (p.branch || "") + " " + (p.look?.direction || "")).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (state.studio.pill === "active" && p.bucket !== "Active") return false;
      if (state.studio.pill === "att" && !needsAttention(p)) return false;
      if (state.studio.pill === "look" && !p.look) return false;
      return true;
    });
  }

  function renderStudioList(workMap) {
    $("#st-pills").innerHTML = [
      ["all", "All"],
      ["active", "Active"],
      ["att", "Attention"],
      ["look", ".lookout/"],
    ].map(([k, lbl]) => `<button type="button" class="pill-btn" data-st-pill="${k}" aria-pressed="${state.studio.pill === k}">${lbl}</button>`).join("");

    const list = studioFilteredProjects();
    const itemsEl = $("#st-items");
    const prevScroll = itemsEl.scrollTop;
    let html = "";

    const workingEntries = [...workMap.entries()];
    if (workingEntries.length && !state.studio.q && state.studio.pill === "all") {
      html += `<div class="st-grp"><span>Working Now</span><span class="num">${workingEntries.length}</span></div>`;
      for (const [projName, sessList] of workingEntries) {
        const p = state.projects.find((x) => x.name === projName);
        if (!p) continue;
        const cur = sessList[0]?.actions?.[sessList[0].actions.length - 1]?.a || "working";
        const on = state.studio.selected === p.name ? " on" : "";
        html += `<button type="button" class="st-row live-card am-mint${on}" data-select-proj="${esc(p.name)}">
          <div class="st-r1"><span class="p-dot live"></span><span class="st-name">${esc(p.name)}</span><span class="badge badge-sm badge-soft font-semibold badge-success">${esc(sessList.map((s) => s.agent).join(" · "))}</span></div>
          <div class="st-r2"><span class="st-desc">${esc(cur)}</span></div>
        </button>`;
      }
    }

    for (const b of BUCKETS) {
      const grp = list.filter((p) => p.bucket === b);
      if (!grp.length) continue;
      html += `<div class="st-grp"><span>${b}</span><span class="num">${grp.length}</span></div>`;
      for (const p of grp) {
        const scale = projectColor(p);
        const on = state.studio.selected === p.name ? " on" : "";
        const sub = p.look?.direction || p.desc || p.last || (p.stack || []).join(" · ") || "No description";
        const doingN = p.look?.doing?.length || 0;
        const busy = workMap.has(p.name);
        html += `<button type="button" class="st-row ${scale}${on}" data-select-proj="${esc(p.name)}">
          <div class="st-r1">
            <span class="${busy ? "p-dot live" : "p-dot"}"></span>
            <span class="st-name">${esc(p.name)}</span>
            <span class="st-time num">${ago(p.mtime)}</span>
          </div>
          <div class="st-r2">
            <span class="st-desc">${esc(sub)}</span>
            <span class="st-meta">
              ${p.dirty > 0 ? `<span class="st-flag">${p.dirty} dirty</span>` : ""}
              ${doingN > 0 ? `<span class="st-doing">${doingN} doing</span>` : ""}
            </span>
          </div>
        </button>`;
      }
    }

    if (!list.length) {
      html = `<div class="empty" style="padding:36px 12px"><h3>No matches</h3><p>Try clearing the filter.</p></div>`;
    }
    itemsEl.innerHTML = html;
    itemsEl.scrollTop = prevScroll;
  }

  function renderStudioCanvas(workMap, force = false) {
    const canvas = $("#st-canvas");
    const activeEl = document.activeElement;
    if (!force && activeEl && canvas.contains(activeEl) && /INPUT|TEXTAREA/.test(activeEl.tagName)) return;

    const p = state.projects.find((x) => x.name === state.studio.selected);
    if (!p) {
      const workN = [...workMap.values()].reduce((a, b) => a + b.length, 0);
      const attN = state.projects.filter(needsAttention).length;
      canvas.innerHTML = `<div class="ws-topbar"><div class="ws-top-l"><button type="button" class="ws-expand hidden min-[860px]:in-[.st-collapsed]:inline-flex btn btn-circle btn-sm btn-ghost border-base-content/10 bg-base-100 shadow-xs" id="st-expand" title="Show sidebar (⌘B)"><i class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg></i></button></div></div>
        <div class="briefing">
          <h2>Ready when you are.</h2>
          <p>${state.projects.length} projects indexed · ${workN ? `${workN} agent${workN > 1 ? "s" : ""} actively working` : "No active agents right now"} · ${attN} need attention.</p>
          <p>Select any project from the left list, or press <kbd>⌘K</kbd> to jump anywhere.</p>
        </div>`;
      return;
    }

    const scale = projectColor(p);
    const look = p.look;
    const sessions = recentSessions().filter((s) => s.project === p.name);
    const workingSessions = sessions.filter((s) => sessState(s) === "working");
    const termsUp = window.LookoutTerm?.isUp?.();
    const taskCnt = look ? (look.doing?.length || 0) + (look.open?.length || 0) : 0;
    const rURL = remoteURL(p.remote);

    const headerHTML = `
      <div class="ws-topbar">
        <div class="ws-top-l">
          <button type="button" class="ws-back btn btn-sm rounded-full min-[860px]:hidden" id="ws-back">← Projects</button>
          <button type="button" class="ws-expand hidden min-[860px]:in-[.st-collapsed]:inline-flex btn btn-circle btn-sm btn-ghost border-base-content/10 bg-base-100 shadow-xs" id="st-expand" title="Show sidebar (⌘B)"><i class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg></i></button>
        </div>
        <div class="ws-acts">
          <button type="button" class="btn btn-sm rounded-full" data-copy-path="${esc(p.name)}">Copy Path</button>
          ${isLive && look ? `<button type="button" class="btn btn-sm rounded-full" data-copy-brief="${esc(p.name)}">Copy Brief</button><button type="button" class="btn btn-sm rounded-full" data-copy-brief-full="${esc(p.name)}">Full Brief</button>` : ""}
          ${isLive && !look ? `<button type="button" class="btn btn-sm btn-primary rounded-full" data-init-proj="${esc(p.name)}">Initialize .lookout/</button>` : ""}
          ${termsUp ? `<button type="button" class="btn btn-sm rounded-full" data-launch="${esc(p.name)}:shell">Terminal</button><button type="button" class="btn btn-sm rounded-full" data-launch="${esc(p.name)}:claude">Claude</button><button type="button" class="btn btn-sm rounded-full" data-launch="${esc(p.name)}:agy">Agy</button>` : ""}
        </div>
      </div>
      <div class="ws-head">
        <div class="ws-title-row">
          <div class="ws-title ${scale}">
            <h2>${esc(p.name)}</h2>
            ${p.stack?.length ? `<span class="am-pill badge badge-sm">${esc(p.stack.join(" · "))}</span>` : ""}
            ${p.dirty > 0 ? `<span class="badge badge-sm badge-soft font-semibold badge-warning">${p.dirty} dirty</span>` : ""}
            ${p.ahead && p.ahead !== "0" ? `<span class="badge badge-sm badge-soft font-semibold badge-warning">${esc(p.ahead)} unpushed</span>` : ""}
          </div>
        </div>
        <div class="ws-sub">
          <span>${esc(p.bucket)}</span>
          ${p.git && p.branch ? `<span>·</span><code>${esc(p.branch)}</code>` : ""}
          ${rURL ? `<span>·</span><a class="link link-primary font-semibold no-underline hover:underline" href="${esc(rURL)}" target="_blank" rel="noopener">${esc(p.remote)} ↗</a>` : (p.remote ? `<span>·</span><span>${esc(p.remote)}</span>` : "")}
          <span>·</span><span>edited ${ago(p.mtime)} ago</span>
        </div>
        <div class="tabs tabs-box tabs-sm w-max max-w-full overflow-x-auto rounded-full" role="tablist">
          ${[["workspace", "Workspace", null], ["tasks", "Tasks", taskCnt], ["brain", "Brain", null], ["sessions", "Sessions", sessions.length]].map(([id, lbl, cnt]) =>
            `<button type="button" class="tab rounded-full gap-1.5 text-[12.5px]" role="tab" aria-selected="${state.studio.tab === id}" data-ws-tab="${id}">${lbl}${cnt !== null ? `<span class="text-[11px] opacity-50">${cnt}</span>` : ""}</button>`
          ).join("")}
        </div>
      </div>`;

    let bodyHTML = "";
    const tab = state.studio.tab;

    if (tab === "workspace") {
      const stale = new Set(look?.stale || []);
      const leftCol = [];
      if (workingSessions.length) {
        leftCol.push(`<div class="am-block am-mint">
          <div class="am-block-top"><span>● Active right now</span><button type="button" class="btn btn-sm rounded-full" data-ws-tab="sessions">Sessions →</button></div>
          ${workingSessions.map((s) => {
            const cur = s.actions?.[s.actions.length - 1]?.a || "working";
            const claim = (look?.doing || []).find((t) => t.owner === s.agent);
            return `<div class="am-block-line"><span class="badge badge-sm badge-soft font-semibold badge-success">${esc(s.agent)}</span>${claim ? `<span class="badge badge-sm badge-soft font-semibold">T${claim.id}</span>` : ""}<span>${esc(cur)}</span></div>`;
          }).join("")}
        </div>`);
      }

      if (look) {
        if (state.studio.editingDoc === "direction.md") {
          leftCol.push(`<div class="am-card"><div class="flex flex-col gap-2.5 p-3.5"><textarea class="textarea min-h-[180px] w-full resize-y rounded-xl font-mono text-[12.5px] leading-relaxed" id="doc-ta">${esc(look.dirText || "")}</textarea><div class="flex justify-end gap-2"><button type="button" class="btn btn-sm rounded-full" data-doc-cancel>Cancel</button><button type="button" class="btn btn-sm btn-primary rounded-full" data-doc-save="direction.md">Save Direction</button></div></div></div>`);
        } else {
          leftCol.push(`<section><div class="sec-h"><h4>Direction</h4>${isLive ? `<button type="button" class="btn btn-sm rounded-full" data-doc-edit="direction.md">Edit</button>` : ""}</div><div class="am-card am-pad md">${mdBlock(look.dirText) || `<p class="st-desc">No direction set yet.</p>`}</div></section>`);
        }

        const activeTasks = [
          ...(look.doing || []).map((t) => ({ ...t, project: p.name, status: "doing", stale: stale.has(t.id) })),
          ...(look.open || []).map((t) => ({ ...t, project: p.name, status: "open", stale: false })),
        ];
        leftCol.push(`<section><div class="sec-h"><h4>Tasks <span class="num">${activeTasks.length}</span></h4><button type="button" class="btn btn-sm rounded-full" data-ws-tab="tasks">All →</button></div>
          <div class="am-card">
            ${isLive ? `<form class="todo-add flex items-center gap-2 border-b border-base-content/10 bg-base-200 px-3.5 py-2.5" id="sh-add-task"><input class="input input-ghost input-sm min-w-0 flex-1 text-[13.5px] focus:bg-transparent" id="sh-task-raw" type="text" placeholder="+ Add a task (e.g. fix auth @claude #bug)…" autocomplete="off"><button type="submit" class="btn btn-sm btn-primary rounded-full">Add</button></form>` : ""}
            ${activeTasks.length ? activeTasks.map((t) => taskRowHTML(t, false, workMap)).join("") : `<div class="am-pad st-desc">All clear — no open tasks.</div>`}
          </div>
        </section>`);
      } else {
        leftCol.push(`<div class="am-card am-pad"><p class="md" style="margin:0">${p.desc ? mdInline(p.desc) : "No <code>.lookout/</code> folder yet."}</p><p class="st-desc" style="margin:8px 0 0;white-space:normal">${isLive ? "Click <b>Initialize .lookout/</b> above to add direction, tasks, and shared agent memory." : "Run <code>lookout init</code> in this project."}</p></div>`);
      }

      const rightCol = [];
      rightCol.push(`<div class="stats w-full overflow-hidden rounded-2xl border border-base-content/10 bg-base-100">
        <div class="stat px-3.5 py-2.5"><div class="stat-title text-[11px]">Git State</div><div class="stat-value text-[13px] font-semibold">${!p.git ? "No git" : (p.dirty ? p.dirty + " uncommitted" : "Clean")}${p.ahead && p.ahead !== "0" ? " · " + esc(p.ahead) + " unpushed" : ""}</div></div>
        <div class="stat px-3.5 py-2.5"><div class="stat-title text-[11px]">Code TODOs</div><div class="stat-value text-[13px] font-semibold">${p.shortcuts || 0}</div></div>
      </div>`);
      if (p.commits?.length) {
        rightCol.push(`<section><div class="sec-h"><h4>Recent Commits</h4></div><div class="am-card"><ol class="commits">${p.commits.map((c) => {
          const [dt, ...rest] = c.split(/\s{2,}/);
          return `<li><span class="c-date">${esc(dt)}</span><span class="c-msg">${esc(rest.join("  ") || c)}</span></li>`;
        }).join("")}</ol></div></section>`);
      }
      if (look) {
        rightCol.push(`<section><div class="sec-h"><h4>Work Log</h4><button type="button" class="btn btn-sm rounded-full" data-ws-tab="brain">Brain →</button></div>
          <div class="am-card">
            ${isLive ? `<form class="todo-add flex items-center gap-2 border-b border-base-content/10 bg-base-200 px-3.5 py-2.5" id="sh-add-log"><input class="input input-ghost input-sm min-w-0 flex-1 text-[13.5px] focus:bg-transparent" id="sh-log-text" type="text" placeholder="+ Quick log note…" autocomplete="off"><button type="submit" class="btn btn-sm rounded-full">Log</button></form>` : ""}
            ${look.log?.length ? `<ol class="log-list">${look.log.slice(-5).reverse().map((e) => `<li><span class="c-date">${esc(e.date)}</span><span class="c-msg">${e.agent ? `<span class="badge badge-sm badge-soft font-semibold badge-primary">@${esc(e.agent)}</span> ` : ""}${mdInline(e.text)}</span></li>`).join("")}</ol>` : `<div class="am-pad st-desc">No log entries yet.</div>`}
          </div>
        </section>`);
      }
      if (sessions.length && !workingSessions.length) {
        rightCol.push(`<section><div class="sec-h"><h4>Latest Agent Session</h4></div>${window.LookoutSessionHTML ? window.LookoutSessionHTML(sessions[0], false) : ""}</section>`);
      }

      bodyHTML = `<div class="ws-grid"><div class="ws-col">${leftCol.join("")}</div><div class="ws-col">${rightCol.join("")}</div></div>`;
    } else if (tab === "tasks") {
      if (!look) {
        bodyHTML = `<div class="empty"><h3>No .lookout/ yet</h3><p>Initialize <code>.lookout/</code> to track tasks for ${esc(p.name)}.</p></div>`;
      } else {
        const stale = new Set(look.stale || []);
        const mkGroup = (name, arr, status) => arr?.length ? `<section style="margin-bottom:20px"><div class="sec-h"><h4>${name} <span class="num">${arr.length}</span></h4></div><div class="am-card">${arr.map((t) => taskRowHTML({ ...t, project: p.name, status, stale: status === "doing" && stale.has(t.id) }, false, workMap)).join("")}</div></section>` : "";
        bodyHTML = (isLive ? `<div class="am-card" style="margin-bottom:20px"><form class="todo-add flex items-center gap-2 border-b border-base-content/10 bg-base-200 px-3.5 py-2.5" id="sh-add-task"><input class="input input-ghost input-sm min-w-0 flex-1 text-[13.5px] focus:bg-transparent" id="sh-task-raw" type="text" placeholder='+ Add a task (e.g. "fix auth @claude #bug")…' autocomplete="off"><button type="submit" class="btn btn-sm btn-primary rounded-full">Add Task</button></form></div>` : "")
          + mkGroup("Doing", look.doing, "doing")
          + mkGroup("Open", look.open, "open")
          + mkGroup("Done", (look.done || []).slice(-12).reverse(), "done")
          + (!look.doing?.length && !look.open?.length && !look.done?.length ? `<div class="empty"><h3>No tasks yet</h3><p>Add your first task above.</p></div>` : "");
      }
    } else if (tab === "brain") {
      if (!look) {
        bodyHTML = `<div class="empty"><h3>No .lookout/ yet</h3><p>Initialize <code>.lookout/</code> to store memory, structure map, and work log.</p></div>`;
      } else {
        const memBlock = state.studio.editingDoc === "memory.md"
          ? `<div class="am-card"><div class="flex flex-col gap-2.5 p-3.5"><textarea class="textarea min-h-[180px] w-full resize-y rounded-xl font-mono text-[12.5px] leading-relaxed" id="doc-ta">${esc(look.memory || "")}</textarea><div class="flex justify-end gap-2"><button type="button" class="btn btn-sm rounded-full" data-doc-cancel>Cancel</button><button type="button" class="btn btn-sm btn-primary rounded-full" data-doc-save="memory.md">Save Memory</button></div></div></div>`
          : `<section><div class="sec-h"><h4>Memory</h4>${isLive ? `<button type="button" class="btn btn-sm rounded-full" data-doc-edit="memory.md">Edit</button>` : ""}</div><div class="am-card am-pad md">${mdBlock(look.memory) || `<p class="st-desc">No memory notes yet.</p>`}</div></section>`;
        bodyHTML = `<div class="ws-grid">
          <div class="ws-col">${memBlock}<section><div class="sec-h"><h4>Structure Map</h4></div>${renderStructureMap(look.map)}</section></div>
          <div class="ws-col"><section><div class="sec-h"><h4>Work Log</h4></div><div class="am-card">${isLive ? `<form class="todo-add flex items-center gap-2 border-b border-base-content/10 bg-base-200 px-3.5 py-2.5" id="sh-add-log"><input class="input input-ghost input-sm min-w-0 flex-1 text-[13.5px] focus:bg-transparent" id="sh-log-text" type="text" placeholder="+ Append log note…" autocomplete="off"><button type="submit" class="btn btn-sm rounded-full">Log</button></form>` : ""}${look.log?.length ? `<ol class="log-list">${look.log.slice().reverse().map((e) => `<li><span class="c-date">${esc(e.date)}${e.time ? " " + esc(e.time) : ""}</span><span class="c-msg">${e.agent ? `<span class="badge badge-sm badge-soft font-semibold badge-primary">@${esc(e.agent)}</span> ` : ""}${e.task ? `<span class="badge badge-sm badge-soft font-semibold">T${e.task}</span> ` : ""}${mdInline(e.text)}</span></li>`).join("")}</ol>` : `<div class="am-pad st-desc">No log entries yet.</div>`}</div></section></div>
        </div>`;
      }
    } else if (tab === "sessions") {
      bodyHTML = sessions.length
        ? `<div class="sess-list">${sessions.map((s) => window.LookoutSessionHTML ? window.LookoutSessionHTML(s, true) : "").join("")}</div>`
        : `<div class="empty"><h3>No recent sessions</h3><p>Agent sessions for ${esc(p.name)} from the last 24 hours appear here.</p></div>`;
    }

    rerender(canvas, p.name + "|" + tab + "|" + (state.studio.editingDoc || ""), headerHTML + bodyHTML);
  }

  function renderStudio() {
    const root = $("#v-studio");
    root.classList.toggle("st-collapsed", state.studio.collapsed);
    root.classList.toggle("mobile-detail", state.studio.mobileDetail);
    const workMap = workingByProject();
    if (!state.studio.selected && state.projects.length && window.innerWidth >= 860) {
      const firstWork = [...workMap.keys()][0];
      state.studio.selected = firstWork || state.projects[0].name;
    }
    renderStudioList(workMap);
    renderStudioCanvas(workMap);
  }

  function renderProjectsGallery() {
    const root = $("#proj-root");
    if (!root) return;
    const workMap = workingByProject();
    const workN = [...workMap.values()].reduce((a, b) => a + b.length, 0);
    const attN = state.projects.filter(needsAttention).length;
    const stacks = [...new Set(state.projects.flatMap((p) => p.stack || []))].sort();
    const g = state.gallery;

    let list = state.projects.filter((p) => {
      if (g.bucket === "att" && !needsAttention(p)) return false;
      if (g.bucket && g.bucket !== "att" && p.bucket !== g.bucket) return false;
      if (g.stack && !(p.stack || []).includes(g.stack)) return false;
      if (g.lookOnly && !p.look) return false;
      return true;
    });
    if (g.sort === "name") list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    else if (g.sort === "dirty") list = [...list].sort((a, b) => (b.dirty - a.dirty) || (b.mtime - a.mtime));

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Projects</h1>
          <p class="page-prose">${state.projects.length} repositories · ${workN ? `${workN} agent${workN > 1 ? "s" : ""} active` : "all quiet"} · ${attN} need attention</p>
        </div>
      </div>
      <div class="pill-bar">
        <div class="pill-group">
          <button type="button" class="pill-btn" data-g-bucket="" aria-pressed="${g.bucket === ""}">All</button>
          ${BUCKETS.map((b) => `<button type="button" class="pill-btn" data-g-bucket="${b}" aria-pressed="${g.bucket === b}">${b}</button>`).join("")}
          ${attN ? `<button type="button" class="pill-btn" data-g-bucket="att" aria-pressed="${g.bucket === "att"}">Attention</button>` : ""}
        </div>
        <div class="pill-group">
          <button type="button" class="pill-btn" data-g-stack="" aria-pressed="${g.stack === ""}">All stacks</button>
          ${stacks.slice(0, 7).map((st) => `<button type="button" class="pill-btn" data-g-stack="${esc(st)}" aria-pressed="${g.stack === st}">${esc(st)}</button>`).join("")}
        </div>
        <button type="button" class="pill-btn" data-g-look aria-pressed="${g.lookOnly}">.lookout/ only</button>
        <div class="pill-group" style="margin-left:auto">
          ${[["recent", "Recent"], ["name", "A–Z"], ["dirty", "Dirty"]].map(([k, lbl]) => `<button type="button" class="pill-btn" data-g-sort="${k}" aria-pressed="${g.sort === k}">${lbl}</button>`).join("")}
        </div>
      </div>
      ${list.length ? `<div class="bento-grid">${list.map((p) => {
        const scale = projectColor(p);
        const ws = workMap.get(p.name);
        const cur = ws?.[0]?.actions?.[ws[0].actions.length - 1]?.a;
        const sub = p.look?.direction || p.desc || p.last || "No description yet";
        const doingN = p.look?.doing?.length || 0, openN = p.look?.open?.length || 0;
        return `<button type="button" class="bento-card card card-border bg-base-100 ${scale}" data-open-proj="${esc(p.name)}">
          <div class="bento-top">
            <span class="bento-name"><span class="${ws ? "p-dot live" : "p-dot"}"></span>${esc(p.name)}</span>
            ${p.stack?.length ? `<span class="am-pill badge badge-sm">${esc(p.stack[0])}</span>` : ""}
          </div>
          <div class="bento-desc">${esc(sub)}</div>
          ${ws ? `<div class="bento-live">● ${esc(ws[0].agent)}: ${esc(cur || "working")}</div>` : ""}
          <div class="bento-foot">
            <span>${p.git && p.branch ? `<code>${esc(p.branch)}</code> · ` : ""}${ago(p.mtime)} ago</span>
            <span>${p.dirty > 0 ? `<span class="badge badge-sm badge-soft font-semibold badge-warning">${p.dirty} dirty</span>` : (doingN || openN ? `<span class="badge badge-sm badge-soft font-semibold badge-primary">${doingN ? doingN + " doing · " : ""}${openN} open</span>` : "")}</span>
          </div>
        </button>`;
      }).join("")}</div>` : `<div class="empty"><h3>No matching projects</h3><p>Try clearing a filter pill above.</p></div>`}`;
  }

  function renderTasksView() {
    const root = $("#tasks-root");
    if (!root) return;
    const all = allTasks();
    const lookProjects = state.projects.filter((p) => p.look).map((p) => p.name);
    const owners = [...new Set(all.map((t) => t.owner).filter(Boolean))].sort();
    const tf = state.taskFilter;
    const filtered = all.filter((t) => {
      if (tf.status === "active" && t.status !== "doing" && t.status !== "open") return false;
      if (tf.status === "doing" && t.status !== "doing") return false;
      if (tf.status === "stale" && !t.stale) return false;
      if (tf.status === "open" && t.status !== "open") return false;
      if (tf.status === "done" && t.status !== "done") return false;
      if (tf.project && t.project !== tf.project) return false;
      if (tf.owner && t.owner !== tf.owner) return false;
      return true;
    });
    const byProj = new Map();
    for (const t of filtered) {
      if (!byProj.has(t.project)) byProj.set(t.project, []);
      byProj.get(t.project).push(t);
    }
    const workMap = workingByProject();

    rerender(root, "tasks", `<div class="mx-auto max-w-[780px]">
      <div class="page-head"><div><h1>Tasks</h1><p class="page-prose">${all.filter((t) => t.status === "doing").length} in progress · ${all.filter((t) => t.status === "open").length} open${(() => { const n = new Set(all.filter((t) => t.status !== "done").map((t) => t.project)).size; return n ? ` across ${n} project${n > 1 ? "s" : ""}` : ""; })()}</p></div></div>
      <div class="pill-bar">
        <div class="pill-group">
          ${[["active", "Active"], ["doing", "Doing"], ["stale", "Stale"], ["open", "Open"], ["done", "Done"]].map(([k, lbl]) => `<button type="button" class="pill-btn" data-tf-status="${k}" aria-pressed="${tf.status === k}">${lbl}</button>`).join("")}
        </div>
        ${owners.length ? `<div class="pill-group">
          <button type="button" class="pill-btn" data-tf-owner="" aria-pressed="${tf.owner === ""}">Everyone</button>
          ${owners.map((o) => `<button type="button" class="pill-btn" data-tf-owner="${esc(o)}" aria-pressed="${tf.owner === o}">@${esc(o)}</button>`).join("")}
        </div>` : ""}
      </div>
      ${isLive && lookProjects.length ? `<div class="am-card" style="margin-bottom:20px"><form class="todo-add flex items-center gap-2 border-b border-base-content/10 bg-base-200 px-3.5 py-2.5" id="global-add-task">
        <select class="select select-ghost select-sm w-auto max-w-[40%] font-semibold text-primary" id="gat-proj" aria-label="Project">${lookProjects.map((n) => `<option value="${esc(n)}"${tf.project === n ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>
        <input class="input input-ghost input-sm min-w-0 flex-1 text-[13.5px] focus:bg-transparent" id="gat-raw" type="text" placeholder='+ Add a task (e.g. "polish sidebar @claude #ui")…' autocomplete="off">
        <button type="submit" class="btn btn-sm btn-primary rounded-full">Add</button>
      </form></div>` : ""}
      ${filtered.length === 0 ? `<div class="empty"><h3>No tasks match</h3><p>${lookProjects.length ? "Try switching status or owner pills." : "Initialize <code>.lookout/</code> in a project to track tasks here."}</p></div>`
        : [...byProj.entries()].map(([proj, ts]) => `<section class="mb-5">
            <div class="flex items-center justify-between px-1.5 pb-2"><button type="button" class="inline-flex cursor-pointer items-center gap-2 text-[13.5px] font-bold hover:text-primary" data-open-proj="${esc(proj)}">${esc(proj)} <span class="num" style="color:var(--ink-3);font-weight:500">${ts.length}</span></button></div>
            <div class="am-card">${ts.map((t) => taskRowHTML(t, false, workMap)).join("")}</div>
          </section>`).join("")}
    </div>`);
  }

  function showView(view) {
    if (!$("#" + "v-" + view)) view = "studio";
    state.view = view;
    $$(".view").forEach((s) => { s.hidden = s.id !== "v-" + view; });
    $$(".rail-nav a[data-v]").forEach((a) => a.dataset.v === view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
    renderAll();
    dispatchEvent(new CustomEvent("view", { detail: view }));
  }

  function renderAll() {
    updateRailBadges();
    if (state.view === "studio") renderStudio();
    else if (state.view === "projects") renderProjectsGallery();
    else if (state.view === "tasks") renderTasksView();
  }

  function setProjects(payload) {
    if (!payload) return;
    if (payload.root) state.root = payload.root;
    if (Array.isArray(payload.projects)) state.projects = payload.projects;
    if (Array.isArray(payload.loose)) state.loose = payload.loose;
    renderAll();
    dispatchEvent(new CustomEvent("lookout-projects", { detail: state.projects }));
  }

  function setSessions(map) {
    state.sessions = map;
    renderAll();
  }

  function openProject(name, tab = "workspace") {
    state.studio.selected = name;
    state.studio.tab = tab === "overview" ? "workspace" : tab;
    state.studio.editingDoc = null;
    state.studio.mobileDetail = true;
    const targetHash = "p/" + encodeURIComponent(name) + (state.studio.tab !== "workspace" ? "/" + state.studio.tab : "");
    if (decodeURIComponent(location.hash.slice(1)) !== targetHash) location.hash = targetHash;
    if (state.view !== "studio") showView("studio");
    else renderStudio();
  }

  function cmdkItems(query) {
    const q = query.trim().toLowerCase();
    const items = [];
    const termsUp = window.LookoutTerm?.isUp?.();
    if (isLive) {
      for (const s of recentSessions()) {
        items.push({ tag: "Session", label: `${s.project} · ${s.agent} (${sessState(s)})`, sub: s.prompt || s.model || ago(s.last), act: () => openProject(s.project, "sessions") });
      }
    }
    for (const p of state.projects) items.push({ tag: "Project", label: p.name, sub: (p.stack || []).join(" · ") || p.bucket, act: () => openProject(p.name) });
    for (const t of allTasks().filter((x) => x.status !== "done")) items.push({ tag: "Task", label: (t.id ? `T${t.id} ` : "") + t.title, sub: `${t.project} · ${t.status}`, act: () => openProject(t.project, "tasks") });
    if (q) {
      for (const p of state.projects) {
        if (isLive && p.look) items.push({ tag: "Action", label: `Copy brief: ${p.name}`, sub: "~2k tok", act: () => copyBrief(p.name, false) });
        items.push({ tag: "Action", label: `Copy path: ${p.name}`, sub: p.name, act: () => copyPath(p.name) });
        if (termsUp) {
          items.push({ tag: "Terminal", label: `Launch Claude: ${p.name}`, sub: "termd", act: () => window.LookoutTerm.launch(p.name, "claude") });
          items.push({ tag: "Terminal", label: `Launch Terminal: ${p.name}`, sub: "termd", act: () => window.LookoutTerm.launch(p.name, "shell") });
        }
      }
    }
    items.push({ tag: "View", label: "Studio", sub: "1", act: () => { location.hash = "studio"; } });
    items.push({ tag: "View", label: "Projects Gallery", sub: "2", act: () => { location.hash = "projects"; } });
    items.push({ tag: "View", label: "Tasks", sub: "3", act: () => { location.hash = "tasks"; } });
    if (isLive) {
      items.push({ tag: "View", label: "Agents", sub: "4", act: () => { location.hash = "agents"; } });
      if (termsUp && window.LookoutTerm?.hasTabs?.()) items.push({ tag: "Terminal", label: "Toggle Terminal Dock", sub: "Dock", act: () => window.LookoutTerm.toggleDock() });
      items.push({ tag: "Action", label: "Rescan all projects", sub: "API", act: () => $("#rescan-btn")?.click() });
    }
    items.push({ tag: "Theme", label: "Toggle Light / Dark", sub: currentTheme(), act: () => applyTheme(currentTheme() === "dark" ? "light" : "dark") });
    if (!q) return items.slice(0, 14);
    return items.filter((i) => (i.tag + " " + i.label + " " + i.sub).toLowerCase().includes(q)).slice(0, 18);
  }

  function renderCmdk() {
    const list = cmdkItems($("#cmdk-q").value);
    state.cmdkIdx = Math.max(0, Math.min(state.cmdkIdx, list.length - 1));
    $("#cmdk-list").innerHTML = list.length ? list.map((it, i) =>
      `<li><button type="button" class="${i === state.cmdkIdx ? "cmdk-item menu-active" : "cmdk-item"}" data-cmdk-idx="${i}"><span class="cmdk-tag">${esc(it.tag)}</span><span>${esc(it.label)}</span><span class="cmdk-sub">${esc(it.sub)}</span></button></li>`
    ).join("") : `<li class="menu-disabled"><span>No matching commands.</span></li>`;
    $("#cmdk-list")._items = list;
  }

  function openCmdk() { $("#cmdk").hidden = false; $("#cmdk-q").value = ""; state.cmdkIdx = 0; renderCmdk(); $("#cmdk-q").focus(); }
  function closeCmdk() { $("#cmdk").hidden = true; }

  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h.startsWith("p/")) {
      const [name, tab] = h.slice(2).split("/");
      state.studio.selected = name;
      state.studio.tab = tab || "workspace";
      state.studio.mobileDetail = true;
      showView("studio");
    } else {
      state.studio.mobileDetail = false;
      showView(h || "studio");
    }
  }

  document.addEventListener("click", async (e) => {
    const sm = e.target.closest("[data-start-menu]");
    if (sm) { state.openStartMenu = state.openStartMenu === sm.dataset.startMenu ? null : sm.dataset.startMenu; renderAll(); return; }
    if (state.openStartMenu && !e.target.closest(".start-wrap")) { state.openStartMenu = null; renderAll(); }

    const sel = e.target.closest("[data-select-proj]");
    if (sel) { openProject(sel.dataset.selectProj, "workspace"); return; }

    const op = e.target.closest("[data-open-proj]");
    if (op) { openProject(op.dataset.openProj, "workspace"); return; }

    const wsTab = e.target.closest("[data-ws-tab]");
    if (wsTab) { openProject(state.studio.selected, wsTab.dataset.wsTab); return; }

    if (e.target.closest("#ws-back")) { location.hash = "studio"; return; }
    if (e.target.closest("#st-collapse") || e.target.closest("#st-expand")) {
      state.studio.collapsed = !state.studio.collapsed;
      localStorage.setItem("lookout-st-col", state.studio.collapsed ? "1" : "0");
      renderStudio();
      return;
    }

    const stPill = e.target.closest("[data-st-pill]");
    if (stPill) { state.studio.pill = stPill.dataset.stPill; renderStudioList(workingByProject()); return; }

    const gb = e.target.closest("[data-g-bucket]");
    if (gb) { state.gallery.bucket = gb.dataset.gBucket; renderProjectsGallery(); return; }
    const gs = e.target.closest("[data-g-stack]");
    if (gs) { state.gallery.stack = gs.dataset.gStack; renderProjectsGallery(); return; }
    if (e.target.closest("[data-g-look]")) { state.gallery.lookOnly = !state.gallery.lookOnly; renderProjectsGallery(); return; }
    const gso = e.target.closest("[data-g-sort]");
    if (gso) { state.gallery.sort = gso.dataset.gSort; renderProjectsGallery(); return; }

    const tfs = e.target.closest("[data-tf-status]");
    if (tfs) { state.taskFilter.status = tfs.dataset.tfStatus; renderTasksView(); return; }
    const tfo = e.target.closest("[data-tf-owner]");
    if (tfo) { state.taskFilter.owner = tfo.dataset.tfOwner; renderTasksView(); return; }

    if (e.target.closest("#theme-btn")) {
      const cur = localStorage.getItem("lookout-theme") || "auto";
      applyTheme(cur === "auto" ? "light" : cur === "light" ? "dark" : "auto");
      return;
    }
    if (e.target.closest("#cmdk-btn")) { openCmdk(); return; }
    if (e.target.closest("[data-cmdk-close]")) { closeCmdk(); return; }
    const cItem = e.target.closest("[data-cmdk-idx]");
    if (cItem) { const it = $("#cmdk-list")._items?.[+cItem.dataset.cmdkIdx]; closeCmdk(); it?.act(); return; }

    if (e.target.closest("#rescan-btn")) {
      const btn = $("#rescan-btn");
      btn.classList.add("spin");
      try { await api("/api/rescan", {}); toast("Rescanned projects"); }
      catch (err) { toast(err.message, "err"); }
      finally { btn.classList.remove("spin"); }
      return;
    }

    const cp = e.target.closest("[data-copy-path]");
    if (cp) { await copyPath(cp.dataset.copyPath); return; }
    const cb = e.target.closest("[data-copy-brief]");
    if (cb) { await copyBrief(cb.dataset.copyBrief, false); return; }
    const cbf = e.target.closest("[data-copy-brief-full]");
    if (cbf) { await copyBrief(cbf.dataset.copyBriefFull, true); return; }

    const lb = e.target.closest("[data-launch]");
    if (lb) { const [proj, kind] = lb.dataset.launch.split(":"); window.LookoutTerm?.launch?.(proj, kind); return; }

    const initBtn = e.target.closest("[data-init-proj]");
    if (initBtn) {
      try { await api("/api/init", { project: initBtn.dataset.initProj }); toast("Initialized .lookout/"); }
      catch (err) { toast(err.message, "err"); }
      return;
    }

    const tTog = e.target.closest("[data-task-toggle]");
    if (tTog) {
      const [project, id, opName] = tTog.dataset.taskToggle.split(":");
      try { await api("/api/tasks/" + opName, { project, id: +id }); toast(opName === "done" ? `Completed T${id}` : `Reopened T${id}`); }
      catch (err) { toast(err.message, "err"); }
      return;
    }
    const tStart = e.target.closest("[data-task-start]");
    if (tStart) {
      const [project, id, owner = ""] = tStart.dataset.taskStart.split(":");
      state.openStartMenu = null;
      try { await api("/api/tasks/start", { project, id: +id, owner }); toast(`Started T${id}${owner ? " @" + owner : ""}`); }
      catch (err) { toast(err.message, "err"); }
      return;
    }
    const tReopen = e.target.closest("[data-task-reopen]");
    if (tReopen) {
      const [project, id] = tReopen.dataset.taskReopen.split(":");
      try { await api("/api/tasks/reopen", { project, id: +id }); toast(`Moved T${id} to Open`); }
      catch (err) { toast(err.message, "err"); }
      return;
    }

    const docEdit = e.target.closest("[data-doc-edit]");
    if (docEdit) { state.studio.editingDoc = docEdit.dataset.docEdit; renderStudioCanvas(workingByProject()); $("#doc-ta")?.focus(); return; }
    if (e.target.closest("[data-doc-cancel]")) { state.studio.editingDoc = null; renderStudioCanvas(workingByProject()); return; }
    const docSave = e.target.closest("[data-doc-save]");
    if (docSave) {
      try {
        const content = $("#doc-ta")?.value || "";
        state.studio.editingDoc = null;
        await api("/api/doc", { project: state.studio.selected, file: docSave.dataset.docSave, content });
        toast("Saved " + docSave.dataset.docSave);
      } catch (err) { toast(err.message, "err"); }
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.id === "st-q") { state.studio.q = e.target.value; renderStudioList(workingByProject()); }
    if (e.target.id === "cmdk-q") { state.cmdkIdx = 0; renderCmdk(); }
    if (e.target.id === "map-q") {
      state.studio.mapFilter = e.target.value;
      const box = e.target.closest(".am-card");
      const p = state.projects.find((x) => x.name === state.studio.selected);
      if (box && p?.look?.map) {
        box.outerHTML = renderStructureMap(p.look.map);
        const mq = $("#map-q");
        if (mq) { mq.focus(); mq.setSelectionRange(mq.value.length, mq.value.length); }
      }
    }
  });

  document.addEventListener("submit", async (e) => {
    if (e.target.id === "sh-add-task") {
      e.preventDefault();
      const inp = $("#sh-task-raw"), raw = inp.value.trim();
      if (!raw) return;
      inp.value = "";
      try { await api("/api/tasks/add", { project: state.studio.selected, raw }); toast("Added task"); renderStudioCanvas(workingByProject(), true); }
      catch (err) { $("#sh-task-raw").value = raw; toast(err.message, "err"); }
    }
    if (e.target.id === "global-add-task") {
      e.preventDefault();
      const proj = $("#gat-proj").value, inp = $("#gat-raw"), raw = inp.value.trim();
      if (!proj || !raw) return;
      inp.value = "";
      try { await api("/api/tasks/add", { project: proj, raw }); toast("Added task to " + proj); }
      catch (err) { $("#gat-raw").value = raw; toast(err.message, "err"); }
    }
    if (e.target.id === "sh-add-log") {
      e.preventDefault();
      const inp = $("#sh-log-text"), text = inp.value.trim();
      if (!text) return;
      inp.value = "";
      try { await api("/api/log", { project: state.studio.selected, text }); toast("Added log entry"); renderStudioCanvas(workingByProject(), true); }
      catch (err) { $("#sh-log-text").value = text; toast(err.message, "err"); }
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "k" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $("#cmdk").hidden ? openCmdk() : closeCmdk(); return; }
    if (e.key === "b" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      state.studio.collapsed = !state.studio.collapsed;
      localStorage.setItem("lookout-st-col", state.studio.collapsed ? "1" : "0");
      renderStudio();
      return;
    }
    if (!$("#cmdk").hidden) {
      const list = $("#cmdk-list")._items || [];
      if (e.key === "Escape") { e.preventDefault(); closeCmdk(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); state.cmdkIdx = Math.min(list.length - 1, state.cmdkIdx + 1); renderCmdk(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); state.cmdkIdx = Math.max(0, state.cmdkIdx - 1); renderCmdk(); }
      else if (e.key === "Enter" && list[state.cmdkIdx]) { e.preventDefault(); const it = list[state.cmdkIdx]; closeCmdk(); it.act(); }
      return;
    }
    if (state.openStartMenu && e.key === "Escape") { e.preventDefault(); state.openStartMenu = null; renderAll(); return; }
    if (e.key === "s" && (e.metaKey || e.ctrlKey) && state.studio.editingDoc) { e.preventDefault(); $("[data-doc-save]")?.click(); return; }

    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.activeElement.closest(".xterm");
    if (typing) return;
    if (e.key === "/") { e.preventDefault(); $("#st-q")?.focus(); $("#st-q")?.select(); return; }
    if (e.key === "1") { location.hash = "studio"; return; }
    if (e.key === "2") { location.hash = "projects"; return; }
    if (e.key === "3") { location.hash = "tasks"; return; }
    if (e.key === "4" && $(".rail a[data-v='agents']")) { location.hash = "agents"; return; }
    if (e.key === "5") { const tv = $$(".rail a[data-v]")[4]; if (tv) location.hash = tv.dataset.v; return; }
    if (state.view === "studio" && (e.key === "j" || e.key === "k" || e.key === "ArrowDown" || e.key === "ArrowUp")) {
      const rows = $$("#st-items [data-select-proj]:not(.live-card)");
      if (!rows.length) return;
      e.preventDefault();
      const idx = rows.findIndex((r) => r.dataset.selectProj === state.studio.selected);
      const next = (e.key === "j" || e.key === "ArrowDown") ? Math.min(rows.length - 1, idx + 1) : Math.max(0, idx - 1);
      openProject(rows[next].dataset.selectProj, state.studio.tab);
      rows[next].scrollIntoView({ block: "nearest" });
    }
  });

  window.Lookout = {
    esc, mdInline, mdBlock, ago, fmtK, toast, api, isLive, currentTheme,
    getProjects: () => state.projects,
    getQuery: () => state.studio.q,
    setProjects,
    setSessions,
    openProject,
  };

  applyTheme(localStorage.getItem("lookout-theme") || "auto");
  addEventListener("hashchange", route);
  route();
})();
