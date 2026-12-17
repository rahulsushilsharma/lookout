package ui

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/project"
)

//go:generate bun run --cwd ../.. css

//go:embed assets/ui.css
var uiCSS string

//go:embed assets/app.js
var appJS string

var (
	//go:embed assets/live.js
	LiveJS []byte
	//go:embed assets/term.js
	TermJS []byte
	//go:embed assets/scene.js
	SceneJS []byte
	//go:embed assets/three.min.js
	ThreeJS []byte // bun run three
)

var escaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")

func esc(s string) string { return escaper.Replace(s) }

func dayStr(ms int64) string {
	if ms == 0 {
		return "-"
	}
	return time.UnixMilli(ms).UTC().Format("2006-01-02")
}

func flags(p project.Project) []string {
	f := []string{}
	if !p.Git {
		f = append(f, "no git")
	}
	if p.Dirty > 0 {
		f = append(f, fmt.Sprintf("%d uncommitted", p.Dirty))
	}
	if p.Ahead != "" && p.Ahead != "0" {
		f = append(f, p.Ahead+" unpushed")
	}
	if p.Git && p.Remote == "" {
		f = append(f, "no remote")
	}
	return f
}

func inBucket(ps []project.Project, b string) []project.Project {
	out := []project.Project{}
	for _, p := range ps {
		if p.Bucket == b {
			out = append(out, p)
		}
	}
	return out
}

func RenderMarkdown(ps []project.Project, loose []string, now time.Time) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# Projects status\n\nGenerated %s. Regenerate: `lookout status`\n", now.Format("2006-01-02 15:04"))
	for _, bk := range project.Order {
		list := inBucket(ps, bk)
		if len(list) == 0 {
			continue
		}
		fmt.Fprintf(&b, "\n## %s (%d)\n\n", bk, len(list))
		for _, p := range list {
			st := strings.Join(p.Stack, ", ")
			if st == "" {
				st = "?"
			}
			fmt.Fprintf(&b, "- **%s** [%s] edited %s", p.Name, st, dayStr(p.Mtime))
			if p.LastDate != "" {
				fmt.Fprintf(&b, ", last commit %s: %s", p.LastDate, p.Last)
			}
			if f := flags(p); len(f) > 0 {
				b.WriteString(": ⚠ " + strings.Join(f, ", "))
			}
			b.WriteString("\n")
			if p.Desc != "" {
				b.WriteString("  " + p.Desc + "\n")
			}
			if l := p.Look; l != nil {
				if l.Direction != "" {
					b.WriteString("  Direction: " + l.Direction + "\n")
				}
				fmt.Fprintf(&b, "  Tasks: %d open, %d doing, %d done in 7 days", len(l.Open), len(l.Doing), l.Done7)
				if len(l.Stale) > 0 {
					fmt.Fprintf(&b, ", %d stale", len(l.Stale))
				}
				b.WriteString("\n")
				for _, t := range l.Doing {
					b.WriteString("  - Doing: " + t.Body() + "\n")
				}
			}
		}
	}
	if len(loose) > 0 {
		b.WriteString("\n## Loose files at root\n\n- " + strings.Join(loose, "\n- ") + "\n")
	}
	return b.String()
}

func nonNilP(ps []project.Project) []project.Project {
	if ps == nil {
		return []project.Project{}
	}
	return ps
}

func nonNilStr(ss []string) []string {
	if ss == nil {
		return []string{}
	}
	return ss
}

// PageOptions configures the live-mode additions embedded into renderHTML.
type PageOptions struct {
	Live       bool
	TermdURL   string
	TermdToken string
}

// agentsView is the live agents screen; termsView is included only when termd is configured.
const agentsView = `<section class="view mx-auto w-full max-w-6xl p-4 lg:p-8" id="v-agents" aria-label="Agents" hidden><div id="sessions"><div class="skeleton mb-2.5 h-[82px] rounded-2xl"></div><div class="skeleton mb-2.5 h-[82px] rounded-2xl"></div><div class="skeleton mb-2.5 h-[82px] rounded-2xl"></div></div></section>`

