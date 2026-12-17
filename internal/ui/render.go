package ui

import (
	"fmt"
	"strings"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/project"
)

//go:generate bun run --cwd ../.. css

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
				b.WriteString(": ⚠ ")
				b.WriteString(strings.Join(f, ", "))
			}
			b.WriteString("\n")
			if p.Desc != "" {
				b.WriteString("  ")
				b.WriteString(p.Desc)
				b.WriteString("\n")
			}
			if l := p.Look; l != nil {
				if l.Direction != "" {
					b.WriteString("  Direction: ")
					b.WriteString(l.Direction)
					b.WriteString("\n")
				}
				fmt.Fprintf(&b, "  Tasks: %d open, %d doing, %d done in 7 days", len(l.Open), len(l.Doing), l.Done7)
				if len(l.Stale) > 0 {
					fmt.Fprintf(&b, ", %d stale", len(l.Stale))
				}
				b.WriteString("\n")
				for _, t := range l.Doing {
					b.WriteString("  - Doing: ")
					b.WriteString(t.Body())
					b.WriteString("\n")
				}
			}
		}
	}
	if len(loose) > 0 {
		b.WriteString("\n## Loose files at root\n\n- ")
		b.WriteString(strings.Join(loose, "\n- "))
		b.WriteString("\n")
	}
	return b.String()
}
