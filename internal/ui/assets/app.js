// Lookout UI: daisyUI drawer shell, project sidebar, workspace tabs, gallery, tasks, Spotlight ⌘K.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const isLive = document.body.classList.contains("live");
  const BUCKETS = ["Active", "Recent", "Dormant", "Archive"];
  const SCALES = ["primary", "secondary", "accent", "info", "success", "warning", "error", "neutral"];
  const STACK_SCALE = { go: "info", android: "success", rust: "error", python: "primary", bun: "warning", node: "success", cloudflare: "warning", firebase: "error", "c++": "secondary", static: "accent" };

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
  const agoSuffix = (ms) => { const v = ago(ms); return /^\d+[smhd]$/.test(v) ? v + " ago" : v; };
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
    const proto = raw.match(/^(?:ssh|git):\/\/(?:[^@]+@)?([^/:]+)(?::\d+)?\/(.+)$/i);
    if (proto && !raw.includes(" ")) return "https://" + proto[1] + "/" + proto[2].replace(/\.git$/, "");
    if (raw.includes("://")) return "";
    const ssh = raw.match(/^(?:[^@]+@)?([^:/]+):(.+)$/);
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
    el.innerHTML = (kind === "err" ? "⚠ " : '<i class="ic inline-flex [&>svg]:size-[1.15em]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 13l4 4L19 7"/></svg></i>') + "<span>" + esc(msg) + "</span>";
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
    else if (Array.isArray(data.projects)) setProjects(data);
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
    return getComputedStyle(document.documentElement).colorScheme.includes("dark") ? "dark" : "light";
  }

  function applyTheme(name) {
    if (name) {
      localStorage.setItem("lookout-theme", name);
      document.documentElement.dataset.theme = name;
    } else {
      localStorage.removeItem("lookout-theme");
      delete document.documentElement.dataset.theme;
    }
    for (const r of $$('#theme-menu input[name="theme"]')) r.checked = r.value === (name || "");
    dispatchEvent(new CustomEvent("lookout-theme", { detail: currentTheme() }));
  }

  // Shared markup bits, all stock daisyUI.
  const CARD = "card card-border overflow-hidden bg-base-100";
  const TASK_CARD = "border-y border-base-content/10";
  const pills = (attr, opts, cur) => `<div class="join max-w-full overflow-x-auto">${opts.map(([k, l]) => `<button type="button" class="btn btn-xs join-item${cur === k ? " btn-active btn-primary" : ""}" ${attr}="${esc(k)}" aria-pressed="${cur === k}">${esc(l)}</button>`).join("")}</div>`;
  const empty = (h, p) => `<div class="flex flex-col items-center gap-1.5 px-5 py-14 text-center text-base-content/75"><h3 class="text-lg font-bold text-base-content">${h}</h3><p class="max-w-[44ch] text-[13.5px]">${p}</p></div>`;
  const muted = (t) => `<p class="px-4 py-3 text-sm text-base-content/75">${t}</p>`;
  const secH = (title, right = "") => `<div class="mb-2 ml-1 flex items-center justify-between"><h4 class="flex items-center gap-1.5 text-[12.5px] font-semibold text-base-content/75">${title}</h4>${right}</div>`;
  const pageHead = (title, prose) => `<div class="mb-6"><h1 class="text-3xl font-bold tracking-tight">${title}</h1><p class="mt-1.5 text-[14.5px] text-base-content/75">${prose}</p></div>`;
  const aura = (html, cls = "block") => `<div class="aura text-accent ${cls}">${html}</div>`;
  const dot = (busy, c) => busy ? `<span class="status status-neutral"></span>` : `<span class="status status-${c}"></span>`;
  const logList = (rows) => `<ul class="list">${rows.map(([date, msg]) => `<li class="list-row items-baseline py-2.5 text-[13px]"><span class="font-mono text-[11.5px] font-medium whitespace-nowrap text-base-content/75">${date}</span><span class="list-col-grow min-w-0 [overflow-wrap:anywhere]">${msg}</span></li>`).join("")}</ul>`;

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

  function renderCrumbs() {
    const names = { scene: "Scene", studio: "Studio", projects: "Projects", tasks: "Tasks", agents: "Agents", terms: "Terminals" };
    const parts = [`<li><a href="#studio">lookout</a></li>`, `<li><a href="#${state.view}">${names[state.view] || state.view}</a></li>`];
    if (state.view === "studio" && state.studio.selected) parts.push(`<li class="font-semibold">${esc(state.studio.selected)}</li>`);
    $("#crumbs").innerHTML = `<ul>${parts.join("")}</ul>`;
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
    const menuKey = JSON.stringify([t.project, t.id]);
    return `<li class="list-row items-start gap-3 py-3">
      <input type="checkbox" class="checkbox checkbox-primary checkbox-sm mt-0.5"${t.done ? " checked" : ""}${isLive && t.id ? ` data-task-toggle data-proj="${esc(t.project)}" data-id="${t.id}" data-op="${t.done ? "reopen" : "done"}"` : " disabled"} aria-label="${t.done ? "Reopen" : "Complete"} task${t.id ? " T" + t.id : ""}">
      <div class="list-col-grow flex min-w-0 flex-col gap-1">
        <div class="leading-snug${t.done ? " text-base-content/75 line-through" : ""}">${t.id ? `<span class="tabular-nums mr-1.5 text-base-content/75">T${t.id}</span>` : ""}${mdInline(t.title)}</div>
        <div class="flex flex-wrap items-center gap-1.5">
          ${showProject ? `<button type="button" class="badge badge-sm badge-soft badge-primary cursor-pointer" data-open-proj="${esc(t.project)}">${esc(t.project)}</button>` : ""}
          ${t.owner ? `<span class="badge badge-sm badge-soft badge-primary">@${esc(t.owner)}</span>` : ""}
          ${(t.labels || []).map((l) => `<span class="badge badge-sm badge-soft">#${esc(l)}</span>`).join("")}
          ${t.stale ? `<span class="badge badge-sm badge-soft badge-warning">stale</span>` : ""}
          ${t.date ? `<span class="badge badge-sm badge-ghost">${esc(t.date)}</span>` : ""}
          ${activeAgent ? aura(`<span class="badge badge-sm badge-soft badge-primary text-base-content">${esc(activeAgent.agent)} live</span>`, "inline-block") : ""}
        </div>
      </div>
      ${isLive && t.id ? `<div class="relative flex shrink-0 gap-1">
        ${t.status === "open" ? `<div class="start-wrap join relative">
          <button type="button" class="btn btn-xs join-item" data-task-start data-proj="${esc(t.project)}" data-id="${t.id}" data-owner="">Start</button>
          <button type="button" class="btn btn-xs join-item px-1.5" data-start-menu data-proj="${esc(t.project)}" data-id="${t.id}" aria-label="Choose owner">▾</button>
          ${state.openStartMenu === menuKey ? `<ul class="menu menu-sm absolute top-[calc(100%+6px)] right-0 z-10 min-w-[146px] rounded-box border border-base-content/10 bg-base-100 p-1 shadow-xl" role="menu">
            <li><button type="button" data-task-start data-proj="${esc(t.project)}" data-id="${t.id}" data-owner="">Me (default)</button></li>
            ${knownOwners().map((o) => `<li><button type="button" data-task-start data-proj="${esc(t.project)}" data-id="${t.id}" data-owner="${esc(o)}">@${esc(o)}</button></li>`).join("")}
          </ul>` : ""}
        </div>` : ""}
        ${t.status === "doing" ? `<button type="button" class="btn btn-xs" data-task-reopen data-proj="${esc(t.project)}" data-id="${t.id}">Pause</button>` : ""}
      </div>` : ""}
    </li>`;
  }
  const taskList = (rows) => `<ul class="list">${rows}</ul>`;

  function renderStructureMapRows(mapText) {
    const lines = mapText.split("\n").filter((l) => l && !l.startsWith("## "));
    const files = [];
    for (const l of lines) if (l.startsWith("- ")) files.push(l.slice(2));
    const q = state.studio.mapFilter.trim().toLowerCase();
    const shown = q ? files.filter((f) => f.toLowerCase().includes(q)) : files;
    return shown.length ? `<ul class="list">${shown.map((f) => {
      const [left, right] = f.split(/:\s(.+)/);
      const isEntry = left.includes(" (entry)");
      return `<li class="list-row block py-2"><div class="flex items-center gap-1.5 font-mono text-xs font-semibold">${esc(left.replace(" (entry)", ""))}${isEntry ? `<span class="badge badge-xs badge-soft badge-primary">entry</span>` : ""}</div>${right ? `<div class="mt-0.5 font-mono text-[11.5px] text-base-content/75">${esc(right)}</div>` : ""}</li>`;
    }).join("")}</ul>` : muted("No matching files.");
  }

  function renderStructureMap(mapText) {
    if (!mapText) return `<div class="${CARD}" data-map>${muted("No structure map available.")}</div>`;
    const meta = mapText.split("\n").filter((l) => l && !l.startsWith("## ") && !l.startsWith("- "));
    return `<div class="${CARD}" data-map>
      ${meta.length ? `<div class="border-b border-base-content/10 bg-base-200 px-4 py-2 font-mono text-xs text-base-content/75">${meta.map(esc).join(" · ")}</div>` : ""}
      <label class="input input-sm input-ghost w-full rounded-none border-0 border-b border-base-content/10">${'<i class="inline-flex [&>svg]:size-[1.15em]"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg></i>'}<input id="map-q" class="grow" type="search" value="${esc(state.studio.mapFilter)}" placeholder="Filter files & symbols…" autocomplete="off"></label>
      <div data-map-list>${renderStructureMapRows(mapText)}</div>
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
    $("#st-pills").innerHTML = pills("data-st-pill", [["all", "All"], ["active", "Active"], ["att", "Attention"], ["look", ".lookout/"]], state.studio.pill);

    const list = studioFilteredProjects();
    const sel = state.view === "studio" ? state.studio.selected : null;
    const title = (t, n) => `<li class="menu-title mt-2 flex-row justify-between"><span>${t}</span><span class="tabular-nums">${n}</span></li>`;
    let html = "";

    const workingEntries = [...workMap.entries()]
      .map(([projName, sessList]) => [state.projects.find((x) => x.name === projName), sessList])
      .filter(([p]) => p);
    if (workingEntries.length && !state.studio.q && state.studio.pill === "all") {
      html += title("Working now", workingEntries.length);
      for (const [p, sessList] of workingEntries) {
        const cur = sessList[0]?.actions?.[sessList[0].actions.length - 1]?.a || "working";
        html += `<li class="w-full min-w-0"><button type="button" class="flex w-full min-w-0 flex-col items-stretch gap-0.5${sel === p.name ? " menu-active" : ""}" data-select-proj="${esc(p.name)}" data-live>
          <span class="flex min-w-0 items-center gap-2">${dot(true)}<span class="flex-1 truncate font-semibold">${esc(p.name)}</span>${aura(`<span class="badge badge-xs badge-soft badge-primary text-base-content">${esc(sessList.map((s) => s.agent).join(" · "))}</span>`, "inline-block shrink-0")}</span>
          <span class="truncate pl-4 text-xs opacity-60">${esc(cur)}</span>
        </button></li>`;
      }
    }

    for (const b of BUCKETS) {
      const grp = list.filter((p) => p.bucket === b);
      if (!grp.length) continue;
      html += title(b, grp.length);
      for (const p of grp) {
        const sub = p.look?.direction || p.desc || p.last || (p.stack || []).join(" · ") || "No description";
        const doingN = p.look?.doing?.length || 0;
        html += `<li class="w-full min-w-0"><button type="button" class="flex w-full min-w-0 flex-col items-stretch gap-0.5${sel === p.name ? " menu-active" : ""}" data-select-proj="${esc(p.name)}">
          <span class="flex min-w-0 items-center gap-2">${dot(workMap.has(p.name), projectColor(p))}<span class="flex-1 truncate font-semibold">${esc(p.name)}</span><span class="tabular-nums text-[11px] opacity-50">${ago(p.mtime)}</span></span>
          <span class="flex min-w-0 items-center gap-2 pl-4 text-xs"><span class="flex-1 truncate opacity-60">${esc(sub)}</span>${p.dirty > 0 ? `<span class="font-semibold text-warning">${p.dirty} dirty</span>` : ""}${doingN > 0 ? `<span class="font-semibold text-primary">${doingN} doing</span>` : ""}</span>
        </button></li>`;
      }
    }

    if (!list.length) html = `<li class="menu-disabled"><span>No matches. Try clearing the filter.</span></li>`;
    $("#st-items").innerHTML = html;
  }

  function renderStudioCanvas(workMap, force = false) {
    const canvas = $("#st-canvas");
    const activeEl = document.activeElement;
    const editingText = activeEl && canvas.contains(activeEl) && (activeEl.tagName === "TEXTAREA" || (activeEl.tagName === "INPUT" && !/^(checkbox|radio|button|submit|reset)$/i.test(activeEl.type)));
    if (!force && editingText) return;

    const p = state.projects.find((x) => x.name === state.studio.selected);
    if (!p) {
      const workN = [...workMap.values()].reduce((a, b) => a + b.length, 0);
      const attN = state.projects.filter(needsAttention).length;
      canvas.innerHTML = `<div class="hero py-20"><div class="hero-content text-center"><div class="max-w-md">
        <h1 class="text-4xl font-bold tracking-tight">Ready when you are.</h1>
        <p class="py-5 text-base-content/75">${state.projects.length} projects indexed · ${workN ? `${workN} agent${workN > 1 ? "s" : ""} actively working` : "No active agents right now"} · ${attN} need attention.</p>
        <p class="text-base-content/75">Pick a project from the sidebar, or press <kbd class="kbd kbd-sm">⌘K</kbd> to jump anywhere.</p>
      </div></div></div>`;
      delete canvas.dataset.key;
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
      <div class="mb-6 flex flex-col gap-4">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="flex min-w-0 flex-col gap-1.5">
            <div class="flex flex-wrap items-center gap-3">
              <h1 class="text-3xl font-bold tracking-tight">${esc(p.name)}</h1>
              ${p.stack?.length ? `<span class="badge badge-sm badge-soft badge-${scale}">${esc(p.stack.join(" · "))}</span>` : ""}
              ${p.dirty > 0 ? `<span class="badge badge-sm badge-soft badge-warning">${p.dirty} dirty</span>` : ""}
              ${p.ahead && p.ahead !== "0" ? `<span class="badge badge-sm badge-soft badge-warning">${esc(p.ahead)} unpushed</span>` : ""}
            </div>
            <div class="flex flex-wrap items-center gap-2 text-[12.5px] text-base-content/75">
              <span>${esc(p.bucket)}</span>
              ${p.git && p.branch ? `<span>·</span><code>${esc(p.branch)}</code>` : ""}
              ${rURL ? `<span>·</span><a class="link link-hover link-primary font-semibold" href="${esc(rURL)}" target="_blank" rel="noopener">${esc(p.remote)} ↗</a>` : (p.remote ? `<span>·</span><span>${esc(p.remote)}</span>` : "")}
              <span>·</span><span>edited ${agoSuffix(p.mtime)}</span>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" class="btn btn-sm" data-copy-path="${esc(p.name)}">Copy path</button>
            ${isLive && look ? `<div class="join"><button type="button" class="btn btn-sm join-item" data-copy-brief="${esc(p.name)}">Copy brief</button><button type="button" class="btn btn-sm join-item" data-copy-brief-full="${esc(p.name)}">Full</button></div>` : ""}
            ${isLive && !look ? `<button type="button" class="btn btn-sm btn-primary" data-init-proj="${esc(p.name)}">Initialize .lookout/</button>` : ""}
            ${termsUp ? `<div class="join"><button type="button" class="btn btn-sm join-item" data-launch data-proj="${esc(p.name)}" data-kind="shell">Terminal</button><button type="button" class="btn btn-sm join-item" data-launch data-proj="${esc(p.name)}" data-kind="claude">Claude</button><button type="button" class="btn btn-sm join-item" data-launch data-proj="${esc(p.name)}" data-kind="agy">Agy</button></div>` : ""}
          </div>
        </div>
        <div class="tabs tabs-border overflow-x-auto flex-nowrap" role="tablist">
          ${[["workspace", "Workspace", null], ["tasks", "Tasks", taskCnt], ["brain", "Brain", null], ["sessions", "Sessions", sessions.length]].map(([id, lbl, cnt]) =>
            `<button type="button" class="tab gap-1.5${state.studio.tab === id ? " tab-active" : ""}" role="tab" aria-selected="${state.studio.tab === id}" data-ws-tab="${id}">${lbl}${cnt !== null ? `<span class="badge badge-xs badge-ghost">${cnt}</span>` : ""}</button>`
          ).join("")}
        </div>
      </div>`;

    const docEditor = (file, text, label) => `<div class="${CARD}"><div class="card-body gap-2.5 p-3.5"><textarea class="textarea min-h-[180px] w-full resize-y font-mono text-[12.5px] leading-relaxed" id="doc-ta">${esc(text || "")}</textarea><div class="card-actions justify-end"><button type="button" class="btn btn-sm btn-ghost" data-doc-cancel>Cancel</button><button type="button" class="btn btn-sm btn-primary" data-doc-save="${file}">Save ${label}</button></div></div></div>`;
    const docView = (file, title, text, none) => `<section>${secH(title, isLive ? `<button type="button" class="btn btn-xs btn-ghost" data-doc-edit="${file}">Edit</button>` : "")}<div class="${CARD}"><div class="card-body gap-1 p-4 [&_h5]:mt-3 [&_h5]:text-xs [&_h5]:font-bold [&_h5]:uppercase [&_h5]:opacity-60 [&_ul]:list-disc [&_ul]:pl-5">${mdBlock(text) || `<p class="text-base-content/75">${none}</p>`}</div></div></section>`;
    const addForm = (id, inputId, placeholder, label, primary) => isLive ? `<form class="flex items-center gap-2 rounded-t-box border-b border-base-content/10 bg-base-200 px-3 py-2" id="${id}"><input class="input input-ghost input-sm min-w-0 flex-1 focus:bg-transparent" id="${inputId}" type="text" aria-label="${esc(label)}" placeholder="${esc(placeholder)}" autocomplete="off"><button type="submit" class="btn btn-sm${primary ? " btn-primary" : ""}">${label}</button></form>` : "";
    const logRows = (entries, withTime) => logList(entries.map((e) => [esc(e.date) + (withTime && e.time ? " " + esc(e.time) : ""), (e.agent ? `<span class="badge badge-xs badge-soft badge-primary">@${esc(e.agent)}</span> ` : "") + (withTime && e.task ? `<span class="badge badge-xs badge-soft">T${e.task}</span> ` : "") + mdInline(e.text)]));
    const grid = (l, r) => `<div class="grid items-start gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(290px,.9fr)]"><div class="flex min-w-0 flex-col gap-5">${l}</div><div class="flex min-w-0 flex-col gap-5">${r}</div></div>`;

    let bodyHTML = "";
    const tab = state.studio.tab;

    if (tab === "workspace") {
      const stale = new Set(look?.stale || []);
      const leftCol = [];
      if (workingSessions.length) {
        leftCol.push(aura(`<div role="status" class="alert flex flex-col items-stretch gap-2 text-base-content">
          <div class="flex items-center justify-between gap-2 font-bold"><span>Active right now</span><button type="button" class="btn btn-xs btn-ghost" data-ws-tab="sessions">Sessions →</button></div>
          ${workingSessions.map((s) => {
            const cur = s.actions?.[s.actions.length - 1]?.a || "working";
            const claim = (look?.doing || []).find((t) => t.owner === s.agent);
            return `<div class="flex items-center gap-2 font-mono text-[12.5px] [overflow-wrap:anywhere]"><span class="badge badge-sm badge-ghost">${esc(s.agent)}</span>${claim ? `<span class="badge badge-sm badge-soft">T${claim.id}</span>` : ""}<span>${esc(cur)}</span></div>`;
          }).join("")}
        </div>`));
      }

      if (look) {
        leftCol.push(state.studio.editingDoc === "direction.md" ? docEditor("direction.md", look.dirText, "direction") : docView("direction.md", "Direction", look.dirText, "No direction set yet."));
        const activeTasks = [
          ...(look.doing || []).map((t) => ({ ...t, project: p.name, status: "doing", stale: stale.has(t.id) })),
          ...(look.open || []).map((t) => ({ ...t, project: p.name, status: "open", stale: false })),
        ];
        leftCol.push(`<section>${secH(`Tasks <span class="tabular-nums">${activeTasks.length}</span>`, `<button type="button" class="btn btn-xs btn-ghost" data-ws-tab="tasks">All →</button>`)}
          <div class="${TASK_CARD}">
            ${addForm("sh-add-task", "sh-task-raw", "+ Add a task (e.g. fix auth @claude #bug)…", "Add", true)}
            ${activeTasks.length ? taskList(activeTasks.map((t) => taskRowHTML(t, false, workMap)).join("")) : muted("All clear, no open tasks.")}
          </div>
        </section>`);
      } else {
        leftCol.push(`<div class="${CARD}"><div class="card-body p-4"><p>${p.desc ? mdInline(p.desc) : "No <code>.lookout/</code> folder yet."}</p><p class="text-base-content/75">${isLive ? "Click <b>Initialize .lookout/</b> above to add direction, tasks, and shared agent memory." : "Run <code>lookout init</code> in this project."}</p></div></div>`);
      }

      const rightCol = [];
      rightCol.push(`<div class="stats stats-vertical sm:stats-horizontal xl:stats-vertical 2xl:stats-horizontal w-full border border-base-content/10 bg-base-100">
        <div class="stat px-4 py-3"><div class="stat-title">Git state</div><div class="stat-value text-base">${!p.git ? "No git" : (p.dirty ? p.dirty + " uncommitted" : "Clean")}${p.ahead && p.ahead !== "0" ? " · " + esc(p.ahead) + " unpushed" : ""}</div></div>
        <div class="stat px-4 py-3"><div class="stat-title">Code TODOs</div><div class="stat-value text-base">${p.shortcuts || 0}</div></div>
      </div>`);
      if (p.commits?.length) {
        rightCol.push(`<section>${secH("Recent commits")}<div class="${CARD}">${logList(p.commits.map((c) => { const [dt, ...rest] = c.split(/\s{2,}/); return [esc(dt), esc(rest.join("  ") || c)]; }))}</div></section>`);
      }
      if (look) {
        rightCol.push(`<section>${secH("Work log", `<button type="button" class="btn btn-xs btn-ghost" data-ws-tab="brain">Brain →</button>`)}
          <div class="${CARD}">
            ${addForm("sh-add-log", "sh-log-text", "+ Quick log note…", "Log")}
            ${look.log?.length ? logRows(look.log.slice(-5).reverse(), false) : muted("No log entries yet.")}
          </div>
        </section>`);
      }
      if (sessions.length && !workingSessions.length) {
        rightCol.push(`<section>${secH("Latest agent session")}${window.LookoutSessionHTML ? window.LookoutSessionHTML(sessions[0], false) : ""}</section>`);
      }
      bodyHTML = grid(leftCol.join(""), rightCol.join(""));
    } else if (tab === "tasks") {
      if (!look) {
        bodyHTML = empty("No .lookout/ yet", `Initialize <code>.lookout/</code> to track tasks for ${esc(p.name)}.`);
      } else {
        const stale = new Set(look.stale || []);
        const mkGroup = (name, arr, status) => arr?.length ? `<section class="mb-5">${secH(`${name} <span class="tabular-nums">${arr.length}</span>`)}<div class="${TASK_CARD}">${taskList(arr.map((t) => taskRowHTML({ ...t, project: p.name, status, stale: status === "doing" && stale.has(t.id) }, false, workMap)).join(""))}</div></section>` : "";
        bodyHTML = (isLive ? `<div class="${CARD} mb-5">${addForm("sh-add-task", "sh-task-raw", '+ Add a task (e.g. "fix auth @claude #bug")…', "Add task", true)}</div>` : "")
          + mkGroup("Doing", look.doing, "doing")
          + mkGroup("Open", look.open, "open")
          + mkGroup("Done", (look.done || []).slice(-12).reverse(), "done")
          + (!look.doing?.length && !look.open?.length && !look.done?.length ? empty("No tasks yet", "Add your first task above.") : "");
      }
    } else if (tab === "brain") {
      if (!look) {
        bodyHTML = empty("No .lookout/ yet", "Initialize <code>.lookout/</code> to store memory, structure map, and work log.");
      } else {
        const memBlock = state.studio.editingDoc === "memory.md" ? docEditor("memory.md", look.memory, "memory") : docView("memory.md", "Memory", look.memory, "No memory notes yet.");
        bodyHTML = grid(
          `${memBlock}<section>${secH("Structure map")}${renderStructureMap(look.map)}</section>`,
          `<section>${secH("Work log")}<div class="${CARD}">${addForm("sh-add-log", "sh-log-text", "+ Append log note…", "Log")}${look.log?.length ? logRows(look.log.slice().reverse(), true) : muted("No log entries yet.")}</div></section>`);
      }
    } else if (tab === "sessions") {
      bodyHTML = sessions.length
        ? `<div class="flex flex-col gap-3">${sessions.map((s) => window.LookoutSessionHTML ? window.LookoutSessionHTML(s, true) : "").join("")}</div>`
        : empty("No recent sessions", `Agent sessions for ${esc(p.name)} from the last 24 hours appear here.`);
    }

    rerender(canvas, p.name + "|" + tab + "|" + (state.studio.editingDoc || ""), headerHTML + bodyHTML);
  }

  function ensureStudioSelection(workMap) {
    if (!state.studio.selected && state.projects.length && window.innerWidth >= 1024) {
      const projNames = new Set(state.projects.map((p) => p.name));
      const firstWork = [...workMap.keys()].find((name) => projNames.has(name));
      state.studio.selected = firstWork || state.projects[0].name;
    }
  }

  function renderProjectsGallery() {
    const root = $("#proj-root");
    if (!root) return;
    const workMap = workingByProject();
    const workN = [...workMap.values()].reduce((a, b) => a + b.length, 0);
    const attN = state.projects.filter(needsAttention).length;
    const stacks = [...new Set(state.projects.flatMap((p) => p.stack || []))].sort();
    const g = state.gallery;
    if (g.bucket === "att" && !attN) g.bucket = "";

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
      ${pageHead("Projects", `${state.projects.length} repositories · ${workN ? `${workN} agent${workN > 1 ? "s" : ""} active` : "all quiet"} · ${attN} need attention`)}
      <div class="mb-5 flex flex-wrap items-center gap-2">
        ${pills("data-g-bucket", [["", "All"], ...BUCKETS.map((b) => [b, b]), ...(attN ? [["att", "Attention"]] : [])], g.bucket)}
        ${pills("data-g-stack", [["", "All stacks"], ...stacks.slice(0, 7).map((s) => [s, s])], g.stack)}
        <button type="button" class="btn btn-xs${g.lookOnly ? " btn-active btn-primary" : ""}" data-g-look aria-pressed="${g.lookOnly}">.lookout/ only</button>
        <div class="ml-auto">${pills("data-g-sort", [["recent", "Recent"], ["name", "A–Z"], ["dirty", "Dirty"]], g.sort)}</div>
      </div>
      ${list.length ? (() => {
        // Attention first: the rows that need a decision lead, quiet ones follow.
        const row = (p) => {
          const scale = projectColor(p);
          const ws = workMap.get(p.name);
          const cur = ws?.[0]?.actions?.[ws[0].actions.length - 1]?.a;
          const sub = p.look?.direction || p.desc || p.last || "No description yet";
          const doingN = p.look?.doing?.length || 0, openN = p.look?.open?.length || 0;
          const fl = [p.dirty > 0 && `<span class="badge badge-sm badge-soft badge-warning">${p.dirty} dirty</span>`,
            p.ahead && p.ahead !== "0" && `<span class="badge badge-sm badge-soft badge-info">${p.ahead === "?" ? "no upstream" : esc(p.ahead) + " unpushed"}</span>`,
            p.look?.stale?.length && `<span class="badge badge-sm badge-soft badge-error">${p.look.stale.length} stale</span>`,
            (doingN || openN) && `<span class="badge badge-sm badge-ghost">${[doingN && doingN + " doing", openN && openN + " open"].filter(Boolean).join(" · ")}</span>`].filter(Boolean).join("");
          return `<li><button type="button" class="grid w-full grid-cols-1 items-center gap-x-6 gap-y-1 border-b border-base-content/10 px-2 py-3.5 text-left hover:bg-base-200 focus-visible:bg-base-200 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto]" data-open-proj="${esc(p.name)}">
            <span class="flex min-w-0 items-center gap-2 font-semibold">${dot(!!ws, scale)}<span class="truncate">${esc(p.name)}</span>${p.stack?.length ? `<span class="whitespace-nowrap font-mono text-[11px] font-normal uppercase text-base-content/75 max-sm:hidden">${esc(p.stack.join(" · "))}</span>` : ""}</span>
            <span class="min-w-0 truncate text-[13.5px] text-base-content/75">${ws ? `<span class="font-mono text-xs text-base-content">${esc(ws[0].agent)}: ${esc(cur || "working")}</span>` : esc(sub)}</span>
            <span class="flex flex-wrap items-center gap-1.5 whitespace-nowrap text-xs text-base-content/75 sm:justify-end">${fl}<span class="ml-1 tabular-nums">${agoSuffix(p.mtime)}</span></span>
          </button></li>`;
        };
        const att = list.filter(needsAttention), rest = list.filter((p) => !needsAttention(p));
        const block = (title, ps) => ps.length ? `<section class="mb-8">${secH(`${title} <span class="tabular-nums">${ps.length}</span>`)}<ul class="border-t border-base-content/10">${ps.map(row).join("")}</ul></section>` : "";
        return g.bucket === "att" ? block("Needs attention", att) : block("Needs attention", att) + block(att.length ? "Everything else" : "Projects", rest);
      })() : empty("No matching projects", "Try clearing a filter above.")}`;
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
    const rank = (t) => t.stale ? 0 : t.status === "doing" ? 1 : t.status === "open" ? 2 : 3;
    const byProj = new Map();
    for (const t of [...filtered].sort((a, b) => rank(a) - rank(b))) {
      if (!byProj.has(t.project)) byProj.set(t.project, []);
      byProj.get(t.project).push(t);
    }
    const workMap = workingByProject();
    const nProj = new Set(all.filter((t) => t.status !== "done").map((t) => t.project)).size;

    rerender(root, "tasks", `<div class="mx-auto max-w-3xl">
      ${pageHead("Tasks", `${all.filter((t) => t.status === "doing").length} in progress · ${all.filter((t) => t.status === "open").length} open${nProj ? ` across ${nProj} project${nProj > 1 ? "s" : ""}` : ""}`)}
      <div class="mb-5 flex flex-wrap items-center gap-2">
        ${pills("data-tf-status", [["active", "Active"], ["doing", "Doing"], ["stale", "Stale"], ["open", "Open"], ["done", "Done"]], tf.status)}
        ${owners.length ? pills("data-tf-owner", [["", "Everyone"], ...owners.map((o) => [o, "@" + o])], tf.owner) : ""}
      </div>
      ${isLive && lookProjects.length ? `<form class="join mb-5 w-full" id="global-add-task">
        <select class="select join-item w-auto max-w-[40%] font-semibold" id="gat-proj" aria-label="Project">${lookProjects.map((n) => `<option value="${esc(n)}"${tf.project === n ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>
        <input class="input join-item min-w-0 flex-1" id="gat-raw" type="text" aria-label="New task" placeholder='+ Add a task (e.g. "polish sidebar @claude #ui")…' autocomplete="off">
        <button type="submit" class="btn btn-primary join-item">Add</button>
      </form>` : ""}
      ${filtered.length === 0 ? empty("No tasks match", lookProjects.length ? "Try switching the status or owner filter." : "Initialize <code>.lookout/</code> in a project to track tasks here.")
        : [...byProj.entries()].map(([proj, ts]) => `<section class="mb-5">
            <div class="flex items-center justify-between px-1.5 pb-2"><button type="button" class="link link-hover inline-flex items-center gap-2 font-bold" data-open-proj="${esc(proj)}">${esc(proj)} <span class="tabular-nums font-medium text-base-content/75">${ts.length}</span></button></div>
            <div class="${TASK_CARD}">${taskList(ts.map((t) => taskRowHTML(t, false, workMap)).join(""))}</div>
          </section>`).join("")}
    </div>`);
  }

  const VALID_TABS = new Set(["workspace", "tasks", "brain", "sessions"]);
  const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
  const normTab = (t) => t === "overview" ? "workspace" : VALID_TABS.has(t) ? t : "workspace";

  function showView(view) {
    if (!document.getElementById("v-" + view)) view = "studio";
    state.view = view;
    $$(".view").forEach((s) => { s.hidden = s.id !== "v-" + view; });
    $$("#nav-menu a[data-v]").forEach((a) => {
      const on = a.dataset.v === view;
      a.classList.toggle("menu-active", on);
      on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
    });
    $("#nav-drawer").checked = false;
    renderAll(true);
    dispatchEvent(new CustomEvent("view", { detail: view }));
  }

  function renderAll(force = false) {
    const workMap = workingByProject();
    if (state.view === "studio") ensureStudioSelection(workMap);
    updateRailBadges();
    renderStudioList(workMap);
    renderCrumbs();
    if (state.view === "studio") renderStudioCanvas(workMap, force);
    else if (state.view === "projects") renderProjectsGallery();
    else if (state.view === "tasks") renderTasksView();
  }

  function toggleSidebar() {
    if (matchMedia("(min-width: 1024px)").matches) {
      state.studio.collapsed = !state.studio.collapsed;
      localStorage.setItem("lookout-st-col", state.studio.collapsed ? "1" : "0");
      applyCollapsed();
    } else {
      $("#nav-drawer").checked = !$("#nav-drawer").checked;
    }
  }
  function applyCollapsed() {
    $("#drawer").classList.toggle("lg:drawer-open", !state.studio.collapsed);
    document.body.classList.toggle("nav-collapsed", state.studio.collapsed);
    dispatchEvent(new CustomEvent("lookout-sidebar", { detail: state.studio.collapsed }));
  }

  function setProjects(payload) {
    if (!payload) return;
    if (payload.root) state.root = payload.root;
    if (Array.isArray(payload.projects)) state.projects = payload.projects;
    if (Array.isArray(payload.loose)) state.loose = payload.loose;
    renderAll();
    dispatchEvent(new CustomEvent("lookout-projects"));
    dispatchEvent(new CustomEvent("lookout-projects", { detail: state.projects }));
  }

  function setSessions(map) {
    state.sessions = map;
    renderAll();
    dispatchEvent(new CustomEvent("lookout-sessions", { detail: map }));
  }

  function openProject(name, tab = "workspace") {
    if (state.studio.selected !== name) state.studio.mapFilter = "";
    state.studio.selected = name;
    state.studio.tab = normTab(tab);
    state.studio.editingDoc = null;
    const targetHash = "p/" + encodeURIComponent(name) + (state.studio.tab !== "workspace" ? "/" + state.studio.tab : "");
    if (location.hash.slice(1) !== targetHash) location.hash = targetHash;
    if (state.view !== "studio") showView("studio");
    else { $("#nav-drawer").checked = false; renderAll(true); }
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
    items.push({ tag: "Theme", label: "Toggle light / dark", sub: currentTheme(), act: () => applyTheme(currentTheme() === "dark" ? "light" : "dark") });
    if (!q) return items.slice(0, 14);
    return items.filter((i) => (i.tag + " " + i.label + " " + i.sub).toLowerCase().includes(q)).slice(0, 18);
  }

  function renderCmdk() {
    const list = cmdkItems($("#cmdk-q").value);
    state.cmdkIdx = Math.max(0, Math.min(state.cmdkIdx, list.length - 1));
    $("#cmdk-list").innerHTML = list.length ? list.map((it, i) =>
      `<li><button type="button" class="${i === state.cmdkIdx ? "menu-active " : ""}flex w-full items-center gap-2.5" data-cmdk-idx="${i}"><span class="badge badge-sm badge-soft shrink-0">${esc(it.tag)}</span><span class="truncate">${esc(it.label)}</span><span class="ml-auto max-w-[180px] truncate text-xs opacity-60">${esc(it.sub)}</span></button></li>`
    ).join("") : `<li class="menu-disabled"><span>No matching commands.</span></li>`;
    $("#cmdk-list")._items = list;
    $("#cmdk-list .menu-active")?.scrollIntoView({ block: "nearest" });
  }

  function openCmdk() { const m = $("#cmdk"); m.hidden = false; m.classList.add("modal-open"); $("#cmdk-q").value = ""; state.cmdkIdx = 0; renderCmdk(); $("#cmdk-q").focus(); }
  function closeCmdk() { const m = $("#cmdk"); m.classList.remove("modal-open"); m.hidden = true; }

  function route() {
    if (location.hash === "#main") { $("#main")?.focus(); return; }
    const raw = location.hash.slice(1);
    if (raw.startsWith("p/")) {
      const [rawName, rawTab] = raw.slice(2).split("/");
      const name = safeDecode(rawName);
      if (state.studio.selected !== name) { state.studio.mapFilter = ""; state.studio.editingDoc = null; }
      state.studio.selected = name;
      state.studio.tab = normTab(safeDecode(rawTab || ""));
      showView("studio");
    } else {
      showView(safeDecode(raw) || "studio");
    }
  }

  document.addEventListener("click", async (e) => {
    const sm = e.target.closest("[data-start-menu]");
    if (sm) {
      const key = JSON.stringify([sm.dataset.proj, +sm.dataset.id]);
      state.openStartMenu = state.openStartMenu === key ? null : key;
      renderAll();
      return;
    }
    if (state.openStartMenu && !e.target.closest(".start-wrap")) { state.openStartMenu = null; renderAll(); }

    const sel = e.target.closest("[data-select-proj]");
    if (sel) { openProject(sel.dataset.selectProj, "workspace"); return; }

    const op = e.target.closest("[data-open-proj]");
    if (op) { openProject(op.dataset.openProj, "workspace"); return; }

    const wsTab = e.target.closest("[data-ws-tab]");
    if (wsTab) { openProject(state.studio.selected, wsTab.dataset.wsTab); return; }

    if (e.target.closest("#nav-toggle")) { toggleSidebar(); return; }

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
    if (lb) { window.LookoutTerm?.launch?.(lb.dataset.proj, lb.dataset.kind); return; }

    const initBtn = e.target.closest("[data-init-proj]");
    if (initBtn) {
      try { await api("/api/init", { project: initBtn.dataset.initProj }); toast("Initialized .lookout/"); }
      catch (err) { toast(err.message, "err"); }
      return;
    }

    const tTog = e.target.closest("[data-task-toggle]");
    if (tTog) {
      const project = tTog.dataset.proj, id = +tTog.dataset.id, opName = tTog.dataset.op;
      try { await api("/api/tasks/" + opName, { project, id }); toast(opName === "done" ? `Completed T${id}` : `Reopened T${id}`); }
      catch (err) { tTog.checked = !tTog.checked; toast(err.message, "err"); }
      return;
    }
    const tStart = e.target.closest("[data-task-start]");
    if (tStart) {
      const project = tStart.dataset.proj, id = +tStart.dataset.id, owner = tStart.dataset.owner || "";
      state.openStartMenu = null;
      try { await api("/api/tasks/start", { project, id, owner }); toast(`Started T${id}${owner ? " @" + owner : ""}`); }
      catch (err) { toast(err.message, "err"); }
      return;
    }
    const tReopen = e.target.closest("[data-task-reopen]");
    if (tReopen) {
      const project = tReopen.dataset.proj, id = +tReopen.dataset.id;
      try { await api("/api/tasks/reopen", { project, id }); toast(`Moved T${id} to Open`); }
      catch (err) { toast(err.message, "err"); }
      return;
    }

    const docEdit = e.target.closest("[data-doc-edit]");
    if (docEdit) { state.studio.editingDoc = docEdit.dataset.docEdit; renderStudioCanvas(workingByProject(), true); $("#doc-ta")?.focus(); return; }
    if (e.target.closest("[data-doc-cancel]")) { state.studio.editingDoc = null; renderStudioCanvas(workingByProject(), true); return; }
    const docSave = e.target.closest("[data-doc-save]");
    if (docSave) {
      try {
        const content = $("#doc-ta")?.value ?? "";
        const file = docSave.dataset.docSave;
        await api("/api/doc", { project: state.studio.selected, file, content });
        state.studio.editingDoc = null;
        renderStudioCanvas(workingByProject(), true);
        toast("Saved " + file);
      } catch (err) { toast(err.message, "err"); }
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.id === "st-q") { state.studio.q = e.target.value; renderStudioList(workingByProject()); }
    if (e.target.id === "cmdk-q") { state.cmdkIdx = 0; renderCmdk(); }
    if (e.target.id === "map-q") {
      state.studio.mapFilter = e.target.value;
      const box = e.target.closest("[data-map]");
      const listEl = box?.querySelector("[data-map-list]");
      const p = state.projects.find((x) => x.name === state.studio.selected);
      if (listEl && p?.look?.map) listEl.innerHTML = renderStructureMapRows(p.look.map);
    }
  });

  document.addEventListener("submit", async (e) => {
    if (e.target.id === "sh-add-task") {
      e.preventDefault();
      const inp = $("#sh-task-raw"), raw = inp.value.trim();
      if (!raw) return;
      inp.value = "";
      try { await api("/api/tasks/add", { project: state.studio.selected, raw }); toast("Added task"); renderStudioCanvas(workingByProject(), true); }
      catch (err) { const el = $("#sh-task-raw"); if (el) el.value = raw; toast(err.message, "err"); }
    }
    if (e.target.id === "global-add-task") {
      e.preventDefault();
      const proj = $("#gat-proj").value, inp = $("#gat-raw"), raw = inp.value.trim();
      if (!proj || !raw) return;
      inp.value = "";
      try { await api("/api/tasks/add", { project: proj, raw }); toast("Added task to " + proj); }
      catch (err) { const el = $("#gat-raw"); if (el) el.value = raw; toast(err.message, "err"); }
    }
    if (e.target.id === "sh-add-log") {
      e.preventDefault();
      const inp = $("#sh-log-text"), text = inp.value.trim();
      if (!text) return;
      inp.value = "";
      try { await api("/api/log", { project: state.studio.selected, text }); toast("Added log entry"); renderStudioCanvas(workingByProject(), true); }
      catch (err) { const el = $("#sh-log-text"); if (el) el.value = text; toast(err.message, "err"); }
    }
  });

  document.addEventListener("keydown", (e) => {
    const act = document.activeElement;
    const inXterm = !!act?.closest?.(".xterm");
    const key = e.key.toLowerCase();
    if (key === "k" && (e.metaKey || e.ctrlKey) && !(inXterm && e.ctrlKey && !e.metaKey)) { e.preventDefault(); $("#cmdk").hidden ? openCmdk() : closeCmdk(); return; }
    if (key === "b" && (e.metaKey || e.ctrlKey) && !(inXterm && e.ctrlKey && !e.metaKey)) {
      e.preventDefault();
      toggleSidebar();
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
    if (key === "s" && (e.metaKey || e.ctrlKey) && state.studio.editingDoc) { e.preventDefault(); $("[data-doc-save]")?.click(); return; }

    const typing = act && (/INPUT|TEXTAREA|SELECT/.test(act.tagName) || inXterm);
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "/") {
      e.preventDefault();
      if (matchMedia("(min-width: 1024px)").matches) {
        if (state.studio.collapsed) { state.studio.collapsed = false; localStorage.setItem("lookout-st-col", "0"); applyCollapsed(); }
      } else {
        $("#nav-drawer").checked = true;
      }
      $("#st-q")?.focus();
      $("#st-q")?.select();
      return;
    }
    if (e.key === "1") { location.hash = "studio"; return; }
    if (e.key === "2") { location.hash = "projects"; return; }
    if (e.key === "3") { location.hash = "tasks"; return; }
    if (e.key === "4" && $("#nav-menu a[data-v='agents']")) { location.hash = "agents"; return; }
    if (e.key === "6" && $("#nav-menu a[data-v='scene']")) { location.hash = "scene"; return; }
    if (e.key === "5") { const tv = $("#nav-menu a[data-v='terms']"); if (tv) location.hash = tv.dataset.v; return; }
    if (state.view === "studio" && (e.key === "j" || e.key === "k")) {
      const rows = $$("#st-items [data-select-proj]:not([data-live])");
      if (!rows.length) return;
      e.preventDefault();
      const idx = rows.findIndex((r) => r.dataset.selectProj === state.studio.selected);
      const next = e.key === "j" ? Math.min(rows.length - 1, idx + 1) : Math.max(0, idx - 1);
      openProject(rows[next].dataset.selectProj, state.studio.tab);
      $("#st-items .menu-active:not([data-live])")?.scrollIntoView({ block: "nearest" });
    }
  });

  window.Lookout = {
    esc, mdInline, mdBlock, ago, fmtK, toast, api, isLive, currentTheme, pills, empty, secH, pageHead,
    getProjects: () => state.projects,
    getQuery: () => state.studio.q,
    setProjects,
    setSessions,
    openProject,
  };

  document.addEventListener("change", (e) => { if (e.target.name === "theme") applyTheme(e.target.value); });
  applyTheme(localStorage.getItem("lookout-theme") || "");
  applyCollapsed();
  addEventListener("hashchange", route);
  route();
})();
