// Scene: projects as platforms on rings (Active inside, Archive outside), a crystal on .lookout/ projects, orbs for
// live agent sessions. three.js loads on first mount. Renders on demand, never in a loop. Ported from scene.js.
import type { Project, Session } from "./types";
import { sessState } from "./util";

const RING: Record<string, number> = { Active: 0, Recent: 1, Dormant: 2, Archive: 3 };
let T: any;

export interface SceneHandle {
  update(ps: Project[], sess: Map<string, Session>, theme: string): void;
  dispose(): void;
}
export interface SceneHooks {
  onFocus(name: string | null): void;
  openProject(name: string): void;
  openAgents(): void;
}

export async function mountScene(stage: HTMLElement, hooks: SceneHooks): Promise<SceneHandle | null> {
  if (!T) {
    // A non-literal specifier keeps the bundler from inlining three.js: it stays a separate file loaded on demand.
    const url = "/three.min.js";
    try { T = await import(url); } catch { stage.textContent = "Could not load the 3D library."; return null; }
  }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const pos = new Map<string, { x: number; z: number; top: number }>();
  const crystals = new Map<string, any>();
  const logSig = new Map<string, string>();
  const pulses = new Map<string, number>();
  const orbs = new Map<string, any>();
  let built = "", raf = 0, focused: string | null = null, fly: any = null, disposed = false;
  let projects: Project[] = [], sessions = new Map<string, Session>();
  const visible = () => !disposed && !document.hidden && stage.isConnected;

  const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const cssColor = (v: string) => {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(v).trim() || "#888";
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    return new T.Color(r! / 255, g! / 255, b! / 255);
  };

  function label(text: string, color: any) {
    const c = document.createElement("canvas");
    const g = c.getContext("2d")!;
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

  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.domElement.setAttribute("aria-hidden", "true");
  renderer.domElement.className = "block h-full w-full cursor-grab";
  stage.replaceChildren(renderer.domElement);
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
  const ro = new ResizeObserver(() => {
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    camera.aspect = stage.clientWidth / Math.max(1, stage.clientHeight);
    camera.updateProjectionMatrix();
    render();
  });
  ro.observe(stage);
  let fitted = false, home = camera.position.clone();

  // Click (not drag) on a platform focuses it; a second click opens it. Orbs open Agents.
  const ray = new T.Raycaster(), ptr = new T.Vector2();
  let down: [number, number] | null = null;
  renderer.domElement.addEventListener("pointerdown", (e: PointerEvent) => { down = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener("pointerup", (e: PointerEvent) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    const r = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects([...agents.children, ...world.children], true).find((h: any) => h.object.userData.project || h.object.userData.session);
    if (hit?.object.userData.session) hooks.openAgents();
    else if (hit && hit.object.userData.project === focused) hooks.openProject(focused!);
    else focus(hit?.object.userData.project || null);
  });
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && focused && visible()) focus(null); };
  addEventListener("keydown", onKey);
  const onVis = () => { if (!raf) tick(performance.now()); };
  document.addEventListener("visibilitychange", onVis);
  const timer = setInterval(() => { if (visible()) syncOrbs(); }, 30000);

  function build(theme: string) {
    const ps = projects;
    ps.forEach((p) => {
      if (!p.look) return;
      const ls = JSON.stringify(p.look.log);
      if (logSig.has(p.name) && logSig.get(p.name) !== ls) pulses.set(p.name, performance.now());
      logSig.set(p.name, ls);
    });
    const sig = theme + "|" + ps.map((p) => [p.name, p.bucket, p.dirty, p.ahead, !!p.look, p.look ? [(p.look.open || []).length, (p.look.doing || []).length, p.look.done7, (p.look.stale || []).join("+")] : ""].join(":")).join(",");
    if (sig === built) return syncOrbs();
    built = sig;
    pos.clear();
    crystals.clear();
    world.children.slice().forEach((o: any) => { o.traverse((m: any) => { m.geometry?.dispose(); m.material?.map?.dispose(); m.material?.dispose(); }); world.remove(o); });

    const col = {
      base: cssColor("--color-line"), text: cssColor("--color-ink"), primary: cssColor("--color-accent"),
      warning: cssColor("--color-warn"), info: cssColor("--color-accent"), crystal: cssColor("--color-crystal"),
      success: cssColor("--color-ok"), error: cssColor("--color-bad"),
    };
    const box = new T.BoxGeometry(0.45, 0.3, 0.45);
    const mat = (c: any) => new T.MeshStandardMaterial({ color: c, roughness: 0.5 });
    const blockMat = { open: mat(col.text), doing: mat(col.info), stale: mat(col.error), done: mat(col.success) };
    let maxR = 6;
    const rings: Project[][] = [[], [], [], []];
    ps.forEach((p) => rings[RING[p.bucket] ?? 3]!.push(p));
    rings.forEach((list, i) => {
      if (!list.length) return;
      const radius = 6 + i * 7 + Math.max(0, list.length - 8 - i * 4) * 0.4;
      maxR = Math.max(maxR, radius);
      const guide = new T.Mesh(new T.RingGeometry(radius - 0.03, radius + 0.03, 96), new T.MeshBasicMaterial({ color: col.text, transparent: true, opacity: 0.12, side: T.DoubleSide }));
      guide.rotation.x = -Math.PI / 2;
      world.add(guide);
      list.forEach((p, j) => {
        const a = (j / list.length) * Math.PI * 2 + i * 0.4;
        const g = new T.Group();
        g.position.set(Math.cos(a) * radius, 0, Math.sin(a) * radius);
        const glow = p.dirty ? col.warning : p.ahead && p.ahead !== "0" ? col.info : null;
        const h = i === 0 ? 0.9 : 0.5;
        const plat = new T.Mesh(new T.CylinderGeometry(1.4, 1.6, h, 6), new T.MeshStandardMaterial({
          color: i === 0 ? col.primary : col.base, emissive: glow || 0x000000, emissiveIntensity: glow ? 0.35 : 0, roughness: 0.6,
        }));
        plat.position.y = h / 2;
        plat.userData.project = p.name;
        g.add(plat);
        if (p.look) {
          const crystal = new T.Mesh(new T.OctahedronGeometry(0.5), new T.MeshStandardMaterial({ color: col.crystal, emissive: col.crystal, emissiveIntensity: 0.4 }));
          crystal.position.y = h + 0.7;
          crystal.userData.project = p.name;
          g.add(crystal);
          crystals.set(p.name, crystal);
          // Task stacks: Open, Doing (stale in red), Done in the last 7 days. Capped so busy projects stay readable.
          const stale = new Set(p.look.stale || []);
          const cols = [
            (p.look.open || []).map(() => blockMat.open),
            (p.look.doing || []).map((t) => (stale.has(t.id) ? blockMat.stale : blockMat.doing)),
            Array(p.look.done7).fill(blockMat.done),
          ];
          cols.forEach((list2, ci) => {
            const a2 = (ci - 1) * 0.75 + Math.PI / 2;
            list2.slice(0, 6).forEach((m, k) => {
              const b = new T.Mesh(box, m);
              b.position.set(Math.cos(a2) * 0.95, h + 0.15 + k * 0.33, Math.sin(a2) * 0.95);
              b.userData.project = p.name;
              g.add(b);
            });
          });
        }
        pos.set(p.name, { x: g.position.x, z: g.position.z, top: h });
        const tag = label(p.name, col.text);
        tag.position.y = h + (p.look ? 1.9 : 1.1);
        g.add(tag);
        world.add(g);
      });
    });
    if (!fitted) {
      fitted = true;
      camera.position.setLength(maxR * 2.2 + 6);
      controls.update();
      home = camera.position.clone();
    }
    if (focused && !pos.has(focused)) focus(null);
    orbs.forEach((o) => drop(o));
    syncOrbs();
  }

  function focus(name: string | null) {
    focused = name;
    const p = name ? pos.get(name) : undefined;
    const t1 = p ? new T.Vector3(p.x, p.top, p.z) : new T.Vector3();
    const dir = camera.position.clone().sub(controls.target).normalize();
    const p1 = p ? t1.clone().addScaledVector(dir, 11) : home.clone();
    fly = { p0: camera.position.clone(), t0: controls.target.clone(), p1, t1, start: performance.now() };
    hooks.onFocus(name);
    if (!raf) tick(performance.now());
  }

  function drop(o: any) {
    orbs.delete(o.userData.session);
    [o, o.userData.beam].forEach((m: any) => { m.geometry.dispose(); m.material.dispose(); agents.remove(m); });
  }

  // One orb per working or idle session, circling its project. Size grows with context; a beam flashes on each action.
  function syncOrbs() {
    const agentCol: Record<string, any> = { claude: cssColor("--color-claude"), agy: cssColor("--color-accent") };
    const other = cssColor("--color-crystal");
    const live = new Set<string>();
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
        agents.add(o, beam);
        orbs.set(s.id, o);
      }
      const u = o.userData;
      if (s.last > u.last) { u.last = s.last; u.flash = performance.now(); }
      Object.assign(u, { p, working: st === "working", speed: 0.4 + (u.phase % 0.3) });
      o.scale.setScalar(1 + Math.min(1, (s.ctx || 0) / 200000));
      o.material.opacity = st === "working" ? 1 : 0.45;
      o.material.emissiveIntensity = st === "working" ? 0.8 : 0.15;
    });
    orbs.forEach((o, id) => { if (!live.has(id)) drop(o); });
    if (!raf) tick(performance.now());
  }

  function place(o: any, t: number) {
    const u = o.userData;
    const a = u.phase + (reduced.matches ? 0 : (t / 1000) * u.speed * (u.working ? 1 : 0.15));
    o.position.set(u.p.x + Math.cos(a) * 2.4, u.p.top + 1.2 + Math.sin(a * 2) * 0.15, u.p.z + Math.sin(a) * 2.4);
    const f = Math.max(0, 1 - (t - u.flash) / 1500);
    u.beam.material.opacity = f;
    u.beam.geometry.attributes.position.setXYZ(0, o.position.x, o.position.y, o.position.z);
    u.beam.geometry.attributes.position.setXYZ(1, u.p.x, u.p.top, u.p.z);
    u.beam.geometry.attributes.position.needsUpdate = true;
    return f > 0;
  }

  // Animate only while visible and something moves; otherwise draw one frame and stop.
  function tick(t: number) {
    raf = 0;
    if (!visible()) return;
    let busy = false;
    if (fly) {
      const k = reduced.matches ? 1 : Math.min(1, (t - fly.start) / 700), e = 1 - (1 - k) ** 3;
      camera.position.lerpVectors(fly.p0, fly.p1, e);
      controls.target.lerpVectors(fly.t0, fly.t1, e);
      controls.update();
      if (k === 1) fly = null; else busy = true;
    }
    orbs.forEach((o) => { busy = place(o, t) || busy; if (o.userData.working && !reduced.matches) busy = true; });
    pulses.forEach((t0, name) => {
      const c = crystals.get(name), f = Math.max(0, 1 - (t - t0) / 2500);
      if (!f) pulses.delete(name);
      if (!c) return;
      c.scale.setScalar(reduced.matches ? 1 : 1 + 0.6 * f * Math.abs(Math.sin(f * Math.PI * 3)));
      c.material.emissiveIntensity = 0.4 + 1.6 * f;
      busy = busy || f > 0;
    });
    render();
    if (busy) raf = requestAnimationFrame(tick);
  }

  return {
    update(ps, sess, theme) {
      projects = ps;
      sessions = sess;
      build(theme);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      clearInterval(timer);
      ro.disconnect();
      removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVis);
      controls.dispose?.();
      renderer.dispose();
    },
  };
}
