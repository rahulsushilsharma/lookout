import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ASSETS_DIR = join(import.meta.dir, "..", "internal", "ui", "assets");

function readAsset(name) {
  return readFileSync(join(ASSETS_DIR, name), "utf8");
}

function makeEl() {
  const classes = new Set();
  return {
    innerHTML: "",
    textContent: "",
    value: "",
    hidden: false,
    checked: false,
    dataset: {},
    style: { setProperty() {} },
    classList: {
      add: (...xs) => xs.forEach((x) => classes.add(x)),
      remove: (...xs) => xs.forEach((x) => classes.delete(x)),
      toggle: (x, force) => (force === undefined ? (classes.has(x) ? classes.delete(x) : classes.add(x)) : force ? classes.add(x) : classes.delete(x)),
      contains: (x) => classes.has(x),
    },
    setAttribute() {},
    hasAttribute: () => false,
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    closest: () => null,
    focus() {},
    select() {},
    scrollIntoView() {},
    appendChild() {},
    remove() {},
    replaceChildren() {},
    click() {},
  };
}

function loadUI() {
  const byId = new Map();
  const getById = (id) => {
    if (!byId.has(id)) byId.set(id, makeEl());
    return byId.get(id);
  };
  const body = makeEl();
  body.classList.add("live");

  const storage = new Map();
  const listeners = new Map();

  const windowMock = {
    location: { hash: "#studio" },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of listeners.get(ev.type) || []) fn(ev);
      return true;
    },
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    EventSource: class EventSource {
      addEventListener() {}
      close() {}
    },
    setInterval: () => 0,
    clearInterval() {},
  };

  const documentMock = {
    body,
    documentElement: { dataset: {} },
    activeElement: null,
    hidden: false,
    getElementById: getById,
    querySelector(sel) {
      if (sel.startsWith("#")) return getById(sel.slice(1));
      return makeEl();
    },
    querySelectorAll() {
      return [];
    },
    createElement: () => makeEl(),
    addEventListener(type, fn) {
      windowMock.addEventListener(type, fn);
    },
  };

  const evalInHarness = (src) => {
    const fn = new Function(
      "window",
      "document",
      "location",
      "localStorage",
      "matchMedia",
      "getComputedStyle",
      "CustomEvent",
      "EventSource",
      "addEventListener",
      "dispatchEvent",
      "setInterval",
      "clearInterval",
      src,
    );
    fn(
      windowMock,
      documentMock,
      windowMock.location,
      windowMock.localStorage,
      windowMock.matchMedia,
      () => ({ colorScheme: "light" }),
      windowMock.CustomEvent,
      windowMock.EventSource,
      windowMock.addEventListener,
      windowMock.dispatchEvent,
      windowMock.setInterval,
      windowMock.clearInterval,
    );
  };

  evalInHarness(readAsset("app.js"));
  evalInHarness(readAsset("live.js"));

  return { window: windowMock, document: documentMock };
}

describe("frontend asset syntax", () => {
  for (const file of ["app.js", "live.js", "term.js", "scene.js"]) {
    test(`${file} parses cleanly`, () => {
      const src = readAsset(file);
      expect(() => new Function(src)).not.toThrow();
    });
  }

  test("three.min.js parses cleanly", () => {
    const src = readAsset("three.min.js");
    const transpiler = new Bun.Transpiler({ loader: "js" });
    expect(() => transpiler.scan(src)).not.toThrow();
  });
});

