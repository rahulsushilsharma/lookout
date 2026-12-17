package ui

import (
	"strings"
	"testing"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/knowledge"
	"github.com/rahulsushilsharma/lookout/internal/project"
)

func TestRenderMarkdown(t *testing.T) {
	now := time.Date(2026, 12, 16, 15, 4, 0, 0, time.UTC)

	emptyMD := RenderMarkdown(nil, nil, now)
	if !strings.Contains(emptyMD, "# Projects status") || !strings.Contains(emptyMD, "Generated 2026-12-16 15:04. Regenerate: `lookout status`") {
		t.Fatalf("empty markdown header unexpected:\n%s", emptyMD)
	}
	if strings.Contains(emptyMD, "## Active") || strings.Contains(emptyMD, "## Loose files at root") {
		t.Fatalf("empty markdown should omit empty sections:\n%s", emptyMD)
	}

	mtime := time.Date(2026, 12, 15, 8, 0, 0, 0, time.UTC).UnixMilli()
	ps := []project.Project{
		{
			Name:     "zeta",
			Bucket:   "Archive",
			Stack:    nil,
			Mtime:    0,
			Git:      false,
			Desc:     "legacy notes",
			LastDate: "",
		},
		{
			Name:     "alpha",
			Bucket:   "Active",
			Stack:    []string{"go", "bun"},
			Mtime:    mtime,
			Git:      true,
			LastDate: "2026-12-15",
			Last:     "feat: ship",
			Dirty:    2,
			Ahead:    "3",
			Remote:   "owner/alpha",
			Desc:     "main app",
			Look: &knowledge.Look{
				Direction: "Ship cleanly",
				Open:      []knowledge.Task{{ID: 2, Title: "next"}},
				Doing:     []knowledge.Task{{ID: 1, Title: "current", Owner: "claude"}},
				Done7:     4,
				Stale:     []int{1},
			},
		},
		{
			Name:   "beta",
			Bucket: "Recent",
			Stack:  []string{"python"},
			Mtime:  mtime,
			Git:    true,
			Ahead:  "0",
			Remote: "",
		},
		{
			Name:   "gamma",
			Bucket: "Dormant",
			Stack:  []string{"rust"},
			Mtime:  mtime,
			Git:    true,
			Remote: "owner/gamma",
		},
	}
	loose := []string{"README.txt", "scratch.md"}

	md := RenderMarkdown(ps, loose, now)

	// Bucket order: Active -> Recent -> Dormant -> Archive
	idxActive := strings.Index(md, "## Active (1)")
	idxRecent := strings.Index(md, "## Recent (1)")
	idxDormant := strings.Index(md, "## Dormant (1)")
	idxArchive := strings.Index(md, "## Archive (1)")
	if idxActive < 0 || idxRecent < idxActive || idxDormant < idxRecent || idxArchive < idxDormant {
		t.Fatalf("bucket ordering wrong:\n%s", md)
	}

	wants := []string{
		"- **alpha** [go, bun] edited 2026-12-15, last commit 2026-12-15: feat: ship: ⚠ 2 uncommitted, 3 unpushed",
		"  main app",
		"  Direction: Ship cleanly",
		"  Tasks: 1 open, 1 doing, 4 done in 7 days, 1 stale",
		"  - Doing: T1 current @claude",
		"- **beta** [python] edited 2026-12-15: ⚠ no remote",
		"- **gamma** [rust] edited 2026-12-15\n",
		"- **zeta** [?] edited -: ⚠ no git",
		"## Loose files at root\n\n- README.txt\n- scratch.md",
	}
	for _, w := range wants {
		if !strings.Contains(md, w) {
			t.Errorf("missing %q in:\n%s", w, md)
		}
	}
	if strings.Contains(md, "0 unpushed") {
		t.Errorf("Ahead=0 should not flag unpushed:\n%s", md)
	}
}