// sceneView is the 3D overview; assets/scene.js fills it on first open.
const sceneView = `<section class="view mx-auto flex h-[calc(100dvh-3.5rem)] w-full max-w-6xl flex-col gap-2 p-4 lg:p-8" id="v-scene" aria-label="Scene" hidden><div id="scene-root" class="flex min-h-0 flex-1 flex-col gap-2"><p class="text-base-content/75"><span data-count></span> · Drag to orbit, scroll to zoom, click a project to focus it. Amber: uncommitted changes. Blue: unpushed commits. Crystal: has .lookout/. Blocks: open tasks (neutral), doing (blue, red if stale), done this week (green); the crystal pulses on a new log line. Orbs: live agent sessions, bright while working, bigger with more context; click one for Agents.</p><p class="min-h-5 font-semibold" data-focus aria-live="polite"></p><div data-stage class="min-h-0 flex-1 overflow-hidden rounded-box border border-base-content/10 bg-base-200"><div class="skeleton h-full w-full"></div></div></div></section>`

func termsView() string {
	return `<section class="view mx-auto w-full max-w-6xl p-4 lg:p-8" id="v-terms" aria-label="Terminals" hidden>
<div class="card card-border mb-4 flex-row flex-wrap items-center justify-between gap-2.5 bg-base-100 px-4 py-3" id="term-launch" hidden>
<label class="flex items-center gap-2 text-[12.5px] font-semibold text-base-content/70"><span>Project</span><select class="select select-sm w-auto" id="term-proj" aria-label="Project for new terminal"></select></label>
<div class="flex flex-wrap gap-1.5">
<button type="button" class="btn btn-sm" data-tc="shell">` + icon("terminal") + `<span>Terminal</span></button>
<button type="button" class="btn btn-sm" data-tc="claude">` + icon("sparkles") + `<span>Claude</span></button>
<button type="button" class="btn btn-sm" data-tc="agy">` + icon("robot") + `<span>Agy</span></button>
</div></div>
<div class="flex flex-col items-center gap-1.5 px-5 py-14 text-center text-base-content/70 [&>i]:text-3xl [&_h3]:text-lg [&_h3]:font-bold [&_h3]:text-base-content [&_p]:max-w-[44ch]" id="tdown" hidden>` + icon("plugs") + `<h3>Terminal tabs are off</h3><p>They need the optional <code>termd</code> daemon running on <code>-termd</code>.</p></div>
<div class="flex flex-col items-center gap-1.5 px-5 py-14 text-center text-base-content/70 [&>i]:text-3xl [&_h3]:text-lg [&_h3]:font-bold [&_h3]:text-base-content [&_p]:max-w-[44ch]" id="tnone">` + icon("terminal") + `<h3>No terminals open</h3><p>Pick a project above or open any project inspector to start a terminal, claude, or agy tab.</p></div>
<div id="tp" class="card card-border grid h-[calc(100dvh-220px)] min-h-[340px] grid-rows-[auto_1fr] overflow-hidden bg-base-100" hidden role="region" aria-label="Terminals"><div class="flex min-w-0 items-end justify-between gap-2 border-b border-base-content/10 bg-base-200 px-2 pt-1.5"><div id="tabs" class="flex min-w-0 flex-1 flex-nowrap items-end overflow-x-auto" role="tablist"></div><div class="flex shrink-0 items-center gap-1 self-center pb-1.5" id="tp-controls"></div></div><div id="tx" class="min-h-0 py-2 pl-3 [&>div]:h-full"></div></div></section>`
}

const xterm = `<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css" integrity="sha384-8Xk9wy/gzEDUKrXtrmCFa2bBuK3BpjpDuL/p0SeKQX19Khl/M+lHOgD/CyYf7efP" crossorigin="anonymous">
<script src="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js" integrity="sha384-M169f14mRZOXm3hD/v2Ti0ThIT/RnAQagXA9nlE15yHAtrW19gdePJh/HaTzUOe/" crossorigin="anonymous"></script>
<script src="https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js" integrity="sha384-iF+jqbuti4XlB64clWgFWYEscb+UnSRv3VgVikGYZu+otNFnSHr7y7NcKfBnGizn" crossorigin="anonymous"></script>`

