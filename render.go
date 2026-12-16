package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"
)

//go:generate bun run css

//go:embed assets/ui.css
var uiCSS string

//go:embed assets/style.css
var styleCSS string

var escaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")

func esc(s string) string { return escaper.Replace(s) }

var (
	mdCode   = regexp.MustCompile("`([^`]+)`")
	mdLink   = regexp.MustCompile(`\[([^\]]+)\]\((https?://[^)\s]+)\)`)
	mdBold   = regexp.MustCompile(`\*\*([^*]+)\*\*`)
	mdItalic = regexp.MustCompile(`(^|[^\w*])\*([^*\s][^*]*)\*(\w?)`)
)

// md renders inline Markdown only (code, links, bold, italic); escapes first, links limited to http(s).
// Mirrors M() in assets/live.js.
func md(s string) string {
	s = mdCode.ReplaceAllString(esc(s), "<code>$1</code>")
	s = mdLink.ReplaceAllString(s, `<a href="$2" target="_blank" rel="noopener">$1</a>`)
	s = mdBold.ReplaceAllString(s, "<b>$1</b>")
	// RE2 has no lookahead: a word char right after the closing * means "not italic"
	return mdItalic.ReplaceAllStringFunc(s, func(m string) string {
		g := mdItalic.FindStringSubmatch(m)
		if g[3] != "" {
			return m
		}
		return g[1] + "<i>" + g[2] + "</i>"
	})
}

func dayStr(ms int64) string {
	if ms == 0 {
		return "-"
	}
	return time.UnixMilli(ms).UTC().Format("2006-01-02")
}

func flags(p P) []string {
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

func inBucket(ps []P, b string) []P {
	out := []P{}
	for _, p := range ps {
		if p.Bucket == b {
			out = append(out, p)
		}
	}
	return out
}

func renderMd(ps []P, loose []string, now time.Time) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# Projects status\n\nGenerated %s. Regenerate: `lookout status`\n", now.Format("2006-01-02 15:04"))
	for _, bk := range ORDER {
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
					b.WriteString("  - Doing: " + t.line()[6:] + "\n") // drop "- [ ] "
				}
			}
		}
	}
	if len(loose) > 0 {
		b.WriteString("\n## Loose files at root\n\n- " + strings.Join(loose, "\n- ") + "\n")
	}
	return b.String()
}

func bucketOf(list []string, s string) int {
	for i, x := range list {
		if x == s {
			return i
		}
	}
	return -1
}

func nonNilP(ps []P) []P {
	if ps == nil {
		return []P{}
	}
	return ps
}

func nonNilStr(ss []string) []string {
	if ss == nil {
		return []string{}
	}
	return ss
}

//go:embed assets/app.js
var appJS string

// PageOptions configures the live-mode additions embedded into renderHTML.
type PageOptions struct {
	ExtraCSS, Views, Script string
	ShowTerms               bool
}

