package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"
)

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

func badge(t, c string) string { return `<span class="b ` + c + `">` + esc(t) + `</span>` }

var slots = []string{"android", "bun", "cloudflare", "python", "firebase", "node"} // category slot per primary stack; others grey

func lastLine(p P) string {
	if p.LastDate == "" {
		return ""
	}
	return `<div class="last">` + esc(p.Last) + `</div>`
}

func needsAttention(p P) bool { return p.Dirty > 0 || (p.Ahead != "" && p.Ahead != "0") }

func card(p P) string {
	k := 0
	if len(p.Stack) > 0 {
		k = bucketOf(slots, p.Stack[0]) + 1
	}
	initial := "?"
	if p.Name != "" {
		initial = string([]rune(p.Name)[0])
	}
	stk := strings.Join(p.Stack, " · ")
	if stk == "" {
		stk = "unknown stack"
	}
	att := ""
	if needsAttention(p) {
		att = ` data-att`
	}
	var b strings.Builder
	fmt.Fprintf(&b, `<article data-q="%s" data-b="%s"%s%s>`+"\n", esc(strings.ToLower(p.Name+" "+p.Desc+" "+strings.Join(p.Stack, " "))), esc(p.Bucket), att, doingAttr(p.Look))
	fmt.Fprintf(&b, `<header><span class="tile k%d" aria-hidden="true">%s</span><div><h3><button class="open" type="button">%s</button></h3><div class="stk">%s</div>%s</div><span class="ed num" title="Last edit">%s</span></header>`+"\n", k, esc(initial), esc(p.Name), esc(stk), lastLine(p), dayStr(p.Mtime))
	if p.Look != nil && p.Look.Direction != "" {
		b.WriteString(`<div class="dir">` + md(p.Look.Direction) + `</div>`)
	}
	b.WriteString(`<div class="flags">`)
	if l := p.Look; l != nil {
		b.WriteString(badge(fmt.Sprintf("%d open · %d doing · %d done 7d", len(l.Open), len(l.Doing), l.Done7), "s"))
		if len(l.Stale) > 0 {
			b.WriteString(badge(fmt.Sprintf("%d stale", len(l.Stale)), "w"))
		}
	}
	for _, f := range flags(p) {
		b.WriteString(badge(f, "w"))
	}
	if p.Shortcuts > 0 {
		b.WriteString(badge(fmt.Sprintf("%d TODO/shortcut", p.Shortcuts), "m"))
	}
	b.WriteString(`</div>` + icon("caret-right", "chev") + "\n")
	// full detail, shown in the slide-over panel
	b.WriteString(`<div class="more" hidden>`)
	if p.Desc != "" {
		b.WriteString("<p>" + md(p.Desc) + "</p>")
	}
	b.WriteString("<dl><dt>Edited</dt><dd>" + dayStr(p.Mtime) + "</dd>")
	if p.Git {
		br, rm := p.Branch, p.Remote
		if br == "" {
			br = "none"
		}
		if rm == "" {
			rm = "none"
		}
		b.WriteString("<dt>Branch</dt><dd>" + esc(br) + "</dd><dt>Remote</dt><dd>" + esc(rm) + "</dd>")
	}
	b.WriteString("</dl>")
	if len(p.Commits) > 0 {
		fmt.Fprintf(&b, `<h4>Recent commits</h4><ol class="commits">`)
		for _, c := range p.Commits {
			b.WriteString("<li>" + esc(c) + "</li>")
		}
		b.WriteString("</ol>")
	}
	b.WriteString(lookDetail(p.Look))
	b.WriteString("</div>\n</article>")
	return b.String()
}

// doingAttr maps owner to task ("claude": "T9 parser") so live.js can name the task a working agent holds.
func doingAttr(l *Look) string {
	if l == nil || len(l.Doing) == 0 {
		return ""
	}
	m := map[string]string{}
	for _, t := range l.Doing {
		if t.Owner != "" {
			m[t.Owner] = fmt.Sprintf("T%d %s", t.ID, t.Title)
		}
	}
	j, _ := json.Marshal(m)
	return ` data-doing="` + esc(string(j)) + `"`
}

