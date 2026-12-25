package repo

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestStructureMap(t *testing.T) {
	dir := t.TempDir()
	w := func(p, s string) {
		_ = os.MkdirAll(filepath.Dir(filepath.Join(dir, p)), 0o755)
		_ = os.WriteFile(filepath.Join(dir, p), []byte(s), 0o644)
	}
	w("go.mod", "module x\n")
	w("main.go", "package main\n\nfunc main() {}\n\ntype (s *srv) x\nfunc (s *srv) Run() {}\n")
	w("web/app.ts", "export async function load() {}\nexport class Store {}\nconst x = 1\n")
	w("tool.py", "def run():\n    pass\nclass Job:\n    pass\n")
	w("main_test.go", "func TestX() {}\n")
	w("node_modules/a.js", "function hidden() {}\n")
	m := StructureMap(dir)
	for _, want := range []string{"stack: go", "web/ (1)", "- main.go (entry): main, Run", "- web/app.ts (entry): load, Store, x", "- tool.py: run, Job"} {
		if !strings.Contains(m, want) {
			t.Errorf("missing %q in:\n%s", want, m)
		}
	}
	if strings.Contains(m, "main_test") || strings.Contains(m, "hidden") {
		t.Errorf("tests or node_modules listed:\n%s", m)
	}
}

func TestLastMtime(t *testing.T) {
	empty := t.TempDir()
	if got := LastMtime(empty); got != 0 {
		t.Fatalf("empty LastMtime = %d, want 0", got)
	}

	dir := t.TempDir()
	oldT := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	newT := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	ignoredT := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)

	writeAt := func(rel string, ts time.Time) string {
		p := filepath.Join(dir, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, ts, ts); err != nil {
			t.Fatal(err)
		}
		return p
	}

	writeAt("a.go", oldT)
	writeAt("sub/b.go", newT)
	for _, pruned := range []string{"node_modules/pkg.js", ".git/HEAD", "build/out.bin", ".gradle/cache", ".venv/py"} {
		writeAt(pruned, ignoredT)
	}

	// Symlink to a newer file outside must be ignored (skip if symlinks unavailable).
	ext := filepath.Join(t.TempDir(), "future.txt")
	_ = os.WriteFile(ext, []byte("x"), 0o644)
	_ = os.Chtimes(ext, ignoredT, ignoredT)
	_ = os.Symlink(ext, filepath.Join(dir, "link.txt"))

	if got := LastMtime(dir); got != newT.UnixMilli() {
		t.Fatalf("LastMtime = %d, want %d", got, newT.UnixMilli())
	}
}

func TestDescribe(t *testing.T) {
	if got := Describe(t.TempDir()); got != "" {
		t.Fatalf("empty dir Describe = %q", got)
	}

	// README with headings, badges, HTML, image, code fence, and >240-rune paragraph.
	d1 := t.TempDir()
	longPara := strings.Repeat("word ", 60) // 300 chars
	readme := "# Title\n\n[![badge](https://img.shields.io/a)](u)\n\n<p>html</p>\n\n![img](u)\n\n```sh\necho hi\n```\n\n" +
		"  First\n  line   " + longPara + "\n\nSecond paragraph.\n"
	_ = os.WriteFile(filepath.Join(d1, "README.md"), []byte(readme), 0o644)
	got := Describe(d1)
	if len([]rune(got)) != 240 || !strings.HasPrefix(got, "First line word word") {
		t.Fatalf("README Describe = %q (len=%d)", got, len([]rune(got)))
	}

	// Fallback to CLAUDE.md
	d2 := t.TempDir()
	_ = os.WriteFile(filepath.Join(d2, "CLAUDE.md"), []byte("# Claude\n\nProject conventions.\n"), 0o644)
	if got := Describe(d2); got != "Project conventions." {
		t.Fatalf("CLAUDE.md Describe = %q", got)
	}

	// Fallback to package.json
	d3 := t.TempDir()
	_ = os.WriteFile(filepath.Join(d3, "package.json"), []byte(`{"description":"pkg desc"}`), 0o644)
	if got := Describe(d3); got != "pkg desc" {
		t.Fatalf("package.json Describe = %q", got)
	}

	// Invalid package.json returns empty
	d4 := t.TempDir()
	_ = os.WriteFile(filepath.Join(d4, "package.json"), []byte(`{bad`), 0o644)
	if got := Describe(d4); got != "" {
		t.Fatalf("bad package.json Describe = %q", got)
	}
}

