// Optional terminal tabs backed by termd (a separate local daemon). Tabs live in the daemon, so closing the panel,
// switching tabs or reloading never restarts a session.
fetch("/api/config").then((r) => r.json()).then(({ termd: TD }) => {
  const L = window.Lookout;
  const E = L.esc;
  const T = new Map(); // id -> {tab, term, fit, el, ws}
  let cur = null, up = false;
  let docked = localStorage.getItem("lookout-term-dock") === "1";
  let dockHidden = false;
  const clampH = (h) => Math.max(200, Math.min(Math.round(window.innerHeight * 0.72), h));
  let dockHeight = clampH(Number(localStorage.getItem("lookout-term-h")) || 320);
  const baseURL = TD.url.replace(/\/+$/, "");

  const tp = document.getElementById("tp"), tx = document.getElementById("tx"), bar = document.getElementById("tabs");
  const ctrl = document.getElementById("tp-controls"), nt = document.getElementById("nt");
  const launchBox = document.getElementById("term-launch"), projSel = document.getElementById("term-proj");
  const termsSection = document.getElementById("v-terms");

  const dock = document.createElement("div");
  dock.id = "term-dock";
  dock.hidden = true;
  dock.className = "fixed inset-x-0 bottom-0 z-25 flex h-(--dock-h,320px) flex-col border-t border-base-content/10 bg-base-100 shadow-2xl lg:left-72 in-[.nav-collapsed]:lg:left-0 [&_#tp]:h-full [&_#tp]:min-h-0 [&_#tp]:rounded-none [&_#tp]:border-0 [&_#tp]:shadow-none";
  dock.innerHTML = '<div class="dock-handle grid h-3 shrink-0 cursor-ns-resize place-items-center bg-base-200" title="Drag to resize terminal dock"><div class="h-1 w-10 rounded-full bg-base-content/20"></div></div><div class="dock-slot flex min-h-0 flex-1 flex-col"></div>';
  document.body.appendChild(dock);
  const dockSlot = dock.querySelector(".dock-slot");
  const dockHandle = dock.querySelector(".dock-handle");

  // xterm loads from the CDN only when termd is configured, so a plain dashboard makes no third-party requests.
  const loadXterm = () => {
    const css = document.createElement("link");
    Object.assign(css, { rel: "stylesheet", href: "https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css", integrity: "sha384-8Xk9wy/gzEDUKrXtrmCFa2bBuK3BpjpDuL/p0SeKQX19Khl/M+lHOgD/CyYf7efP", crossOrigin: "anonymous" });
    document.head.appendChild(css);
    const script = (src, integrity) => new Promise((ok, fail) => {
      const el = Object.assign(document.createElement("script"), { src, integrity, crossOrigin: "anonymous", onload: ok, onerror: fail });
      document.head.appendChild(el);
    });
    return script("https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js", "sha384-M169f14mRZOXm3hD/v2Ti0ThIT/RnAQagXA9nlE15yHAtrW19gdePJh/HaTzUOe/")
      .then(() => script("https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js", "sha384-iF+jqbuti4XlB64clWgFWYEscb+UnSRv3VgVikGYZu+otNFnSHr7y7NcKfBnGizn"));
  };
  const api = (m, p, b) => fetch(baseURL + p, { method: m, headers: { "X-Token": TD.tok, "Content-Type": "application/json" }, body: b && JSON.stringify(b) })
    .then((r) => {
      if (!r.ok) { const e = new Error("termd " + r.status); e.httpStatus = r.status; throw e; }
      return r.status === 204 ? null : r.json();
    });

  const xtermTheme = (mode) => mode === "dark"
    ? { background: "#141413", foreground: "#f5f5f4", cursor: "#38bdf8", selectionBackground: "#334155" }
    : { background: "#fafaf9", foreground: "#171717", cursor: "#11a8ff", selectionBackground: "#bae6fd" };

  function syncProjectSelect(projects) {
    if (!projSel) return;
    const prev = projSel.value;
    projSel.innerHTML = (projects || []).map((p) => `<option value="${E(p.name)}">${E(p.name)}</option>`).join("");
    if (prev && [...projSel.options].some((o) => o.value === prev)) projSel.value = prev;
  }

  function refit() {
    const s = T.get(cur);
    if (!s) return;
    if (location.hash === "#terms" || !dock.hidden) {
      requestAnimationFrame(() => s.fit.fit());
    }
  }

  function drawControls() {
    if (!ctrl) return;
    const inDock = !dock.hidden;
    if (inDock) {
      ctrl.innerHTML = '<button type="button" class="btn btn-xs btn-ghost" data-dock-act="full">Full view</button><button type="button" class="btn btn-xs btn-ghost" data-dock-act="hide">Hide</button>';
    } else {
      ctrl.innerHTML = '<button type="button" class="btn btn-xs btn-ghost" data-dock-act="dock">Dock bottom</button>';
    }
  }

  function syncDock() {
    const onTerms = location.hash === "#terms";
    const showDock = docked && !dockHidden && T.size > 0 && !onTerms;
    if (showDock) {
      dockHeight = clampH(dockHeight);
      if (tp.parentElement !== dockSlot) dockSlot.appendChild(tp);
      dock.style.setProperty("--dock-h", dockHeight + "px");
      document.body.style.setProperty("--dock-h", dockHeight + "px");
      dock.hidden = false;
      document.body.classList.add("has-dock");
    } else {
      if (tp.parentElement !== termsSection) termsSection.appendChild(tp);
      dock.hidden = true;
      document.body.classList.remove("has-dock");
    }
    drawControls();
    refit();
  }

  function drawBar() {
    bar.innerHTML = [...T.values()].map(({ tab }) => '<span role="tab" class="relative -mb-px flex h-8 w-52 min-w-24 shrink items-center gap-1 rounded-t-lg pl-3 pr-1 text-xs whitespace-nowrap '
      // Chrome look: active tab joins the terminal below; inactive ones get a thin divider
      + (tab.id === cur ? "z-10 border border-b-0 border-base-content/10 bg-base-100 font-medium" : "text-base-content/60 hover:bg-base-content/5 hover:text-base-content before:absolute before:left-0 before:h-4 before:w-px before:bg-base-content/15 first:before:hidden")
      + '" data-id="' + E(tab.id) + '" aria-selected="' + (tab.id === cur) + '">'
      + '<button type="button" class="sel min-w-0 flex-1 cursor-default truncate text-left" title="' + E(tab.project) + " · " + E(tab.kind) + '">' + E(tab.project) + " · " + E(tab.kind) + "</button>"
      + '<button type="button" class="x btn btn-ghost btn-xs btn-circle size-5 min-h-0 p-0 opacity-50 hover:opacity-100" aria-label="Close tab ' + E(tab.project) + " " + E(tab.kind) + '">✕</button></span>').join("");
    tp.hidden = !T.size;
    document.getElementById("tnone").hidden = !!T.size || !up;
    if (launchBox) launchBox.hidden = !up;
    nt.hidden = !T.size; nt.textContent = T.size;
    syncDock();
  }

  function removeLocal(id) {
    const s = T.get(id);
    if (!s) return;
    T.delete(id); s.ws?.close(); s.term.dispose(); s.el.remove();
    if (cur === id) {
      const next = [...T.keys()].pop();
      next ? focus(next, true) : (cur = null, drawBar());
    } else drawBar();
  }

  function connect(s) {
    const ws = new WebSocket(baseURL.replace(/^http/, "ws") + "/tabs/" + encodeURIComponent(s.tab.id) + "/ws?t=" + encodeURIComponent(TD.tok));
    ws.binaryType = "arraybuffer";
    ws.onopen = () => { s.retries = 0; s.term.reset(); ws.send("\x01" + JSON.stringify([s.term.cols, s.term.rows])); };
    ws.onmessage = (e) => s.term.write(new Uint8Array(e.data));
    ws.onclose = () => {
      if (T.get(s.tab.id) !== s) return;
      const delay = Math.min(10000, 2000 * Math.pow(1.5, s.retries || 0));
      setTimeout(() => {
        if (T.get(s.tab.id) !== s) return;
        loadXterm().then(() => api("GET", "/tabs")).then((list) => {
          if (T.get(s.tab.id) !== s) return;
          if (list.some((t) => t.id === s.tab.id)) connect(s);
          else removeLocal(s.tab.id);
        }).catch(() => {
          if (T.get(s.tab.id) !== s) return;
          if ((s.retries || 0) < 5) { s.retries = (s.retries || 0) + 1; connect(s); }
        });
      }, delay);
    };
    s.ws = ws;
  }

  function add(tab) {
    const el = document.createElement("div");
    el.className = "h-full"; el.hidden = true; tx.appendChild(el);
    const term = new Terminal({
      fontFamily: "SF Mono, ui-monospace, Menlo, monospace",
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      theme: xtermTheme(L.currentTheme()),
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit); term.open(el);
    const s = { tab, term, fit, el, ws: null };
    term.onData((d) => s.ws?.readyState === 1 && s.ws.send(d));
    term.onResize(({ cols, rows }) => s.ws?.readyState === 1 && s.ws.send("\x01" + JSON.stringify([cols, rows])));
    T.set(tab.id, s);
    connect(s);
    if (!cur) cur = tab.id;
    return s;
  }

  function focus(id, stayPut = false) {
    cur = id;
    if (!stayPut && !docked && location.hash !== "#terms") location.hash = "terms";
    for (const [k, s] of T) s.el.hidden = k !== id;
    drawBar();
    const s = T.get(id);
    if (s) requestAnimationFrame(() => { s.fit.fit(); s.term.focus(); });
  }

  async function kill(id) {
    if (!T.has(id)) return;
    removeLocal(id);
    api("DELETE", "/tabs/" + encodeURIComponent(id)).catch(() => {});
  }

  async function launch(project, kind) {
    if (!project) return;
    if (typeof Terminal === "undefined" || typeof FitAddon === "undefined") {
      L.toast("Terminal library unavailable", "err");
      return;
    }
    try {
      const tab = await api("POST", "/tabs", { project, kind });
      if (docked && location.hash !== "#terms") {
        dockHidden = false;
        focus(add(tab).tab.id, true);
      } else {
        focus(add(tab).tab.id, false);
      }
    } catch (err) {
      if (!err?.httpStatus) setUp(false);
      L.toast(err?.message || "Could not reach termd", "err");
    }
  }

  function toggleDock() {
    if (!T.size) return;
    if (location.hash === "#terms") {
      docked = true;
      dockHidden = false;
      localStorage.setItem("lookout-term-dock", "1");
      location.hash = "studio";
    } else if (docked && !dockHidden) {
      dockHidden = true;
    } else {
      docked = true;
      dockHidden = false;
      localStorage.setItem("lookout-term-dock", "1");
    }
    syncDock();
  }

  function setUp(ok) {
    up = ok;
    document.body.classList.toggle("termd-off", !ok);
    document.getElementById("tdown").hidden = ok;
    drawBar();
    window.Lookout.setProjects?.({});
  }

  bar.addEventListener("click", (e) => {
    const t = e.target.closest("[data-id]");
    if (!t) return;
    e.target.closest(".x") ? kill(t.dataset.id) : focus(t.dataset.id, !dock.hidden);
  });

  ctrl?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-dock-act]");
    if (!b) return;
    const act = b.dataset.dockAct;
    if (act === "dock") {
      docked = true; dockHidden = false;
      localStorage.setItem("lookout-term-dock", "1");
      if (location.hash === "#terms") location.hash = "studio";
      else syncDock();
    } else if (act === "full") {
      docked = false; dockHidden = false;
      localStorage.setItem("lookout-term-dock", "0");
      location.hash = "terms";
    } else if (act === "hide") {
      dockHidden = true;
      syncDock();
    }
  });

  dockHandle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const startY = e.clientY, startH = dockHeight;
    const onMove = (ev) => {
      dockHeight = clampH(startH + (startY - ev.clientY));
      dock.style.setProperty("--dock-h", dockHeight + "px");
      document.body.style.setProperty("--dock-h", dockHeight + "px");
      refit();
    };
    const onUp = () => {
      localStorage.setItem("lookout-term-h", String(dockHeight));
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onUp);
    };
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", onUp);
  });

  launchBox?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tc]");
    if (btn && projSel?.value) launch(projSel.value, btn.dataset.tc);
  });

  addEventListener("resize", () => {
    if (!dock.hidden) {
      dockHeight = clampH(dockHeight);
      dock.style.setProperty("--dock-h", dockHeight + "px");
      document.body.style.setProperty("--dock-h", dockHeight + "px");
    }
    refit();
  });
  addEventListener("lookout-sidebar", () => { refit(); setTimeout(refit, 220); });
  addEventListener("view", () => syncDock());
  addEventListener("lookout-projects", (e) => syncProjectSelect(e.detail));
  addEventListener("lookout-theme", (e) => {
    const th = xtermTheme(e.detail);
    for (const s of T.values()) s.term.options.theme = th;
  });

  window.LookoutTerm = {
    isUp: () => up,
    launch,
    toggleDock,
    hasTabs: () => T.size > 0,
    isDocked: () => !dock.hidden,
  };
  syncProjectSelect(L.getProjects());

  if (!TD.tok) {
    // No termd configured: hide the Terminals view entirely, as the server-rendered page did.
    document.querySelector('#nav-menu [data-v="terms"]')?.parentElement.remove();
    termsSection?.remove();
    return;
  }
  loadXterm().then(() => api("GET", "/tabs")).then((list) => {
    if (typeof Terminal === "undefined" || typeof FitAddon === "undefined") { setUp(false); return; }
    setUp(true);
    list.forEach(add);
    if (cur) for (const [k, s] of T) s.el.hidden = k !== cur;
    drawBar();
  }).catch(() => setUp(false));
});