func lookDetail(l *Look) string {
	if l == nil {
		return `<p class="hint">No <code>.lookout/</code> yet: run <code>lookout init</code> in this project to add direction, tasks and memory.</p>`
	}
	var b strings.Builder
	if l.DirText != "" {
		b.WriteString(`<h4>Direction</h4><div class="md">` + mdBlock(l.DirText) + `</div>`)
	}
	stale := map[int]bool{}
	for _, id := range l.Stale {
		stale[id] = true
	}
	for _, g := range []struct {
		name string
		ts   []Task
	}{{"Doing", l.Doing}, {"Open", l.Open}} {
		if len(g.ts) == 0 {
			continue
		}
		fmt.Fprintf(&b, `<h4>%s <span class="num">%d</span></h4><ul class="tasks">`, g.name, len(g.ts))
		for _, t := range g.ts {
			b.WriteString("<li>")
			if t.ID > 0 {
				fmt.Fprintf(&b, `<span class="num">T%d</span> `, t.ID)
			}
			b.WriteString(md(t.Title))
			if t.Owner != "" {
				b.WriteString(" " + badge("@"+t.Owner, "s"))
			}
			for _, lb := range t.Labels {
				b.WriteString(" " + badge("#"+lb, ""))
			}
			if stale[t.ID] {
				b.WriteString(" " + badge("stale", "w"))
			}
			b.WriteString("</li>")
		}
		b.WriteString("</ul>")
	}
	if l.Memory != "" {
		b.WriteString(`<h4>Memory</h4><div class="md">` + mdBlock(l.Memory) + `</div>`)
	}
	if l.Map != "" {
		b.WriteString(`<h4>Structure</h4><pre class="map">` + esc(strings.TrimPrefix(l.Map, "## Structure\n")) + `</pre>`)
	}
	if len(l.Log) > 0 {
		b.WriteString(`<h4>Log</h4><ol class="commits">`)
		for i := len(l.Log) - 1; i >= 0; i-- {
			b.WriteString("<li>" + md(l.Log[i].line()) + "</li>")
		}
		b.WriteString("</ol>")
	}
	return b.String()
}

