package cli

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/knowledge"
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
		err := Run(Env{
			Root:        root,
			TrustedRoot: root,
			Cwd:         cwd,
			User:        "tester",
			Agent:       agent,
			Now:         func() time.Time { return now },
			In:          strings.NewReader(stdin),
			Out:         &out,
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
	f := knowledge.ParseTasks(read("tasks.md"))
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

	f = knowledge.ParseTasks(read("tasks.md"))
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
	env := Env{Cwd: dir, User: "tester", Now: time.Now, In: strings.NewReader(""), Out: &out}
	if err := Run(env, "init", nil); err != nil {
		t.Fatal(err)
	}
	big := strings.Repeat("a fact line\n", 2000)
	_ = os.WriteFile(filepath.Join(dir, ".lookout", "memory.md"), []byte(big), 0o644)
	_ = Run(env, "task", []string{"add", "keep me"})
	_ = Run(env, "task", []string{"start", "1", "@claude"})

	out.Reset()
	if err := Run(env, "brief", nil); err != nil {
		t.Fatal(err)
	}
	b := out.String()
	if len(b) > knowledge.BriefCap+200 || !strings.Contains(b, "--full") ||
		!strings.Contains(b, "T1 keep me") || !strings.Contains(b, "started: keep me") || !strings.Contains(b, "Not set yet") {
		t.Fatalf("cap wrong: %d bytes\n%s", len(b), b)
	}

	out.Reset()
	if err := Run(env, "brief", []string{"--full"}); err != nil {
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
	if err := hook(Env{TrustedRoot: root, Cwd: outside, Out: &out, Now: time.Now}, []string{"start"}); err != nil || out.Len() != 0 {
		t.Fatalf("outside root leaked brief: err=%v out=%q", err, out.String())
	}

	// Inside trustedRoot: hook start emits brief.
	out.Reset()
	if err := hook(Env{TrustedRoot: root, Cwd: inside, Out: &out, Now: time.Now}, []string{"start"}); err != nil || !strings.Contains(out.String(), "secret-dir") {
		t.Fatalf("inside root failed: err=%v out=%q", err, out.String())
	}
}

func TestStopNudge(t *testing.T) {
	dir := t.TempDir()
	store := knowledge.Open(dir)
	if _, err := store.Init(); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command("git", "-C", dir, "init", "-q").CombinedOutput(); err != nil {
		t.Skip("git unavailable:", string(out))
	}
	run := func(stdin string, args ...string) string {
		var out bytes.Buffer
		if err := hook(Env{Cwd: dir, In: strings.NewReader(stdin), Out: &out, Now: time.Now}, append([]string{"stop"}, args...)); err != nil {
			t.Fatal(err)
		}
		return out.String()
	}
	if got := run(`{}`); got != "" {
		t.Fatalf("only .lookout/ changes: want silence, got %q", got)
	}
	if err := os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := run(`{}`); !strings.Contains(got, `"decision":"block"`) {
		t.Fatalf("dirty, nothing in Doing: want block, got %q", got)
	}
	if got := run(`{"stop_hook_active":true}`); got != "" {
		t.Fatalf("second stop: want silence, got %q", got)
	}
	jsonDir, _ := json.Marshal(dir) // Windows paths need their backslashes escaped
	agy := `{"hookEventName":"Stop","cwd":` + string(jsonDir) + `}`
	if got := run(agy); !strings.Contains(got, `"decision":"continue"`) {
		t.Fatalf("agy detected from stdin: want continue, got %q", got)
	}
	if got := run(`{"hookEventName":"Stop","continuationActive":true}`); got != "" {
		t.Fatalf("agy continuation: want silence, got %q", got)
	}
	if got := run(`{}`, "-for", "text"); !strings.HasPrefix(got, "lookout: this repo") {
		t.Fatalf("text format: want plain reason, got %q", got)
	}
	if got := run(`{}`, "-for", "codex"); !strings.Contains(got, `"decision":"block"`) {
		t.Fatalf("codex format: want block, got %q", got)
	}
	// cwd from stdin wins over the process cwd (agy runs hooks from the hooks.json folder).
	var out bytes.Buffer
	if err := hook(Env{Cwd: t.TempDir(), In: strings.NewReader(agy), Out: &out}, []string{"stop"}); err != nil || !strings.Contains(out.String(), "continue") {
		t.Fatalf("stdin cwd: err=%v out=%q", err, out.String())
	}
	out.Reset()
	if err := hook(Env{Cwd: t.TempDir(), In: strings.NewReader(`{"hookEventName":"SessionStart","cwd":` + string(jsonDir) + `}`), Out: &out}, []string{"start"}); err != nil {
		t.Fatal(err)
	}
	var start struct {
		InjectSteps []struct {
			SystemMessage struct{ SystemMessage string } `json:"systemMessage"`
		} `json:"injectSteps"`
	}
	if json.Unmarshal(out.Bytes(), &start) != nil || len(start.InjectSteps) != 1 || start.InjectSteps[0].SystemMessage.SystemMessage == "" {
		t.Fatalf("agy start: want injectSteps with brief, got %q", out.String())
	}
	if err := hook(Env{Cwd: dir, Out: &out}, []string{"stop", "-for", "bogus"}); err == nil {
		t.Fatal("unknown format should fail")
	}
	tk, _ := store.AddTask("work @claude")
	if _, err := store.StartTask(tk.ID, "claude", "claude", time.Now()); err != nil {
		t.Fatal(err)
	}
	if got := run(`{}`); got != "" {
		t.Fatalf("task in Doing: want silence, got %q", got)
	}
}

// With a transcript, only this session's own claim and its own changes count.
func TestStopNudgePerSession(t *testing.T) {
	dir := t.TempDir()
	store := knowledge.Open(dir)
	if _, err := store.Init(); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command("git", "-C", dir, "init", "-q").CombinedOutput(); err != nil {
		t.Skip("git unavailable:", string(out))
	}
	start := time.Now().Add(-time.Hour).Truncate(time.Second)
	file := filepath.Join(dir, "pkg", "main.go") // untracked folder: git lists only "pkg/"
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("package main\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	changedAt := func(at time.Time) {
		t.Helper()
		if err := os.Chtimes(file, at, at); err != nil {
			t.Fatal(err)
		}
	}
	transcript := filepath.Join(t.TempDir(), "s.jsonl")
	stop := func(claimed int) bool {
		t.Helper()
		body := fmt.Sprintf(`{"type":"user","timestamp":%q,"message":{"content":"hi"}}`+"\n", start.Format(time.RFC3339))
		if claimed > 0 {
			body += fmt.Sprintf(`{"type":"assistant","timestamp":%q,"message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"lookout task start %d @claude"}}]}}`+"\n", start.Format(time.RFC3339), claimed)
		}
		if err := os.WriteFile(transcript, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		in, _ := json.Marshal(map[string]string{"cwd": dir, "transcript_path": transcript})
		var out bytes.Buffer
		if err := hook(Env{Cwd: dir, In: bytes.NewReader(in), Out: &out, Now: time.Now}, []string{"stop"}); err != nil {
			t.Fatal(err)
		}
		return out.Len() > 0
	}
	for _, title := range []string{"forgotten @agy", "mine @claude"} {
		tk, err := store.AddTask(title)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.StartTask(tk.ID, "", "x", time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	changedAt(start.Add(time.Minute))
	if !stop(0) {
		t.Fatal("another agent's Doing task must not silence this session")
	}
	if stop(2) {
		t.Fatal("this session claimed T2: want silence")
	}
	if _, err := store.CompleteTask(2, "x", time.Now()); err != nil {
		t.Fatal(err)
	}
	if stop(2) {
		t.Fatal("this session finished T2: want silence")
	}
	if _, err := store.ReopenTask(2, "x", time.Now()); err != nil {
		t.Fatal(err)
	}
	if !stop(2) {
		t.Fatal("T2 went back to Open: want a reminder")
	}
	changedAt(start.Add(-time.Minute))
	if stop(0) {
		t.Fatal("changes older than the session are not its work: want silence")
	}
}

func TestInitClaudeMDAndIdempotency(t *testing.T) {
	root := t.TempDir()
	proj := filepath.Join(root, "alpha")
	if err := os.Mkdir(proj, 0o755); err != nil {
		t.Fatal(err)
	}

	// Answer "y" twice -> creates CLAUDE.md and AGENTS.md with claudeLine.
	var out bytes.Buffer
	if err := Run(Env{Root: root, Cwd: proj, In: strings.NewReader("y\ny\n"), Out: &out}, "init", nil); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "wrote  ") || !strings.Contains(out.String(), "added.") {
		t.Fatalf("first init out:\n%s", out.String())
	}
	cm, err := os.ReadFile(filepath.Join(proj, "CLAUDE.md"))
	if err != nil || !strings.Contains(string(cm), claudeLine) {
		t.Fatalf("CLAUDE.md = %q, err=%v", string(cm), err)
	}
	if am, err := os.ReadFile(filepath.Join(proj, "AGENTS.md")); err != nil || !strings.Contains(string(am), claudeLine) {
		t.Fatalf("AGENTS.md = %q, err=%v", string(am), err)
	}

	// Second init prints "kept" and does not re-prompt or duplicate claudeLine.
	out.Reset()
	if err := Run(Env{Root: root, Cwd: root, In: strings.NewReader(""), Out: &out}, "init", []string{"alpha"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "kept   ") || strings.Contains(out.String(), "[y/N]") {
		t.Fatalf("second init out:\n%s", out.String())
	}
	cm2, _ := os.ReadFile(filepath.Join(proj, "CLAUDE.md"))
	if strings.Count(string(cm2), claudeLine) != 1 {
		t.Fatalf("claudeLine duplicated:\n%s", string(cm2))
	}

	// Existing CLAUDE.md without trailing newline gets clean separator.
	proj2 := filepath.Join(root, "beta")
	_ = os.Mkdir(proj2, 0o755)
	_ = os.WriteFile(filepath.Join(proj2, "CLAUDE.md"), []byte("# Beta"), 0o644)
	out.Reset()
	if err := Run(Env{Root: root, Cwd: proj2, In: strings.NewReader("y\n"), Out: &out}, "init", nil); err != nil {
		t.Fatal(err)
	}
	cm3, _ := os.ReadFile(filepath.Join(proj2, "CLAUDE.md"))
	if string(cm3) != "# Beta\n"+claudeLine+"\n" {
		t.Fatalf("CLAUDE.md append = %q", string(cm3))
	}

	if err := Run(Env{Root: root, Cwd: root, In: strings.NewReader(""), Out: &out}, "init", []string{"nonexistent"}); err == nil {
		t.Fatal("init nonexistent should fail")
	}
}

func TestProjectDirWalkUpAndErrors(t *testing.T) {
	root := t.TempDir()
	proj := filepath.Join(root, "alpha")
	sub := filepath.Join(proj, "sub", "deep")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := knowledge.Open(proj).Init(); err != nil {
		t.Fatal(err)
	}

	// Walk-up from nested subdir resolves alpha/.lookout/ and uses User when Agent is empty.
	var out bytes.Buffer
	env := Env{Root: root, Cwd: sub, User: "alice", Out: &out}
	if err := Run(env, "task", []string{"add", "nested work"}); err != nil {
		t.Fatal(err)
	}
	if err := Run(env, "task", []string{"start", "1"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "started - [ ] T1 nested work") {
		t.Fatalf("nested task start out:\n%s", out.String())
	}
	logRaw, _ := os.ReadFile(filepath.Join(proj, ".lookout", "log.md"))
	if !strings.Contains(string(logRaw), "@alice T1 started: nested work") {
		t.Fatalf("log did not fall back to User:\n%s", string(logRaw))
	}

	// brief -full works from nested dir.
	out.Reset()
	if err := Run(env, "brief", []string{"-full"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "# Lookout brief: alpha") {
		t.Fatalf("nested brief out:\n%s", out.String())
	}

	// Error cases
	if err := Run(env, "brief", []string{"missing"}); err == nil {
		t.Fatal("brief missing project should fail")
	}
	if err := Run(Env{Root: root, Cwd: t.TempDir(), Out: &out}, "brief", nil); err == nil {
		t.Fatal("brief without .lookout/ should fail")
	}
	if err := Run(env, "task", []string{"add"}); err == nil {
		t.Fatal("task with <2 args should fail")
	}
	if err := Run(env, "task", []string{"start", "abc"}); err == nil {
		t.Fatal("bad task id in start should fail")
	}
	if err := Run(env, "task", []string{"done", "xyz"}); err == nil {
		t.Fatal("bad task id in done should fail")
	}
	if err := Run(env, "task", []string{"delete", "1"}); err == nil {
		t.Fatal("unknown task subcommand should fail")
	}
	if err := Run(env, "log", []string{"@bob", "T1", "found it"}); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(proj, ".lookout", "log.md")); !strings.Contains(string(b), "@bob T1 found it") {
		t.Fatalf("log = %s", b)
	}
	if err := Run(env, "log", nil); err == nil {
		t.Fatal("empty log text should fail")
	}
	if err := Run(env, "bogus", nil); err == nil {
		t.Fatal("unknown top-level command should fail")
	}
}

func TestHookEdgeCasesAndSymlinkEscape(t *testing.T) {
	// Dir without .lookout/ is silent and returns nil for both start and stop.
	noLookout := t.TempDir()
	var out bytes.Buffer
	if err := Run(Env{Cwd: noLookout, In: strings.NewReader("{}"), Out: &out}, "hook", []string{"start"}); err != nil || out.Len() != 0 {
		t.Fatalf("hook start without .lookout/: err=%v out=%q", err, out.String())
	}
	if err := Run(Env{Cwd: noLookout, In: strings.NewReader("{}"), Out: &out}, "hook", []string{"stop"}); err != nil || out.Len() != 0 {
		t.Fatalf("hook stop without .lookout/: err=%v out=%q", err, out.String())
	}

	// Unknown hook event inside .lookout/ dir returns error.
	withLookout := t.TempDir()
	if _, err := knowledge.Open(withLookout).Init(); err != nil {
		t.Fatal(err)
	}
	if err := Run(Env{Cwd: withLookout, Out: &out}, "hook", []string{"bogus"}); err == nil {
		t.Fatal("unknown hook event should fail")
	}

	// withinRoot checks
	if !withinRoot(withLookout, "") {
		t.Fatal("empty trustedRoot should allow all")
	}
	root := t.TempDir()
	outside := t.TempDir()
	link := filepath.Join(root, "escape")
	if err := os.Symlink(outside, link); err == nil {
		if withinRoot(link, root) {
			t.Fatal("symlink escaping trustedRoot should be rejected")
		}
	}
}