// RenderHTML builds the full page. PageOptions is zero-valued for the static file.
func RenderHTML(root string, ps []project.Project, loose []string, now time.Time, opts PageOptions) string {
	live := opts.Live
	showTerms := live && opts.TermdToken != ""
	mode, conn := "static", `<span class="inline-flex items-center gap-1.5 whitespace-nowrap"><span class="status"></span>snapshot `+now.Format("15:04")+`</span>`
	if live {
		mode, conn = "live", `<span class="inline-flex items-center gap-1.5 whitespace-nowrap"><span id="conn" class="status status-warning"></span><span id="conn-txt">connecting</span></span>`
	}
	navItem := func(v, ic, label, key, badge string) string {
		return `<li><a href="#` + v + `" data-v="` + v + `" title="` + label + ` (` + key + `)">` + icon(ic) + `<span class="flex-1">` + label + `</span>` + badge + `</a></li>`
	}
	group := func(label string) string { return `<li class="menu-title mt-2">` + label + `</li>` }
	nav := group("Overview") + navItem("studio", "squares-four", "Studio", "1", "") +
		navItem("projects", "grid", "Projects", "2", `<span class="badge badge-sm" id="np"></span>`) +
		navItem("tasks", "checklist", "Tasks", "3", `<span class="status status-warning" id="ntk-stale" hidden title="Stale tasks"></span><span class="badge badge-sm" id="ntk" hidden></span>`)
	rescanBtn, views, script := "", "", ""
	if live {
		nav += group("Live") + navItem("agents", "terminal", "Agents", "4", `<span class="badge badge-sm badge-primary" id="nb" hidden></span>`) +
			navItem("scene", "sparkles", "Scene", "6", "")
		rescanBtn = `<button type="button" class="btn btn-ghost btn-sm btn-square [&.spin_.ic]:animate-spin" id="rescan-btn" title="Rescan all projects" aria-label="Rescan all projects">` + icon("refresh") + `</button>`
		views = agentsView + "\n" + sceneView
		script = `<script src="/live.js"></script><script src="/scene.js"></script>`
	}
	if showTerms {
		nav += navItem("terms", "terminal-window", "Terminals", "5", `<span class="badge badge-sm" id="nt" hidden></span>`)
		views += "\n" + termsView()
		tok, _ := json.Marshal(map[string]string{"url": opts.TermdURL, "tok": opts.TermdToken}) // json escapes < > &
		script += xterm + `<script>const TD=` + string(tok) + `</script><script src="/term.js"></script>`
	}
	themes := `<label class="flex cursor-pointer items-center gap-2 rounded-field px-3 py-1.5 hover:bg-base-200"><input type="radio" name="theme" class="radio radio-xs" value="" aria-label="Auto">Auto</label>`
	for _, t := range []string{"light", "dark"} {
		themes += `<label class="flex cursor-pointer items-center gap-2 rounded-field px-3 py-1.5 hover:bg-base-200"><input type="radio" name="theme" class="theme-controller radio radio-xs" value="` + t + `" aria-label="` + t + `">` + t + `</label>`
	}
	bootJSON, _ := json.Marshal(project.Payload{
		Root:      root,
		Projects:  nonNilP(ps),
		Loose:     nonNilStr(loose),
		ScannedAt: now.UnixMilli(),
	})
	const themeInit = `<script>try{var t=localStorage.getItem("lookout-theme");if(t)document.documentElement.dataset.theme=t}catch(e){}</script>`
	return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark">
<title>lookout</title><link rel="icon" href="data:,"><meta name="description" content="Every project and every coding agent, on one page.">` + manifestLink(live) + themeInit + `
<style>
` + uiCSS + `</style></head><body class="text-sm antialiased ` + mode + `">
<a class="btn btn-primary btn-sm fixed left-3 -top-16 z-[60] focus:top-3" href="#main">Skip to content</a>
<div class="drawer lg:drawer-open" id="drawer">
<input id="nav-drawer" type="checkbox" class="drawer-toggle">
<div class="drawer-content flex min-h-dvh min-w-0 flex-col">
<nav class="navbar sticky top-0 z-20 min-h-14 gap-2 border-b border-base-content/10 bg-base-100 px-3 lg:px-6" aria-label="Top">
<button type="button" class="btn btn-ghost btn-sm btn-square" id="nav-toggle" title="Toggle sidebar (⌘B)" aria-label="Toggle sidebar">` + icon("panel-left") + `</button>
<div class="breadcrumbs min-w-0 flex-1 text-sm" id="crumbs"></div>
<button type="button" class="btn btn-sm btn-ghost gap-2 text-base-content/75" id="cmdk-btn" title="Spotlight (⌘K)">` + icon("search") + `<span class="max-sm:hidden">Search</span><kbd class="kbd kbd-xs max-sm:hidden">⌘K</kbd></button>
` + rescanBtn + `
<div class="dropdown dropdown-end"><button type="button" class="btn btn-ghost btn-sm btn-square" title="Theme" aria-label="Theme">` + icon("monitor") + `</button><div tabindex="0" class="dropdown-content z-30 mt-2 w-44 rounded-box border border-base-content/10 bg-base-100 p-1.5 capitalize shadow-xl" id="theme-menu"><div class="flex flex-col">` + themes + `</div></div></div>
</nav>
<main id="main" tabindex="-1" class="flex-1 outline-0 in-[.has-dock]:pb-[calc(var(--dock-h,320px)+28px)]">
<section class="view mx-auto w-full max-w-6xl p-4 lg:p-8" id="v-studio" aria-label="Studio"><div id="st-canvas"></div></section>
<section class="view mx-auto w-full max-w-6xl p-4 lg:p-8" id="v-projects" aria-label="Projects" hidden><div id="proj-root"></div></section>
<section class="view mx-auto w-full max-w-6xl p-4 lg:p-8" id="v-tasks" aria-label="Tasks" hidden><div id="tasks-root"></div></section>
` + views + `
</main>
</div>
<div class="drawer-side z-30">
<label for="nav-drawer" class="drawer-overlay" aria-label="Close sidebar"></label>
<aside class="flex min-h-full w-72 flex-col bg-base-200" aria-label="Sidebar">
<div class="flex flex-col gap-1 px-5 pt-5 pb-2">
<a href="#studio" class="font-mono text-base font-semibold uppercase tracking-wide text-base-content">lookout</a>
<div class="flex min-w-0 items-center gap-1.5 text-xs text-base-content/75">` + conn + `<span>·</span><code class="truncate">` + esc(root) + `</code></div>
</div>
<ul class="menu w-full" id="nav-menu">` + nav + `</ul>
<div class="flex flex-col gap-2 px-4 pt-2">
<label class="input input-sm w-full">` + icon("search") + `<input id="st-q" class="grow" type="search" placeholder="Search projects…" aria-label="Search projects" autocomplete="off"><kbd class="kbd kbd-xs" aria-hidden="true">/</kbd></label>
<div id="st-pills"></div>
</div>
<ul class="menu menu-sm w-full pb-8" id="st-items"></ul>
</aside>
</div>
</div>
<div id="cmdk" class="modal modal-top z-40" hidden><div class="modal-backdrop backdrop-blur-xs" data-cmdk-close></div><div class="modal-box mx-auto mt-[min(14vh,110px)] flex max-h-[70vh] w-[min(560px,calc(100%-32px))] flex-col overflow-hidden rounded-[20px] p-0" role="dialog" aria-modal="true" aria-label="Spotlight Command Palette"><label class="input input-lg w-full rounded-none border-0 border-b border-base-content/10 bg-transparent px-4 focus-within:outline-none">` + icon("search") + `<input id="cmdk-q" class="grow" type="search" placeholder="Jump to project, task, session, or action…" autocomplete="off"><kbd class="kbd kbd-sm">Esc</kbd></label><ul id="cmdk-list" class="menu w-full flex-nowrap overflow-y-auto p-2" role="listbox"></ul></div></div>
<div id="toasts" class="toast toast-end z-50 pointer-events-none" aria-live="polite" aria-atomic="true"></div>
<script id="boot" type="application/json">` + string(bootJSON) + `</script>
<script>` + appJS + `</script>` + script + `</body></html>`
}

func manifestLink(live bool) string {
	if !live {
		return ""
	}
	return `<link rel="manifest" href="/manifest.webmanifest">`
}