describe("app.js helpers (window.Lookout)", () => {
  const { window } = loadUI();
  const L = window.Lookout;

  test("esc escapes HTML characters and handles nullish values", () => {
    expect(L.esc(`<script>"a"&'b'</script>`)).toBe(`&lt;script&gt;&quot;a&quot;&amp;'b'&lt;/script&gt;`);
    expect(L.esc(null)).toBe("");
    expect(L.esc(undefined)).toBe("");
  });

  test("mdInline formats safe markdown and blocks javascript: URLs", () => {
    const out = L.mdInline("Run `go test` with **bold** and *italic* [docs](https://example.com) and <img src=x>");
    expect(out).toContain("<code>go test</code>");
    expect(out).toContain("<b>bold</b>");
    expect(out).toContain("<i>italic</i>");
    expect(out).toContain('<a href="https://example.com" target="_blank" rel="noopener">docs</a>');
    expect(out).toContain("&lt;img src=x&gt;");

    const bad = L.mdInline("[xss](javascript:alert(1))");
    expect(bad).not.toContain("<a ");
  });

  test("mdBlock renders headings, lists, and paragraphs", () => {
    const out = L.mdBlock("# Title\n## Section\n- item 1\n* item 2\nplain <x>\n");
    expect(out).not.toContain("Title");
    expect(out).toContain("<h5>Section</h5>");
    expect(out).toContain("<ul><li>item 1</li><li>item 2</li></ul>");
    expect(out).toContain("<p>plain &lt;x&gt;</p>");
  });

  test("ago and fmtK format timestamps and counts", () => {
    expect(L.ago(0)).toBe("-");
    expect(L.ago(Date.now() - 10_000)).toMatch(/^\d+s$/);
    expect(L.ago(Date.now() - 5 * 60_000)).toBe("5m");
    expect(L.ago(Date.now() - 3 * 3600_000)).toBe("3h");
    expect(L.ago(Date.now() - 5 * 86400_000)).toBe("5d");
    expect(L.ago(Date.now() - 60 * 86400_000)).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    expect(L.fmtK(0)).toBe("0");
    expect(L.fmtK(42)).toBe("42");
    expect(L.fmtK(1200)).toBe("1k");
    expect(L.fmtK(2_500_000)).toBe("2.5M");
  });

  test("UI markup helpers and setProjects/getProjects", () => {
    const p = L.pills("data-f", [["", "All"], ["go", "Go"]], "go");
    expect(p).toContain('data-f=""');
    expect(p).toContain('aria-pressed="true"');

    expect(L.empty("Nothing", "Add one")).toContain("Nothing");
    expect(L.secH("Open", "<span>1</span>")).toContain("Open");
    expect(L.pageHead("Studio", "Sub")).toContain("Studio");

    let fired = false;
    window.addEventListener("lookout-projects", (e) => {
      if (Array.isArray(e.detail) && e.detail[0]?.name === "alpha") fired = true;
    });
    L.setProjects({ root: "/p", projects: [{ name: "alpha", bucket: "Active", stack: ["go"] }], loose: [] });
    expect(L.getProjects().length).toBe(1);
    expect(fired).toBe(true);
  });
});

describe("live.js session rendering (window.LookoutSessionHTML)", () => {
  const { window } = loadUI();
  const renderSess = window.LookoutSessionHTML;

  test("renders working session with aura, badges, tokens, files, and open details", () => {
    const html = renderSess({
      id: "s1",
      agent: "claude",
      project: "alpha",
      prompt: "fix <bug>",
      model: "claude-sonnet",
      last: Date.now() - 5000,
      tokens: { in: 100, cacheWrite: 100, cacheRead: 800, out: 50 },
      ctx: 12000,
      actions: [
        { t: Date.now() - 4000, a: "Bash: go test" },
        { t: Date.now() - 3000, a: "↳ Read: main.go" },
        { t: Date.now() - 2000, a: "💬 done" },
        { t: Date.now() - 1000, a: "Edit: app.go" },
      ],
      files: ["app.go", "<evil>.go"],
    }, true);

    expect(html).toContain('class="aura ');
    expect(html).toContain("working,");
    expect(html).toContain("fix &lt;bug&gt;");
    expect(html).toContain("claude-sonnet");
    expect(html).toContain("80%");
    expect(html).toContain("ctx 12k");
    expect(html).toContain("badge-primary");
    expect(html).toContain("badge-warning");
    expect(html).toContain("badge-secondary");
    expect(html).toContain("badge-success");
    expect(html).toContain(">sub<");
    expect(html).toContain("&lt;evil&gt;.go");
    expect(html).toContain(" open>");
  });

  test("renders idle and ended sessions without aura", () => {
    const idleHTML = renderSess({
      id: "s2",
      agent: "agy",
      project: "beta",
      last: Date.now() - 10 * 60_000,
      actions: [{ t: Date.now() - 10 * 60_000, a: "Read: x" }],
    }, false);
    expect(idleHTML).not.toContain('class="aura ');
    expect(idleHTML).toContain("idle,");

    const endedHTML = renderSess({
      id: "s3",
      agent: "claude",
      project: "gamma",
      last: Date.now() - 2 * 3600_000,
      actions: [],
    }, false);
    expect(endedHTML).not.toContain('class="aura ');
    expect(endedHTML).toContain("ended,");
  });
});