// renderHTML builds the full page. PageOptions fields are empty for the static file.
func renderHTML(root string, ps []P, loose []string, now time.Time, opts PageOptions) string {
	live := opts.Views != ""
	mode, sub := "static", `<span class="conn-static">snapshot `+now.Format("15:04")+`</span>`
	if live {
		mode, sub = "live", `<span id="conn" class="conn">connecting</span>`
	}
	agentsNav := ""
	rescanBtn := ""
	brandDot := ""
	if live {
		agentsNav = "\n" + `<a href="#agents" data-v="agents" title="Agents (4)" class="relative flex flex-col items-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-medium text-base-content/70 transition hover:bg-base-content/5 hover:text-base-content active:scale-95 [&_.ic]:text-xl aria-[current]:bg-primary/10 aria-[current]:text-primary min-[860px]:grid min-[860px]:size-[42px] min-[860px]:place-items-center min-[860px]:p-0 min-[860px]:[&_.ic]:text-[19px] min-[860px]:aria-[current]:bg-base-100 min-[860px]:aria-[current]:shadow-sm">` + icon("sparkles", "") + `<span class="min-[860px]:hidden">Agents</span><b class="badge badge-success absolute top-0 right-0.5 h-4 min-w-4 px-1 text-[10px] font-bold min-[860px]:top-1 min-[860px]:right-1" id="nb" hidden></b></a>`
		rescanBtn = `<button type="button" class="btn btn-ghost btn-square size-[42px] rounded-xl text-[19px] text-base-content/70 font-normal [&.spin_.ic]:animate-spin" id="rescan-btn" title="Rescan all projects">` + icon("refresh", "") + `</button>`
		brandDot = `<span class="absolute -top-0.5 -right-0.5 size-[9px] rounded-full border-2 border-base-200 bg-warning [&.on]:bg-success" id="brand-dot" aria-hidden="true"></span>`
	}
	termsNav := ""
	if opts.ShowTerms {
		termsNav = "\n" + `<a href="#terms" data-v="terms" title="Terminals (5)" class="relative flex flex-col items-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-medium text-base-content/70 transition hover:bg-base-content/5 hover:text-base-content active:scale-95 [&_.ic]:text-xl aria-[current]:bg-primary/10 aria-[current]:text-primary min-[860px]:grid min-[860px]:size-[42px] min-[860px]:place-items-center min-[860px]:p-0 min-[860px]:[&_.ic]:text-[19px] min-[860px]:aria-[current]:bg-base-100 min-[860px]:aria-[current]:shadow-sm">` + icon("terminal-window", "") + `<span class="min-[860px]:hidden">Terminals</span><b class="badge badge-primary absolute top-0 right-0.5 h-4 min-w-4 px-1 text-[10px] font-bold min-[860px]:top-1 min-[860px]:right-1 min-[860px]:badge-neutral" id="nt" hidden></b></a>`
	}
	bootJSON, _ := json.Marshal(projectsPayload{
		Root:      root,
		Projects:  nonNilP(ps),
		Loose:     nonNilStr(loose),
		ScannedAt: now.UnixMilli(),
	})
	const themeInit = `<script>try{var t=localStorage.getItem("lookout-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}</script>`
	return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#fafaf9" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#141413" media="(prefers-color-scheme: dark)">
<title>lookout</title><link rel="icon" href="data:,"><meta name="description" content="Every project and every coding agent, on one page.">` + manifestLink(live) + themeInit + `
<style>
@layer theme, base, legacy, components, utilities;
` + uiCSS + `
@layer legacy{
` + styleCSS + opts.ExtraCSS + `
}</style></head><body class="` + mode + `">
<a class="btn btn-primary btn-sm fixed left-3 -top-16 z-[60] rounded-full focus:top-3" href="#main">Skip to content</a>
<nav class="rail fixed z-20 inset-x-3 bottom-[calc(10px+env(safe-area-inset-bottom))] flex items-center justify-around rounded-[20px] border border-base-content/10 bg-base-100/90 px-2.5 py-1.5 shadow-2xl backdrop-blur-xl min-[860px]:inset-y-0 min-[860px]:left-0 min-[860px]:right-auto min-[860px]:bottom-auto min-[860px]:w-[62px] min-[860px]:flex-col min-[860px]:justify-start min-[860px]:gap-3.5 min-[860px]:rounded-none min-[860px]:border-0 min-[860px]:border-r min-[860px]:bg-base-200 min-[860px]:px-2 min-[860px]:py-4 min-[860px]:shadow-none min-[860px]:backdrop-blur-none" aria-label="Views">
<a class="relative hidden size-9 place-items-center rounded-[11px] border border-base-content/10 bg-base-100 text-[15px] font-extrabold tracking-tight shadow-xs min-[860px]:grid" href="#studio" title="lookout"><span>L</span>` + brandDot + `</a>
<div class="rail-nav flex w-full items-center justify-around min-[860px]:flex-col min-[860px]:justify-start min-[860px]:gap-1.5">
<a href="#studio" data-v="studio" title="Studio (1)" class="relative flex flex-col items-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-medium text-base-content/70 transition hover:bg-base-content/5 hover:text-base-content active:scale-95 [&_.ic]:text-xl aria-[current]:bg-primary/10 aria-[current]:text-primary min-[860px]:grid min-[860px]:size-[42px] min-[860px]:place-items-center min-[860px]:p-0 min-[860px]:[&_.ic]:text-[19px] min-[860px]:aria-[current]:bg-base-100 min-[860px]:aria-[current]:shadow-sm">` + icon("squares-four", "") + `<span class="min-[860px]:hidden">Studio</span></a>
<a href="#projects" data-v="projects" title="Projects (2)" class="relative flex flex-col items-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-medium text-base-content/70 transition hover:bg-base-content/5 hover:text-base-content active:scale-95 [&_.ic]:text-xl aria-[current]:bg-primary/10 aria-[current]:text-primary min-[860px]:grid min-[860px]:size-[42px] min-[860px]:place-items-center min-[860px]:p-0 min-[860px]:[&_.ic]:text-[19px] min-[860px]:aria-[current]:bg-base-100 min-[860px]:aria-[current]:shadow-sm">` + icon("grid", "") + `<span class="min-[860px]:hidden">Projects</span><b class="badge badge-primary absolute top-0 right-0.5 h-4 min-w-4 px-1 text-[10px] font-bold min-[860px]:top-1 min-[860px]:right-1 min-[860px]:badge-neutral" id="np"></b></a>
<a href="#tasks" data-v="tasks" title="Tasks (3)" class="relative flex flex-col items-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-medium text-base-content/70 transition hover:bg-base-content/5 hover:text-base-content active:scale-95 [&_.ic]:text-xl aria-[current]:bg-primary/10 aria-[current]:text-primary min-[860px]:grid min-[860px]:size-[42px] min-[860px]:place-items-center min-[860px]:p-0 min-[860px]:[&_.ic]:text-[19px] min-[860px]:aria-[current]:bg-base-100 min-[860px]:aria-[current]:shadow-sm">` + icon("checklist", "") + `<span class="min-[860px]:hidden">Tasks</span><b class="badge badge-primary absolute top-0 right-0.5 h-4 min-w-4 px-1 text-[10px] font-bold min-[860px]:top-1 min-[860px]:right-1 min-[860px]:badge-neutral" id="ntk" hidden></b><i class="absolute bottom-1.5 right-1.5 hidden size-1.5 rounded-full bg-warning min-[860px]:block" id="ntk-stale" hidden title="Stale tasks"></i></a>` + agentsNav + termsNav + `
</div>
<div class="mt-auto hidden flex-col items-center gap-1.5 min-[860px]:flex">
<button type="button" class="btn btn-ghost btn-square size-[42px] rounded-xl text-[19px] text-base-content/70 font-normal [&.spin_.ic]:animate-spin" id="cmdk-btn" title="Spotlight (⌘K)">` + icon("command", "") + `</button>
` + rescanBtn + `
<button type="button" class="btn btn-ghost btn-square size-[42px] rounded-xl text-[19px] text-base-content/70 font-normal [&.spin_.ic]:animate-spin" id="theme-btn" title="Appearance">` + icon("monitor", "") + `</button>
</div>
</nav>
<main id="main" tabindex="-1">
<section class="view view-studio" id="v-studio" aria-label="Studio">
<aside class="st-list" id="st-list">
<div class="st-head">
<div class="st-title-row"><div><h1 class="st-title">lookout</h1><div class="st-sub"><code>` + esc(root) + `</code> · ` + sub + `</div></div><button type="button" class="btn btn-circle btn-sm btn-ghost border-base-content/10 bg-base-100 shadow-xs" id="st-collapse" title="Collapse sidebar (⌘B)" aria-label="Collapse sidebar">` + icon("panel-left", "") + `</button></div>
<label class="input input-sm w-full rounded-full bg-base-100 shadow-xs">` + icon("search", "") + `<input id="st-q" class="grow" type="search" placeholder="Search projects…" aria-label="Search projects" autocomplete="off"><kbd class="kbd kbd-xs" aria-hidden="true">/</kbd></label>
<div class="st-pills" id="st-pills"></div>
</div>
<div class="st-items" id="st-items"></div>
</aside>
<div class="st-canvas" id="st-canvas"></div>
</section>
<section class="view view-page" id="v-projects" aria-label="Projects" hidden><div id="proj-root"></div></section>
<section class="view view-page" id="v-tasks" aria-label="Tasks" hidden><div id="tasks-root"></div></section>
` + opts.Views + `
</main>
<div id="cmdk" class="modal modal-open modal-top z-40 pt-[min(14vh,110px)]" hidden><div class="modal-backdrop bg-black/30 backdrop-blur-xs" data-cmdk-close></div><div class="modal-box mx-auto flex max-h-[70vh] w-[min(560px,calc(100%-32px))] flex-col overflow-hidden rounded-[20px] p-0" role="dialog" aria-modal="true" aria-label="Spotlight Command Palette"><label class="input input-lg w-full rounded-none border-0 border-b border-base-content/10 bg-transparent px-4 focus-within:outline-none">` + icon("search", "") + `<input id="cmdk-q" class="grow" type="search" placeholder="Jump to project, task, session, or action…" autocomplete="off"><kbd class="kbd kbd-sm">Esc</kbd></label><ul id="cmdk-list" class="menu w-full flex-nowrap overflow-y-auto p-2" role="listbox"></ul></div></div>
<div id="toasts" class="toast toast-end z-50 max-[859px]:bottom-[76px] max-[859px]:inset-x-3 pointer-events-none" aria-live="polite" aria-atomic="true"></div>
<script id="boot" type="application/json">` + string(bootJSON) + `</script>
<script>` + appJS + `</script>` + opts.Script + `</body></html>`
}

func manifestLink(live bool) string {
	if !live {
		return ""
	}
	return `<link rel="manifest" href="/manifest.webmanifest">`
}
