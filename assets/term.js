// Optional terminal tabs backed by termd (a separate local daemon). Tabs live in the daemon, so closing the panel,
// switching tabs or reloading never restarts a session. Needs E() from live.js.
(() => {
  const T = new Map(); // id -> {tab, term, fit, el, ws}
  let cur = null;
  const tp = document.getElementById("tp"), tx = document.getElementById("tx"), bar = document.getElementById("tabs"), nt = document.getElementById("nt");
  const api = (m, p, b) => fetch(TD.url + p, { method: m, headers: { "X-Token": TD.tok, "Content-Type": "application/json" }, body: b && JSON.stringify(b) })
    .then((r) => { if (!r.ok) throw new Error("termd " + r.status); return r.status === 204 ? null : r.json(); });

  function drawBar() {
    bar.innerHTML = [...T.values()].map(({ tab }) => '<span class="tab' + (tab.id === cur ? " on" : "") + '" data-id="' + E(tab.id) + '">'
      + '<button class="sel" aria-pressed="' + (tab.id === cur) + '">' + E(tab.project) + " · " + E(tab.kind) + "</button>"
      + '<button class="x" aria-label="Close tab ' + E(tab.project) + " " + E(tab.kind) + '">✕</button></span>').join("");
    tp.hidden = !T.size;
    document.getElementById("tnone").hidden = !!T.size || document.body.classList.contains("termd-off");
    nt.hidden = !T.size; nt.textContent = T.size;
  }

  function connect(s) {
    const ws = new WebSocket(TD.url.replace(/^http/, "ws") + "/tabs/" + s.tab.id + "/ws?t=" + TD.tok);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => { s.term.reset(); ws.send("\x01" + JSON.stringify([s.term.cols, s.term.rows])); }; // ring replays after reset
    ws.onmessage = (e) => s.term.write(new Uint8Array(e.data));
    ws.onclose = () => { if (T.get(s.tab.id) === s) setTimeout(() => T.get(s.tab.id) === s && connect(s), 2000); };
    s.ws = ws;
  }

  function add(tab) {
    const el = document.createElement("div");
    el.className = "tv"; el.hidden = true; tx.appendChild(el);
    const term = new Terminal({ fontFamily: "SF Mono, ui-monospace, Menlo, monospace", fontSize: 13, cursorBlink: true, scrollback: 5000,
      theme: { background: "#1e1e1e", foreground: "#f5f5f7", cursor: "#0a84ff", selectionBackground: "#3a4f6e" } });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit); term.open(el);
    const s = { tab, term, fit, el, ws: null };
    term.onData((d) => s.ws?.readyState === 1 && s.ws.send(d));
    term.onResize(({ cols, rows }) => s.ws?.readyState === 1 && s.ws.send("\x01" + JSON.stringify([cols, rows])));
    T.set(tab.id, s);
    connect(s);
    return s;
  }

  function focus(id) {
    cur = id;
    if (location.hash !== "#terms") location.hash = "terms";
    for (const [k, s] of T) s.el.hidden = k !== id;
    drawBar();
    const s = T.get(id);
    if (s) requestAnimationFrame(() => { s.fit.fit(); s.term.focus(); });
  }

  async function kill(id) {
    const s = T.get(id);
    if (!s) return;
    T.delete(id); s.ws?.close(); s.term.dispose(); s.el.remove();
    api("DELETE", "/tabs/" + id).catch(() => {});
    if (cur === id) { const next = [...T.keys()].pop(); next ? focus(next) : (cur = null, drawBar()); } else drawBar();
  }

  function setUp(ok) {
    document.body.classList.toggle("termd-off", !ok);
    document.getElementById("tdown").hidden = ok;
    drawBar();
  }

  bar.addEventListener("click", (e) => {
    const t = e.target.closest(".tab");
    if (!t) return;
    e.target.closest(".x") ? kill(t.dataset.id) : focus(t.dataset.id);
  });
  const refit = () => { const s = T.get(cur); if (s && location.hash === "#terms") requestAnimationFrame(() => s.fit.fit()); };
  addEventListener("resize", refit);
  addEventListener("view", (e) => e.detail === "terms" && refit());

  document.addEventListener("click", async (e) => {
    const b = e.target.closest(".tb button");
    if (!b) return;
    b.disabled = true;
    try { focus(add(await api("POST", "/tabs", { project: b.dataset.p, kind: b.dataset.c })).tab.id); }
    catch { setUp(false); }
    finally { b.disabled = false; }
  });

  function addTb() {
    document.querySelectorAll("#cards article").forEach((a) => {
      if (a.querySelector(".tb")) return;
      const n = a.querySelector("h3").textContent;
      a.querySelector("header").insertAdjacentHTML("afterend", '<div class="tb">' + ["shell", "claude", "agy"].map((c) =>
        '<button data-c="' + c + '" data-p="' + E(n) + '">' + (c === "shell" ? "terminal" : c) + "</button>").join("") + "</div>");
    });
  }
  new MutationObserver(addTb).observe(document.getElementById("cards"), { childList: true });
  addTb();

  if (!TD.tok) { setUp(false); return; }
  api("GET", "/tabs").then((list) => { setUp(true); list.forEach(add); drawBar(); }).catch(() => setUp(false));
})();
