package ui

import (
	"encoding/json"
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

func TestRenderHTMLModesAndSecurity(t *testing.T) {
	now := time.Date(2026, 12, 16, 15, 4, 0, 0, time.UTC)
	xssRoot := `/tmp/<script>&"x"`

	staticHTML := RenderHTML(xssRoot, nil, nil, now, PageOptions{})
	for _, want := range []string{
		`class="text-sm antialiased static"`,
		`snapshot 15:04`,
		`/tmp/&lt;script&gt;&amp;&quot;x&quot;`,
		`value="sunset"`,
		`aria-label="Auto"`,
	} {
		if !strings.Contains(staticHTML, want) {
			t.Errorf("static HTML missing %q", want)
		}
	}
	for _, banned := range []string{
		`manifest.webmanifest`,
		`id="v-agents"`,
		`id="v-scene"`,
		`id="v-terms"`,
		`/live.js`,
		`/scene.js`,
		`/term.js`,
		`cdn.jsdelivr.net`,
		`id="rescan-btn"`,
	} {
		if strings.Contains(staticHTML, banned) {
			t.Errorf("static HTML unexpectedly contains %q", banned)
		}
	}

	// Verify embedded boot JSON parses cleanly with non-nil slices.
	const bootStart = `<script id="boot" type="application/json">`
	i := strings.Index(staticHTML, bootStart)
	if i < 0 {
		t.Fatal("missing boot script")
	}
	rest := staticHTML[i+len(bootStart):]
	j := strings.Index(rest, `</script>`)
	if j < 0 {
		t.Fatal("unclosed boot script")
	}
	var payload project.Payload
	if err := json.Unmarshal([]byte(rest[:j]), &payload); err != nil {
		t.Fatalf("boot JSON invalid: %v", err)
	}
	if payload.Root != xssRoot || payload.Projects == nil || payload.Loose == nil || payload.ScannedAt != now.UnixMilli() {
		t.Fatalf("boot payload unexpected: %+v", payload)
	}

	// Live mode without termd
	liveHTML := RenderHTML("/tmp/p", nil, nil, now, PageOptions{Live: true})
	for _, want := range []string{
		`class="text-sm antialiased live"`,
		`<link rel="manifest" href="/manifest.webmanifest">`,
		`id="conn"`,
		`id="v-agents"`,
		`id="v-scene"`,
		`id="rescan-btn"`,
		`<script src="/live.js"></script><script src="/scene.js"></script>`,
	} {
		if !strings.Contains(liveHTML, want) {
			t.Errorf("live HTML missing %q", want)
		}
	}
	for _, banned := range []string{`id="v-terms"`, `term.js`, `cdn.jsdelivr.net`} {
		if strings.Contains(liveHTML, banned) {
			t.Errorf("live HTML without termd unexpectedly contains %q", banned)
		}
	}

	// Live mode with termd
	termHTML := RenderHTML("/tmp/p", nil, nil, now, PageOptions{
		Live:       true,
		TermdURL:   "http://127.0.0.1:4322",
		TermdToken: "tok</script>&",
	})
	for _, want := range []string{
		`id="v-terms"`,
		`href="#terms"`,
		`/term.js`,
		`cdn.jsdelivr.net`,
		`integrity="sha384-`,
		`const TD={"tok":"tok\u003c/script\u003e\u0026","url":"http://127.0.0.1:4322"}`,
	} {
		if !strings.Contains(termHTML, want) {
			t.Errorf("term HTML missing %q", want)
		}
	}
}

func TestIconsAndEmbeddedAssets(t *testing.T) {
	if len(svgIcons) == 0 {
		t.Fatal("svgIcons is empty")
	}
	for name := range svgIcons {
		got := icon(name)
		if !strings.Contains(got, "<svg") || !strings.Contains(got, `aria-hidden="true"`) {
			t.Errorf("icon(%q) = %q", name, got)
		}
	}
	if got := icon("nonexistent"); !strings.Contains(got, "<i ") {
		t.Errorf("unknown icon = %q", got)
	}
	if uiCSS == "" || appJS == "" || len(LiveJS) == 0 || len(TermJS) == 0 || len(SceneJS) == 0 || len(ThreeJS) == 0 {
		t.Fatal("one or more embedded UI assets are empty")
	}
}
