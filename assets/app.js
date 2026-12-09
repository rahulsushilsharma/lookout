// App shell: view routing (#projects, #agents, #terms, #p/<name>), project filter and the detail panel.
// Runs on the static page too, where only the projects view exists.
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const q = $("#q"), sheet = $("#sheet"), shb = $("#shb"), titles = { projects: "Projects", agents: "Agents", terms: "Terminals" };
  let group = "", opener = null, pushed = false;

  window.applyFilter = () => {
    const v = q.value.trim().toLowerCase();
    let shown = 0;
    for (const a of $$("#cards article")) {
      const ok = a.dataset.q.includes(v) && (!group || (group === "att" ? a.hasAttribute("data-att") : a.dataset.b === group));
      a.hidden = !ok; shown += ok;
    }
    $$("#cards .group").forEach((g) => g.hidden = !g.querySelector("article:not([hidden])"));
    $$("#counts .seg button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.f === group));
    $("#nomatch").hidden = shown > 0 || !$("#cards article");
  };

  function show(view) {
    if (!$("#v-" + view)) view = "projects";
    for (const s of $$(".view")) s.hidden = s.id !== "v-" + view;
    $$(".rail a").forEach((a) => a.dataset.v === view ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
    $("#vt").textContent = titles[view];
    $(".search").hidden = view !== "projects";
    dispatchEvent(new CustomEvent("view", { detail: view }));
  }

  function openSheet(name) {
    const h = $$("#cards article h3").find((h) => h.textContent === name);
    if (!h) return closeSheet();
    const a = h.closest("article");
    opener = a.querySelector(".open");
    shb.innerHTML = a.querySelector("header").outerHTML.replace(/<button class="open"[^>]*>(.*?)<\/button>/, '<span id="sht">$1</span>')
      + (a.querySelector(".busyline")?.outerHTML || "") + (a.querySelector(".tb")?.outerHTML || "")
      + a.querySelector(".flags").outerHTML + a.querySelector(".more").innerHTML
      + (window.sessFor ? window.sessFor(name) : "");
    sheet.hidden = false;
    document.body.classList.add("locked");
    $("aside", sheet).focus();
  }

  function closeSheet() {
    if (sheet.hidden) return;
    sheet.hidden = true;
    document.body.classList.remove("locked");
    opener?.focus();
  }

  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h.startsWith("p/")) { show("projects"); openSheet(h.slice(2)); } else { closeSheet(); show(h || "projects"); }
  }

  document.addEventListener("click", (e) => {
    const o = e.target.closest("#cards .open");
    if (o) { pushed = true; location.hash = "p/" + encodeURIComponent(o.textContent); return; }
    const f = e.target.closest("#counts .seg button");
    if (f) { group = f.dataset.f; applyFilter(); return; }
    if (e.target.closest("[data-close]")) pushed ? history.back() : (location.hash = "projects");
  });

  document.addEventListener("keydown", (e) => {
    if (!sheet.hidden) {
      if (e.key === "Escape") { e.preventDefault(); $("[data-close].x").click(); }
      if (e.key === "Tab") { // keep focus inside the panel
        const f = $$("button, a[href], summary, [tabindex]", $("aside", sheet)).filter((x) => !x.disabled && x.offsetParent);
        if (f.length && e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
        else if (f.length && !e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
      }
      return;
    }
    const typing = /INPUT|TEXTAREA/.test(document.activeElement.tagName) || document.activeElement.closest(".xterm");
    if ((e.key === "/" && !typing) || (e.key === "k" && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      if (location.hash && !location.hash.startsWith("#projects")) location.hash = "projects";
      q.focus(); q.select();
    }
  });

  q.addEventListener("input", applyFilter);
  addEventListener("hashchange", route);
  applyFilter();
  route();
  setTimeout(() => document.body.classList.add("ready"), 1000); // card stagger only on first paint, not on live refresh
})();
