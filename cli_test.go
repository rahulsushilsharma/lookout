package main

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestCLIFlow(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "alpha")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 8, 14, 2, 0, 0, time.UTC)
	run := func(cwd, stdin, agent, cmd string, args ...string) (string, error) {
		var out bytes.Buffer
		err := runCLI(cliEnv{
			root:        root,
			trustedRoot: root,
			cwd:         cwd,
			user:        "tester",
			agent:       agent,
			now:         func() time.Time { return now },
			in:          strings.NewReader(stdin),
			out:         &out,
		}, cmd, args)
		return out.String(), err
	}

	if _, err := run(dir, "n\n", "", "init"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "CLAUDE.md")); err == nil {
		t.Fatal("CLAUDE.md written without consent")
	}

	// concurrent adds must get distinct IDs
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = run(dir, "", "", "task", "add", "job", "#x")
		}()
	}
	wg.Wait()
	read := func(n string) string { b, _ := os.ReadFile(filepath.Join(dir, ".lookout", n)); return string(b) }
	f := ParseTasks(read("tasks.md"))
	if f.MaxID() != 20 || len(f.Section("Open").Tasks) != 20 {
		t.Fatalf("lost or duplicate IDs:\n%s", read("tasks.md"))
	}
	if _, err := run(dir, "", "", "task", "start", "T3", "@claude"); err != nil {
		t.Fatal(err)
	}
	if _, err := run(dir, "", "", "task", "done", "3"); err != nil {
		t.Fatal(err)
	}
	// LOOKOUT_AGENT should be used as fallback agent when task has no @owner.
	if _, err := run(dir, "", "agy", "task", "add", "agent job"); err != nil {
		t.Fatal(err)
	}
	if _, err := run(dir, "", "agy", "task", "start", "T21"); err != nil {
		t.Fatal(err)
	}

	f = ParseTasks(read("tasks.md"))
	if d := f.Section("Done").Tasks; len(d) != 1 || d[0].Owner != "claude" || d[0].Date != "2026-12-08" || !d[0].Done {
		t.Fatalf("done = %+v", d)
	}
	if got := read("log.md"); !strings.Contains(got, "2026-12-08 14:02 @claude T3 done: job\n") || !strings.Contains(got, "2026-12-08 14:02 @agy T21 started: agent job\n") {
		t.Fatalf("log:\n%s", got)
	}
	if _, err := run(dir, "", "", "task", "done", "T99"); err == nil {
		t.Fatal("missing task accepted")
	}
	b, err := run(root, "", "", "brief", "alpha")
	if err != nil || !strings.Contains(b, "## Tasks: Open") || strings.Contains(b, "## Tasks: Done") {
		t.Fatalf("brief err=%v\n%s", err, b)
	}
}

func TestBriefCap(t *testing.T) {
	dir := t.TempDir()
	var out bytes.Buffer
	env := cliEnv{cwd: dir, user: "tester", now: time.Now, in: strings.NewReader(""), out: &out}
	if err := runCLI(env, "init", nil); err != nil {
		t.Fatal(err)
	}
	big := strings.Repeat("a fact line\n", 2000)
	_ = os.WriteFile(filepath.Join(dir, ".lookout", "memory.md"), []byte(big), 0o644)
	_ = runCLI(env, "task", []string{"add", "keep me"})
	_ = runCLI(env, "task", []string{"start", "1", "@claude"})

	out.Reset()
	if err := runCLI(env, "brief", nil); err != nil {
		t.Fatal(err)
	}
	b := out.String()
	if len(b) > briefCap+200 || !strings.Contains(b, "--full") ||
		!strings.Contains(b, "T1 keep me") || !strings.Contains(b, "started: keep me") || !strings.Contains(b, "Not set yet") {
		t.Fatalf("cap wrong: %d bytes\n%s", len(b), b)
	}

	out.Reset()
	if err := runCLI(env, "brief", []string{"--full"}); err != nil {
		t.Fatal(err)
	}
	if out.Len() < len(big) {
		t.Fatal("--full truncated")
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

func TestStopNudge(t *testing.T) {
	dir := t.TempDir()
	store := openLookout(dir)
	if _, err := store.Init(); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command("git", "-C", dir, "init", "-q").CombinedOutput(); err != nil {
		t.Skip("git unavailable:", string(out))
	}
	run := func(stdin string) string {
		var out bytes.Buffer
		if err := hook(cliEnv{cwd: dir, in: strings.NewReader(stdin), out: &out, now: time.Now}, "stop"); err != nil {
			t.Fatal(err)
		}
		return out.String()
	}
	if got := run(`{}`); got != "" {
		t.Fatalf("only .lookout/ changes: want silence, got %q", got)
	}
	os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main\n"), 0o644)
	if got := run(`{}`); !strings.Contains(got, `"decision":"block"`) {
		t.Fatalf("dirty, nothing in Doing: want block, got %q", got)
	}
	if got := run(`{"stop_hook_active":true}`); got != "" {
		t.Fatalf("second stop: want silence, got %q", got)
	}
	tk, _ := store.AddTask("work @claude")
	store.StartTask(tk.ID, "claude", "claude", time.Now())
	if got := run(`{}`); got != "" {
		t.Fatalf("task in Doing: want silence, got %q", got)
	}
}