func TestDetectStack(t *testing.T) {
	cases := []struct {
		name  string
		files []string
		want  []string
	}{
		{"empty", nil, []string{}},
		{"bun lock", []string{"package.json", "bun.lock"}, []string{"bun"}},
		{"bun lockb", []string{"package.json", "bun.lockb"}, []string{"bun"}},
		{"node with index.html", []string{"package.json", "index.html"}, []string{"node"}},
		{"static only", []string{"index.html"}, []string{"static"}},
		{"go", []string{"go.mod"}, []string{"go"}},
		{"android kts", []string{"app/build.gradle.kts"}, []string{"android"}},
		{"python", []string{"pyproject.toml"}, []string{"python"}},
		{"cloudflare+firebase+rust+cpp", []string{"wrangler.toml", "firebase.json", "Cargo.toml", "CMakeLists.txt"}, []string{"cloudflare", "firebase", "rust", "c++"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			for _, f := range tc.files {
				p := filepath.Join(dir, f)
				_ = os.MkdirAll(filepath.Dir(p), 0o755)
				_ = os.WriteFile(p, []byte(""), 0o644)
			}
			if got := DetectStack(dir); !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("DetectStack = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestStructureMapEdgeCases(t *testing.T) {
	if got := StructureMap(t.TempDir()); got != "" {
		t.Fatalf("empty StructureMap = %q", got)
	}

	// Rust, Kotlin, Java, test filtering, >8 symbols cap, >40 files cap, and entry sorting.
	dir := t.TempDir()
	w := func(rel, body string) {
		p := filepath.Join(dir, rel)
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		_ = os.WriteFile(p, []byte(body), 0o644)
	}
	w("lib.rs", "pub fn alpha() {}\npub struct Bag {}\nfn hidden() {}\n")
	w("MainActivity.kt", "class MainActivity {}\nfun onCreate() {}\n")
	w("Helper.java", "public class Helper {}\n")
	w("a.test.ts", "function ignored() {}\n")
	w("a.spec.js", "function ignored() {}\n")
	w("test_a.py", "def ignored(): pass\n")

	// File with 10 functions -> capped at 8 symbols.
	var tenFuncs strings.Builder
	for i := 1; i <= 10; i++ {
		fmt.Fprintf(&tenFuncs, "func F%d() {}\n", i)
	}
	w("many.go", tenFuncs.String())

	// Add 40 more code files so total exceeds mapMaxFiles (40).
	for i := 1; i <= 40; i++ {
		w(fmt.Sprintf("pkg/f%02d.go", i), fmt.Sprintf("package pkg\nfunc P%d() {}\n", i))
	}

	m := StructureMap(dir)
	for _, want := range []string{
		"- MainActivity.kt (entry): MainActivity, onCreate",
		"- lib.rs: alpha, Bag, hidden",
		"- Helper.java: Helper",
		"- many.go: F1, F2, F3, F4, F5, F6, F7, F8\n",
		"(+4 more code files)",
	} {
		if !strings.Contains(m, want) {
			t.Errorf("missing %q in:\n%s", want, m)
		}
	}
	if strings.Contains(m, "F9") || strings.Contains(m, "ignored") {
		t.Errorf("cap or test filter failed:\n%s", m)
	}

	// Git-tracked mode respects .gitignore.
	gdir := t.TempDir()
	sh(gdir, "git", "init", "-q")
	_ = os.WriteFile(filepath.Join(gdir, ".gitignore"), []byte("ignored.go\n"), 0o644)
	_ = os.WriteFile(filepath.Join(gdir, "kept.go"), []byte("package main\nfunc Kept() {}\n"), 0o644)
	_ = os.WriteFile(filepath.Join(gdir, "ignored.go"), []byte("package main\nfunc Secret() {}\n"), 0o644)
	gm := StructureMap(gdir)
	if !strings.Contains(gm, "kept.go: Kept") || strings.Contains(gm, "ignored.go") {
		t.Fatalf("git StructureMap failed:\n%s", gm)
	}
}
