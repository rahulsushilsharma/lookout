# Studio 3D view: research (T6)

Goal: a 3D view on the Studio page that shows projects, tasks, the brain (`.lookout/`), sessions and agents at work, at a glance.

## Constraints from the current code

- Single Go binary. `render.go` inlines `app.js` into the page; no bundler, no CDN. Localhost only.
- UI is vanilla JS plus Tailwind/daisyUI (`package.json` has only CSS tooling).
- Live data already arrives: `/events` SSE (`assets/live.js`) pushes `Session` (`agent`, `project`, `actions`, `files`, `tokens`, `ctx`, `last`). Projects come from boot JSON (`P`: `bucket`, `mtime`, `dirty`, `ahead`, `look`).
- Tasks and log come from `.lookout/` via `/api/brief` and the boot payload.
- So the 3D view needs no new backend data for v1. It is a new renderer over existing state.

## Options

| Option | Size | Fit |
| --- | --- | --- |
| CSS 3D transforms (`perspective`, `rotate3d`) on DOM cards | 0 KB | Good for tilt/depth on existing cards; poor for many moving objects. |
| three.js, vendored `three.module.min.js` | ~170 KB gzip | Best fit: full control, instancing, no extra abstraction. |
| `3d-force-graph` (three + d3-force) | ~250 KB+ gzip | Fast start for a graph, but the look is generic and hard to restyle. |
| Babylon.js / PlayCanvas | 1 MB+ | Overkill. |
| Canvas 2D isometric | 0 KB | Cheap "2.5D"; fallback option. |

## Recommendation

three.js, vendored as a separate embedded asset (served at `/assets/three.module.min.js`, not inlined), loaded with dynamic `import()` only when the 3D view opens. The rest of the page pays nothing.

Keep the current 2D Studio as the source of truth. The 3D scene is a toggle ("Scene" tab), decorative for screen readers (`aria-hidden`), with the list beside it. Respect `prefers-reduced-motion`: render a static frame, no orbit.

## Scene metaphor

| Data | 3D form | Driven by |
| --- | --- | --- |
| Project | Platform on a ring; ring order = `bucket` (Active inside, Archive outside) | `P.bucket`, `P.mtime` |
| Project health | Platform glow: dirty files amber, unpushed blue | `P.dirty`, `P.ahead` |
| Brain (`.lookout/`) | Crystal at platform center; pulses on each new log line | `P.look`, log |
| Tasks | Stacked blocks; color by status (Open / Doing / Review / Done); stale Doing flickers | tasks.md |
| Session / agent | Glowing orb per live session, orbits its project; flies to it on start | `Session.project`, `last` |
| Agent work | Short beam from orb to a block when it touches a file or task; orb size by `ctx` | `Session.actions`, `files`, `ctx` |
| Owner link | Thin line from orb to its Doing task | task owner = agent name |

Click a platform: camera eases in and the side panel shows the existing project canvas. Click an orb: show the live session card.

## Performance

- `InstancedMesh` for task blocks; one draw call per status.
- Render on demand: redraw only on SSE events and during tweens; stop the loop when `document.hidden`.
- Cap pixel ratio at 2. Target well under 100 objects per project; collapse Done tasks to a count.

## Plan

1. Spike: vendor three.js, embed it, add a "Scene" tab with platforms per project from boot data. Check binary size and first-load time.
2. Live: orbs from `/events` sessions, beams on actions.
3. Tasks and brain: blocks and crystal, log pulse.
4. Interaction: click to focus, reduced-motion, hidden-tab pause.

## Open questions for the human

- Toggle tab, or replace the Studio canvas?
- Is +170 KB gzip in the binary acceptable? If not, use the CSS 3D or isometric 2D option.
