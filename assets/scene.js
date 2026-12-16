// Scene view: projects as platforms on rings (Active inside, Archive outside), brain crystal on .lookout/ projects.
// three.js loads only when the view first opens. Renders on demand, never in a loop.
(() => {
  const L = window.Lookout;
  const root = document.getElementById("scene-root");
  const RING = { Active: 0, Recent: 1, Dormant: 2, Archive: 3 };
  let T, ctx, built = "", sessions = new Map(), raf = 0;
  const pos = new Map(); // project name -> { x, z, top }
  const crystals = new Map(); // project name -> crystal Mesh
  const logSig = new Map(); // project name -> last seen log, to pulse the crystal on a new line
  const pulses = new Map(); // project name -> pulse start (ms)
  const orbs = new Map(); // session id -> orb Mesh (beam is its child-free sibling in ctx.agents)
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const sessState = (s) => { const a = Date.now() - s.last; return a < 60000 ? "working" : a < 1800000 ? "idle" : "ended"; };
  let focused = null, fly = null; // fly: camera tween { p0, p1, t0, t1, start }
  const visible = () => T && !document.getElementById("v-scene").hidden && !document.hidden;

  // daisyUI colors are oklch(); let the browser convert them to sRGB.
  const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  function cssColor(v) {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(v).trim() || "#888";
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    return new T.Color(r / 255, g / 255, b / 255);
  }

  function label(text, color) {
    const c = document.createElement("canvas");
    const g = c.getContext("2d");
    g.font = "600 40px system-ui, sans-serif";
    c.width = Math.ceil(g.measureText(text).width) + 16;
    c.height = 56;
    g.font = "600 40px system-ui, sans-serif";
    g.fillStyle = "#" + color.getHexString();
    g.textBaseline = "middle";
    g.fillText(text, 8, 28);
    const s = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(c), depthWrite: false }));
    s.scale.set(c.width / 56, 1, 1).multiplyScalar(0.9);
    return s;
  }

  function init() {
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.domElement.setAttribute("aria-hidden", "true");
    renderer.domElement.className = "block h-full w-full cursor-grab";
    root.querySelector("[data-stage]").replaceChildren(renderer.domElement);
    const camera = new T.PerspectiveCamera(45, 1, 0.1, 500);
    camera.position.set(0, 26, 34);
    const controls = new T.OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2.1;
    controls.minDistance = 8;
    controls.maxDistance = 120;
    const scene = new T.Scene();
    scene.add(new T.HemisphereLight(0xffffff, 0x444444, 1.6));
    const sun = new T.DirectionalLight(0xffffff, 1.4);
    sun.position.set(10, 30, 15);
    scene.add(sun);
    const world = new T.Group();
    scene.add(world);
    const agents = new T.Group();
    scene.add(agents);
    const render = () => renderer.render(scene, camera);
    controls.addEventListener("change", render);
    new ResizeObserver(() => {
      const el = renderer.domElement.parentElement;
      renderer.setSize(el.clientWidth, el.clientHeight, false);
      camera.aspect = el.clientWidth / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
      render();
    }).observe(renderer.domElement.parentElement);

    // Click (not drag) on a platform opens that project in Studio.
    const ray = new T.Raycaster(), ptr = new T.Vector2();
    let down = null;
    renderer.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
    renderer.domElement.addEventListener("pointerup", (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      const r = renderer.domElement.getBoundingClientRect();
      ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ptr, camera);
      const hit = ray.intersectObjects([...agents.children, ...world.children], true).find((h) => h.object.userData.project || h.object.userData.session);
      if (hit?.object.userData.session) location.hash = "agents";
      else if (hit && hit.object.userData.project === focused) { location.hash = "studio"; L.openProject(focused); }
      else focus(hit?.object.userData.project || null);
    });
    return { renderer, camera, controls, scene, world, agents, render };
  }

  function build() {
    const ps = L.getProjects();
    ps.forEach((p) => {
      if (!p.look) return;
      const ls = JSON.stringify(p.look.log);
      if (logSig.has(p.name) && logSig.get(p.name) !== ls) pulses.set(p.name, performance.now());
      logSig.set(p.name, ls);
    });
    const theme = L.currentTheme();
    const sig = theme + "|" + ps.map((p) => [p.name, p.bucket, p.dirty, p.ahead, !!p.look, p.look ? [(p.look.open || []).length, (p.look.doing || []).length, p.look.done7, (p.look.stale || []).join("+")] : ""].join(":")).join(",");
    if (sig === built) return syncOrbs();
    built = sig;
    pos.clear();
    crystals.clear();
    ctx.world.children.slice().forEach((o) => { o.traverse((m) => { m.geometry?.dispose(); m.material?.map?.dispose(); m.material?.dispose(); }); ctx.world.remove(o); });

    const col = {
      base: cssColor("--color-base-300"), text: cssColor("--color-base-content"),
      primary: cssColor("--color-primary"), warning: cssColor("--color-warning"),
      info: cssColor("--color-info"), accent: cssColor("--color-accent"),
      success: cssColor("--color-success"), error: cssColor("--color-error"),
    };
    const box = new T.BoxGeometry(0.45, 0.3, 0.45);
    const mat = (c) => new T.MeshStandardMaterial({ color: c, roughness: 0.5 });
    const blockMat = { open: mat(col.text), doing: mat(col.info), stale: mat(col.error), done: mat(col.success) };
    let maxR = 6;
    const rings = [[], [], [], []];
    ps.forEach((p) => rings[RING[p.bucket] ?? 3].push(p));
    rings.forEach((list, i) => {
      if (!list.length) return;
      const radius = 6 + i * 7 + Math.max(0, list.length - 8 - i * 4) * 0.4;
      maxR = Math.max(maxR, radius);
      const guide = new T.Mesh(new T.RingGeometry(radius - 0.03, radius + 0.03, 96), new T.MeshBasicMaterial({ color: col.text, transparent: true, opacity: 0.12, side: T.DoubleSide }));
      guide.rotation.x = -Math.PI / 2;
      ctx.world.add(guide);
      list.forEach((p, j) => {
        const a = (j / list.length) * Math.PI * 2 + i * 0.4;
        const g = new T.Group();
        g.position.set(Math.cos(a) * radius, 0, Math.sin(a) * radius);
        const glow = p.dirty ? col.warning : p.ahead ? col.info : null;
        const h = i === 0 ? 0.9 : 0.5;
        const plat = new T.Mesh(new T.CylinderGeometry(1.4, 1.6, h, 6), new T.MeshStandardMaterial({
          color: i === 0 ? col.primary : col.base, emissive: glow || 0x000000, emissiveIntensity: glow ? 0.35 : 0, roughness: 0.6,
        }));
        plat.position.y = h / 2;
        plat.userData.project = p.name;
        g.add(plat);
        if (p.look) {
          const crystal = new T.Mesh(new T.OctahedronGeometry(0.5), new T.MeshStandardMaterial({ color: col.accent, emissive: col.accent, emissiveIntensity: 0.4 }));
          crystal.position.y = h + 0.7;
          crystal.userData.project = p.name;
          g.add(crystal);
          crystals.set(p.name, crystal);
          // Task stacks: Open, Doing (stale in red), Done in the last 7 days. Capped so busy projects stay readable.
          const stale = new Set(p.look.stale || []); // Go sends nil slices as null
          const cols = [
            (p.look.open || []).map(() => blockMat.open),
            (p.look.doing || []).map((t) => stale.has(t.id) ? blockMat.stale : blockMat.doing),
            Array(p.look.done7).fill(blockMat.done),
          ];
          cols.forEach((list, ci) => {
            const a = (ci - 1) * 0.75 + Math.PI / 2;
            list.slice(0, 6).forEach((m, k) => {
              const b = new T.Mesh(box, m);
              b.position.set(Math.cos(a) * 0.95, h + 0.15 + k * 0.33, Math.sin(a) * 0.95);
              b.userData.project = p.name;
              g.add(b);
            });
          });
        }
        pos.set(p.name, { x: g.position.x, z: g.position.z, top: h });
        const tag = label(p.name, col.text);
        tag.position.y = h + (p.look ? 1.9 : 1.1);
        g.add(tag);
        ctx.world.add(g);
      });
    });
    if (!ctx.fitted) {
      ctx.fitted = true;
      ctx.camera.position.setLength(maxR * 2.2 + 6);
      ctx.controls.update();
      ctx.home = ctx.camera.position.clone();
    }
    if (focused && !pos.has(focused)) focus(null);
    root.querySelector("[data-count]").textContent = `${ps.length} projects · ${ps.filter((p) => p.look).length} with .lookout/`;
    orbs.forEach((o) => drop(o));
    syncOrbs();
  }

  // First click on a project flies the camera to it; a second click opens it in Studio. Empty space or Esc flies home.
  function focus(name) {
    focused = name;
    const p = pos.get(name);
    const t1 = p ? new T.Vector3(p.x, p.top, p.z) : new T.Vector3();
    const dir = ctx.camera.position.clone().sub(ctx.controls.target).normalize();
    const p1 = p ? t1.clone().addScaledVector(dir, 11) : ctx.home.clone();
    fly = { p0: ctx.camera.position.clone(), t0: ctx.controls.target.clone(), p1, t1, start: performance.now() };
    root.querySelector("[data-focus]").textContent = name ? `Focused: ${name}. Click it again to open in Studio, Esc to zoom out.` : "";
    if (!raf) tick(performance.now());
  }

  function drop(o) {
    orbs.delete(o.userData.session);
    [o, o.userData.beam].forEach((m) => { m.geometry.dispose(); m.material.dispose(); ctx.agents.remove(m); });
  }

  // One orb per working or idle session, circling its project. Size grows with context; a beam flashes on each new action.
  function syncOrbs() {
    const agentCol = { claude: cssColor("--color-secondary"), agy: cssColor("--color-success") };
    const other = cssColor("--color-accent");
    const live = new Set();
    sessions.forEach((s) => {
      const p = pos.get(s.project), st = sessState(s);
      if (!p || st === "ended") return;
      live.add(s.id);
      let o = orbs.get(s.id);
      if (!o) {
        const c = agentCol[s.agent] || other;
        o = new T.Mesh(new T.SphereGeometry(0.45, 20, 14), new T.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.8, transparent: true }));
        const beam = new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3()]), new T.LineBasicMaterial({ color: c, transparent: true, opacity: 0 }));
        o.userData = { session: s.id, beam, phase: Math.random() * Math.PI * 2, last: s.last, flash: 0 };
        ctx.agents.add(o, beam);
        orbs.set(s.id, o);
      }
      const u = o.userData;
      if (s.last > u.last) { u.last = s.last; u.flash = performance.now(); }
      Object.assign(u, { p, working: st === "working", speed: 0.4 + (o.userData.phase % 0.3) });
      o.scale.setScalar(1 + Math.min(1, (s.ctx || 0) / 200000));
      o.material.opacity = st === "working" ? 1 : 0.45;
      o.material.emissiveIntensity = st === "working" ? 0.8 : 0.15;
    });
    orbs.forEach((o, id) => { if (!live.has(id)) drop(o); });
    if (!raf) tick(performance.now());
  }

  function place(o, now) {
    const u = o.userData;
    const a = u.phase + (reduced.matches ? 0 : now / 1000 * u.speed * (u.working ? 1 : 0.15));
    o.position.set(u.p.x + Math.cos(a) * 2.4, u.p.top + 1.2 + Math.sin(a * 2) * 0.15, u.p.z + Math.sin(a) * 2.4);
    const f = Math.max(0, 1 - (now - u.flash) / 1500);
    u.beam.material.opacity = f;
    u.beam.geometry.attributes.position.setXYZ(0, o.position.x, o.position.y, o.position.z);
    u.beam.geometry.attributes.position.setXYZ(1, u.p.x, u.p.top, u.p.z);
    u.beam.geometry.attributes.position.needsUpdate = true;
    return f > 0;
  }

  // Animate only while visible and something moves; otherwise draw one frame and stop.
  function tick(now) {
    raf = 0;
    if (!visible()) return;
    let busy = false;
    if (fly) {
      const k = reduced.matches ? 1 : Math.min(1, (now - fly.start) / 700), e = 1 - (1 - k) ** 3;
      ctx.camera.position.lerpVectors(fly.p0, fly.p1, e);
      ctx.controls.target.lerpVectors(fly.t0, fly.t1, e);
      ctx.controls.update();
      if (k === 1) fly = null; else busy = true;
    }
    orbs.forEach((o) => { busy = place(o, now) || busy; if (o.userData.working && !reduced.matches) busy = true; });
    pulses.forEach((t0, name) => {
      const c = crystals.get(name), f = Math.max(0, 1 - (now - t0) / 2500);
      if (!f) pulses.delete(name);
      if (!c) return;
      c.scale.setScalar(reduced.matches ? 1 : 1 + 0.6 * f * Math.abs(Math.sin(f * Math.PI * 3)));
      c.material.emissiveIntensity = 0.4 + 1.6 * f;
      busy = busy || f > 0;
    });
    ctx.render();
    if (busy) raf = requestAnimationFrame(tick);
  }

  async function show() {
    if (!T) {
      try { T = await import("/three.min.js"); } catch { root.querySelector("[data-stage]").textContent = "Could not load the 3D library."; return; }
      ctx = init();
    }
    build();
  }

  addEventListener("view", (e) => { if (e.detail === "scene") show(); });
  addEventListener("lookout-projects", () => { if (ctx && visible()) build(); });
  addEventListener("lookout-sessions", (e) => { sessions = e.detail; if (ctx) syncOrbs(); });
  document.addEventListener("visibilitychange", () => { if (ctx && !raf) tick(performance.now()); });
  setInterval(() => { if (ctx && visible()) syncOrbs(); }, 30000); // working -> idle -> ended with no new events
  addEventListener("keydown", (e) => { if (e.key === "Escape" && focused && visible()) focus(null); });
  addEventListener("lookout-theme", () => { if (T && !document.getElementById("v-scene").hidden) { built = ""; build(); } });
  if (location.hash === "#scene") show();
})();