// mdBlock renders a small markdown file: headings and bullets become lines, the rest inline md.
func mdBlock(src string) string {
	var b strings.Builder
	for _, line := range strings.Split(src, "\n") {
		t := strings.TrimSpace(line)
		switch {
		case t == "" || strings.HasPrefix(t, "# "):
			continue // title repeats the section heading
		case strings.HasPrefix(t, "#"):
			b.WriteString("<h5>" + md(strings.TrimLeft(t, "# ")) + "</h5>")
		default:
			b.WriteString("<p>" + md(strings.TrimPrefix(strings.TrimPrefix(t, "- "), "* ")) + "</p>")
		}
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

// Body is the part of the page the live server re-sends when projects change.
type Body struct {
	Counts   string `json:"counts"`
	Sections string `json:"sections"`
}

func renderBody(ps []P, loose []string) Body {
	att := 0
	for _, p := range ps {
		if needsAttention(p) {
			att++
		}
	}
	var c strings.Builder
	widget := func(ic, tint, label, id string, n int) {
		v := fmt.Sprint(n)
		if n < 0 {
			v = "-"
		}
		fmt.Fprintf(&c, `<div class="wdg">%s<b class="num"%s>%s</b><span>%s</span></div>`, icon(ic, tint), id, v, label)
	}
	c.WriteString(`<div class="wdgs">`)
	widget("folder-fill", "t-blue", "Projects", "", len(ps))
	widget("pencil-fill", "t-indigo", "Edited this week", "", len(inBucket(ps, "Active")))
	widget("warning-fill", "t-orange", "Need attention", "", att)
	widget("sparkle-fill", "t-green", "Agents working", ` id="wa"`, -1)
	c.WriteString(`</div><div class="seg" role="group" aria-label="Show"><button type="button" data-f="" aria-pressed="true">All</button>`)
	for _, b := range ORDER {
		fmt.Fprintf(&c, `<button type="button" data-f="%s" aria-pressed="false">%s</button>`, b, b)
	}
	if att > 0 {
		c.WriteString(`<button type="button" data-f="att" aria-pressed="false">Attention</button>`)
	}
	c.WriteString("</div>")
	var s strings.Builder
	if len(ps) == 0 {
		s.WriteString(`<div class="empty">` + icon("folder-open", "") + `<h3>No projects found</h3><p>Every folder under the root counts as a project. Point <code>-root</code> at the folder that holds them.</p></div>`)
	}
	for _, b := range ORDER {
		list := inBucket(ps, b)
		if len(list) == 0 {
			continue
		}
		fmt.Fprintf(&s, `<section class="group"><h2>%s <span class="num">%d</span></h2><div class="list">`, b, len(list))
		for _, p := range list {
			s.WriteString(card(p))
		}
		s.WriteString("</div></section>")
	}
	if len(loose) > 0 {
		l := make([]string, len(loose))
		for i, f := range loose {
			l[i] = esc(f)
		}
		s.WriteString(`<p class="loose">Loose files at root: ` + strings.Join(l, ", ") + "</p>")
	}
	return Body{c.String(), s.String()}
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
	body := renderBody(ps, loose)
	live := opts.Views != ""
	mode, sub := "static", `Snapshot from <span class="num">`+now.Format("2006-01-02 15:04")+`</span>. Live view: <code>lookout serve</code>`
	if live {
		mode, sub = "live", `<span id="conn" class="conn">connecting</span>`
	}
	termsNav := ""
	if opts.ShowTerms {
		termsNav = "\n" + `<a href="#terms" data-v="terms">` + icon("terminal-window", "") + `<span>Terminals</span><b class="badge" id="nt" hidden></b></a>`
	}
	return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f5f5f7" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#1c1c1e" media="(prefers-color-scheme: dark)">
<title>lookout</title><meta name="description" content="Every project and every coding agent, on one page.">` + manifestLink(live) + `
<style>
` + styleCSS + opts.ExtraCSS + `</style></head><body class="` + mode + `">
<a class="skip" href="#main">Skip to content</a>
<nav class="rail" aria-label="Views"><span class="brand">lookout</span>
<a href="#projects" data-v="projects">` + icon("squares-four", "") + `<span>Projects</span></a>
<a href="#agents" data-v="agents">` + icon("robot", "") + `<span>Agents</span><b class="badge" id="nb" hidden></b></a>` + termsNav + `
</nav>
<main id="main" tabindex="-1">
<header class="bar"><div class="ttl"><h1 id="vt">Projects</h1><p class="sub"><code>` + esc(root) + `</code> ` + sub + `</p></div>
<label class="search">` + icon("search", "") + `<input id="q" type="search" placeholder="Filter by name, stack or description" aria-label="Filter projects" autocomplete="off"><kbd aria-hidden="true">/</kbd></label></header>
<section class="view" id="v-projects" aria-labelledby="vt"><div class="hero" id="counts">` + body.Counts + `</div><div id="cards">` + body.Sections + `</div>
<div class="empty" id="nomatch" hidden>` + icon("search", "") + `<h3>No matches</h3><p>No project matches this filter. Clear the search or pick another group.</p></div></section>
` + opts.Views + `
</main>
<div id="sheet" hidden><div class="scrim" data-close></div><aside role="dialog" aria-modal="true" aria-label="Project details" tabindex="-1"><button class="x" type="button" data-close aria-label="Close details">` + icon("x", "") + `</button><div id="shb"></div></aside></div>
<script>` + appJS + `</script>` + opts.Script + `</body></html>`
}

func manifestLink(live bool) string {
	if !live {
		return ""
	}
	return `<link rel="manifest" href="/manifest.webmanifest">`
}
