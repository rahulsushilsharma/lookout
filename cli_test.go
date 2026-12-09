package main

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestCLIFlow(t *testing.T) {
	dir := t.TempDir()
	store := openLookout(dir)
	var out strings.Builder
	if err := initProject(dir, strings.NewReader("n\n"), &out); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "CLAUDE.md")); err == nil {
		t.Fatal("CLAUDE.md written without consent")
	}
	now := time.Date(2026, 12, 8, 14, 2, 0, 0, time.UTC)

	// concurrent adds must get distinct IDs
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); _, _ = taskCmd(store, "add", []string{"job", "#x"}, "tester", now) }()
	}
	wg.Wait()
	read := func(n string) string { b, _ := os.ReadFile(filepath.Join(dir, ".lookout", n)); return string(b) }
	f := ParseTasks(read("tasks.md"))
	if f.MaxID() != 20 || len(f.Section("Open").Tasks) != 20 {
		t.Fatalf("lost or duplicate IDs:\n%s", read("tasks.md"))
	}
	if _, err := taskCmd(store, "start", []string{"T3", "@claude"}, "tester", now); err != nil {
		t.Fatal(err)
	}
	if _, err := taskCmd(store, "done", []string{"3"}, "tester", now); err != nil {
		t.Fatal(err)
	}
	f = ParseTasks(read("tasks.md"))
	if d := f.Section("Done").Tasks; len(d) != 1 || d[0].Owner != "claude" || d[0].Date != "2026-12-08" || !d[0].Done {
		t.Fatalf("done = %+v", d)
	}
	if got := read("log.md"); !strings.Contains(got, "2026-12-08 14:02 @claude T3 done: job\n") {
		t.Fatalf("log:\n%s", got)
	}
	if _, err := taskCmd(store, "done", []string{"T99"}, "tester", now); err == nil {
		t.Fatal("missing task accepted")
	}
	b, err := store.Brief(false)
	if err != nil || !strings.Contains(b, "## Tasks: Open") || strings.Contains(b, "## Tasks: Done") {
		t.Fatalf("brief err=%v\n%s", err, b)
	}
}

func TestBriefCap(t *testing.T) {
	dir := t.TempDir()
	store := openLookout(dir)
	_ = initProject(dir, strings.NewReader(""), &strings.Builder{})
	big := strings.Repeat("a fact line\n", 2000)
	_ = os.WriteFile(filepath.Join(dir, ".lookout", "memory.md"), []byte(big), 0o644)
	_, _ = taskCmd(store, "add", []string{"keep me"}, "tester", time.Now())
	_, _ = taskCmd(store, "start", []string{"1", "@claude"}, "tester", time.Now())
	if b, _ := store.Brief(false); len(b) > briefCap+200 || !strings.Contains(b, "--full") ||
		!strings.Contains(b, "T1 keep me") || !strings.Contains(b, "started: keep me") || !strings.Contains(b, "Not set yet") {
		t.Fatalf("cap wrong: %d bytes\n%s", len(b), b)
	}
	if b, _ := store.Brief(true); len(b) < len(big) {
		t.Fatal("--full truncated")
	}
}

func TestHookStop(t *testing.T) {
	dir := t.TempDir()
	sh(dir, "git", "init", "-q")
	store := openLookout(dir)
	_ = initProject(dir, strings.NewReader(""), &strings.Builder{})
	now := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	log := func() []LogEntry {
		b, _ := os.ReadFile(filepath.Join(dir, ".lookout", "log.md"))
		return ParseLog(string(b))
	}

	if _ = stopLog(store, "", now); len(log()) != 0 {
		t.Fatal("logged with only .lookout/ changes")
	}
	_ = os.WriteFile(filepath.Join(dir, "a.go"), nil, 0o644)
	_ = stopLog(store, "", now)
	_ = stopLog(store, "", now) // same state: no duplicate
	if l := log(); len(l) != 1 || l[0].Text != "changed: a.go" || l[0].Agent != "claude" {
		t.Fatalf("log = %+v", l)
	}
}

func TestHookTrustedRoot(t *testing.T) {
	root := t.TempDir()
	inside := filepath.Join(root, "app")
	outside := t.TempDir()
	for _, d := range []string{inside, outside} {
		_ = initProject(d, strings.NewReader(""), &strings.Builder{})
		_ = os.WriteFile(filepath.Join(d, ".lookout", "direction.md"), []byte("# Direction\nsecret-dir\n"), 0o644)
	}

	// Outside trustedRoot: hook start must be silent.
	var out strings.Builder
	if err := hook(cliEnv{trustedRoot: root, cwd: outside, out: &out, now: time.Now}, "start"); err != nil || out.Len() != 0 {
		t.Fatalf("outside root leaked brief: err=%v out=%q", err, out.String())
	}

	// Inside trustedRoot: hook start emits brief.
	out.Reset()
	if err := hook(cliEnv{trustedRoot: root, cwd: inside, out: &out, now: time.Now}, "start"); err != nil || !strings.Contains(out.String(), "secret-dir") {
		t.Fatalf("inside root failed: err=%v out=%q", err, out.String())
	}
}

func TestGitChangedFilesAndSummary(t *testing.T) {
	dir := t.TempDir()
	sh(dir, "git", "init", "-q")
	sh(dir, "git", "config", "user.email", "test@example.com")
	sh(dir, "git", "config", "user.name", "Tester")

	// Tracked file, committed, then modified in working tree (" M tracked.txt") + untracked file ("?? untracked.txt").
	_ = os.WriteFile(filepath.Join(dir, "tracked.txt"), []byte("v1\n"), 0o644)
	sh(dir, "git", "add", "tracked.txt")
	sh(dir, "git", "commit", "-q", "-m", "initial")

	_ = os.WriteFile(filepath.Join(dir, "tracked.txt"), []byte("v2\n"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "untracked.txt"), []byte("new\n"), 0o644)

	got := gitChangedFiles(dir)
	want := []string{"tracked.txt", "untracked.txt"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("gitChangedFiles = %v, want %v", got, want)
	}

	sum := gitBriefSummary(dir)
	if !strings.Contains(sum, "## Git\nbranch: ") || !strings.Contains(sum, "(2 uncommitted)") || !strings.Contains(sum, "initial") {
		t.Fatalf("gitBriefSummary unexpected:\n%s", sum)
	}
}
