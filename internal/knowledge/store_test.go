package knowledge

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

const canonTasks = `# Tasks

## Open
- [ ] T12 add brief command @claude #cli

## Doing
- [ ] T9 task parser @rahul

## Done
- [x] T3 scan git state 2026-12-07
`

func TestTasksRoundTrip(t *testing.T) {
	f := ParseTasks(canonTasks)
	if got := f.Format(); got != canonTasks {
		t.Fatalf("round trip changed file:\n%s", got)
	}
	if f.MaxID() != 12 {
		t.Fatalf("MaxID = %d", f.MaxID())
	}
	want := Task{ID: 12, Title: "add brief command", Owner: "claude", Labels: []string{"cli"}}
	if got := f.Section("open").Tasks[0]; !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v", got)
	}
	if d := f.Section("Done").Tasks[0]; !d.Done || d.Date != "2026-12-07" || d.Title != "scan git state" {
		t.Fatalf("done task %+v", d)
	}
}

func TestTasksHandEdited(t *testing.T) {
	src := "## open\n" +
		"some note about this list\n" +
		"* [ ] fix login #bug @ana   #urgent\n" +
		"  - sub-point kept\n" +
		"- [X] T4 shipped early\n" +
		"## Ideas\n" +
		"- [ ] T7 dark mode\n"
	f := ParseTasks(src)
	open := f.Section("Open")
	if open == nil || len(open.Tasks) != 2 || open.Lead[0] != "some note about this list" {
		t.Fatalf("open = %+v", open)
	}
	a := open.Tasks[0]
	if a.ID != 0 || a.Title != "fix login" || a.Owner != "ana" || !reflect.DeepEqual(a.Labels, []string{"bug", "urgent"}) {
		t.Fatalf("task %+v", a)
	}
	if !reflect.DeepEqual(a.Extra, []string{"  - sub-point kept"}) {
		t.Fatalf("extra %q", a.Extra)
	}
	if !open.Tasks[1].Done || f.MaxID() != 7 || f.Section("ideas") == nil {
		t.Fatalf("parsed %+v", f)
	}
	// canonical output is stable
	out := f.Format()
	if again := ParseTasks(out).Format(); again != out {
		t.Fatalf("not idempotent:\n%s\n---\n%s", out, again)
	}
}

func TestParseLog(t *testing.T) {
	got := ParseLog("# Log\n2026-12-08 14:02 @claude T9 parser handles empty sections\n- 2026-12-09 plain note\nrandom\n")
	want := []LogEntry{
		{Date: "2026-12-08", Time: "14:02", Agent: "claude", Task: 9, Text: "parser handles empty sections"},
		{Date: "2026-12-09", Text: "plain note"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v", got)
	}
}

func TestReadLook(t *testing.T) {
	dir := t.TempDir()
	lk := filepath.Join(dir, ".lookout")
	_ = os.Mkdir(lk, 0o755)
	_ = os.WriteFile(filepath.Join(lk, "direction.md"), []byte("# Direction\n## Goal\n(fill in)\nShip v1\n"), 0o644)
	_ = os.WriteFile(filepath.Join(lk, "tasks.md"), []byte("## Open\n- [ ] T5 a\n## Doing\n- [ ] T1 old @claude\n- [ ] T2 new @agy\n## Done\n- [x] T3 x 2026-12-07\n- [x] T4 y 2026-11-01\n"), 0o644)
	_ = os.WriteFile(filepath.Join(lk, "log.md"), []byte("2026-12-01 @claude T1 started: old\n2026-12-08 @agy T2 started: new\n"), 0o644)
	l := Open(dir).Read(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC))
	if l.Direction != "Ship v1" || len(l.Open) != 1 || len(l.Done) != 2 || l.Done7 != 1 {
		t.Fatalf("look = %+v", l)
	}
	if Open(t.TempDir()).Read(time.Now()) != nil {
		t.Fatal("look without .lookout/")
	}
}

func TestReopenTask(t *testing.T) {
	dir := t.TempDir()
	store := Open(dir)
	if _, err := store.Init(); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	added, err := store.AddTask("polish ui @claude #ui")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.CompleteTask(added.ID, "human", now); err != nil {
		t.Fatal(err)
	}
	reopened, err := store.ReopenTask(added.ID, "human", now)
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Done || reopened.Date != "" {
		t.Fatalf("reopened = %+v", reopened)
	}
	l := store.Read(now)
	if len(l.Open) != 1 || len(l.Done) != 0 || len(l.Log) != 2 || l.Log[1].Text != "reopened: polish ui" || l.Log[1].Agent != "human" {
		t.Fatalf("look after reopen = %+v", l)
	}
}

func TestSaveDoc(t *testing.T) {
	dir := t.TempDir()
	store := Open(dir)
	if err := store.SaveDoc("direction.md", "# Direction\n\nShip fast"); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveDoc("memory.md", "# Memory\n\n- note"); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"tasks.md", "../secret.md", "log.md"} {
		if err := store.SaveDoc(bad, "x"); err == nil {
			t.Fatalf("SaveDoc(%q) should fail", bad)
		}
	}
	l := store.Read(time.Now())
	if l.Direction != "Ship fast" || l.Memory != "# Memory\n\n- note" {
		t.Fatalf("saved docs = %+v", l)
	}
}

// The dashboard reads look.open and look.doing; a shared json tag silently drops both.
func TestLookJSON(t *testing.T) {
	b, _ := json.Marshal(Look{Open: []Task{{ID: 1}}, Doing: []Task{{ID: 2}}})
	var m map[string][]Task
	_ = json.Unmarshal(b, &m)
	if len(m["open"]) != 1 || len(m["doing"]) != 1 {
		t.Fatalf("Look JSON = %s", b)
	}
}

func TestInitIdempotent(t *testing.T) {
	dir := t.TempDir()
	store := Open(dir)

	first, err := store.Init()
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != len(starterFiles) {
		t.Fatalf("Init returned %d files, want %d", len(first), len(starterFiles))
	}
	for _, f := range first {
		if !f.Created {
			t.Fatalf("expected Created=true for %s", f.Path)
		}
	}

	custom := "# Direction\n\nCustom goal\n"
	if err := os.WriteFile(store.path("direction.md"), []byte(custom), 0o644); err != nil {
		t.Fatal(err)
	}

	second, err := store.Init()
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range second {
		if f.Created {
			t.Fatalf("expected Created=false on second Init for %s", f.Path)
		}
	}
	if got := store.readFile("direction.md"); got != strings.TrimSpace(custom) {
		t.Fatalf("Init overwrote existing file: %q", got)
	}
}

func TestTaskLifecycleAndErrors(t *testing.T) {
	if got := (Task{}).Line(); got != "- [ ]" {
		t.Fatalf("empty Task.Line() = %q", got)
	}

	uninit := Open(t.TempDir())
	if uninit.HasDoingTask() {
		t.Fatal("uninitialized store should not have Doing tasks")
	}
	if _, err := uninit.AddTask("orphan"); err == nil || !strings.Contains(err.Error(), "lookout init") {
		t.Fatalf("AddTask on uninitialized store: %v", err)
	}

	dir := t.TempDir()
	store := Open(dir)
	if _, err := store.Init(); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 10, 9, 30, 0, 0, time.UTC)

	if _, err := store.AddTask("@claude #bug"); err == nil {
		t.Fatal("expected error when task has no title")
	}

	added, err := store.AddTask("T99 real title #ci")
	if err != nil {
		t.Fatal(err)
	}
	if added.ID != 1 || added.Title != "real title" {
		t.Fatalf("added = %+v", added)
	}
	if store.HasDoingTask() {
		t.Fatal("HasDoingTask should be false with only Open task")
	}

	started, err := store.StartTask(added.ID, "@alice", "fallback", now)
	if err != nil {
		t.Fatal(err)
	}
	if started.Owner != "alice" || started.Done || started.Date != "" {
		t.Fatalf("started = %+v", started)
	}
	if !store.HasDoingTask() {
		t.Fatal("HasDoingTask should be true after StartTask")
	}

	// Empty owner falls back to fallbackAgent in log.
	t2, err := store.AddTask("second task")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.StartTask(t2.ID, "", "agy", now); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CompleteTask(t2.ID, "agy", now); err != nil {
		t.Fatal(err)
	}
	// Starting a Done task moves it back to Doing and clears Done/Date.
	restarted, err := store.StartTask(t2.ID, "", "agy", now)
	if err != nil {
		t.Fatal(err)
	}
	if restarted.Done || restarted.Date != "" {
		t.Fatalf("restarted Done task = %+v", restarted)
	}

	// Complete all doing tasks and verify HasDoingTask becomes false.
	if _, err := store.CompleteTask(added.ID, "fallback", now); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CompleteTask(t2.ID, "agy", now); err != nil {
		t.Fatal(err)
	}
	if store.HasDoingTask() {
		t.Fatal("HasDoingTask should be false after completing all tasks")
	}

	// Reopen with empty actor falls back to task owner.
	if _, err := store.ReopenTask(added.ID, "", now); err != nil {
		t.Fatal(err)
	}
	l := store.Read(now)
	if last := l.Log[len(l.Log)-1]; last.Agent != "alice" || last.Text != "reopened: real title" {
		t.Fatalf("reopen log = %+v", last)
	}

	// Missing task IDs fail cleanly.
	if _, err := store.StartTask(999, "", "agy", now); err == nil {
		t.Fatal("StartTask missing ID should fail")
	}
	if _, err := store.CompleteTask(999, "agy", now); err == nil {
		t.Fatal("CompleteTask missing ID should fail")
	}
	if _, err := store.ReopenTask(999, "human", now); err == nil {
		t.Fatal("ReopenTask missing ID should fail")
	}

	// Hand-edited tasks.md missing ## Doing and ## Done auto-creates those sections.
	if err := os.WriteFile(store.path("tasks.md"), []byte("# Tasks\n\n## Open\n- [ ] T5 solo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := store.StartTask(5, "@bob", "bob", now); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CompleteTask(5, "bob", now); err != nil {
		t.Fatal(err)
	}
	tf := ParseTasks(store.readFile("tasks.md"))
	if tf.Section("Doing") == nil || tf.Section("Done") == nil || len(tf.Section("Done").Tasks) != 1 {
		t.Fatalf("missing auto-created sections:\n%s", store.readFile("tasks.md"))
	}
}

func TestLogAndAppendLog(t *testing.T) {
	dir := t.TempDir()
	store := Open(dir)
	if _, err := store.Init(); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 11, 8, 5, 0, 0, time.UTC)

	for _, blank := range []string{"", "   \t\n"} {
		if err := store.Log("human", 1, blank, now); !errors.Is(err, ErrLogTextRequired) {
			t.Fatalf("Log(%q) = %v, want ErrLogTextRequired", blank, err)
		}
	}

	if err := store.Log("claude", 4, "checked edge cases", now); err != nil {
		t.Fatal(err)
	}
	if err := store.Log("", 0, "general note", now); err != nil {
		t.Fatal(err)
	}

	// Missing trailing newline in log.md must get a newline inserted before appending.
	if err := os.WriteFile(store.path("log.md"), []byte("# Log\n\n2026-12-10 @dev initial"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := store.Log("dev", 0, "second line", now); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(store.path("log.md"))
	if err != nil {
		t.Fatal(err)
	}
	want := "# Log\n\n2026-12-10 @dev initial\n2026-12-11 08:05 @dev second line\n"
	if string(raw) != want {
		t.Fatalf("log.md:\ngot:\n%q\nwant:\n%q", string(raw), want)
	}
}

func TestBriefContentAndTrimming(t *testing.T) {
	if _, err := Open(t.TempDir()).Brief(false); err == nil || !strings.Contains(err.Error(), "lookout init") {
		t.Fatalf("Brief without .lookout/: %v", err)
	}

	if !unfilled(starterFiles[0].body) || !unfilled(starterFiles[2].body) {
		t.Fatal("starter direction.md and memory.md should be unfilled")
	}
	if unfilled("# Direction\nShip tests\n") {
		t.Fatal("filled direction.md reported unfilled")
	}

	dir := t.TempDir()
	store := Open(dir)
	if _, err := store.Init(); err != nil {
		t.Fatal(err)
	}

	// Unfilled starter files emit "Not set yet." and omit memory.
	b, err := store.Brief(false)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(b, "Not set yet.") || !strings.Contains(b, "Workflow: claim before working") || strings.Contains(b, "# Memory") {
		t.Fatalf("starter brief unexpected:\n%s", b)
	}

	// Populate direction, memory, tasks (Doing, Open, Done), and 15 log entries.
	if err := store.SaveDoc("direction.md", "# Direction\n\nBuild fast tests."); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveDoc("memory.md", "# Memory\n\n- Keep locks in place."); err != nil {
		t.Fatal(err)
	}
	t1, _ := store.AddTask("doing item @claude")
	_, _ = store.StartTask(t1.ID, "claude", "claude", time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC))
	_, _ = store.AddTask("open item @agy")
	t3, _ := store.AddTask("done item")
	_, _ = store.CompleteTask(t3.ID, "dev", time.Date(2026, 12, 1, 11, 0, 0, 0, time.UTC))

	// Rewrite log.md with 15 distinct entries so we verify newest-10 ordering.
	var logBuf strings.Builder
	logBuf.WriteString("# Log\n\n")
	for i := 1; i <= 15; i++ {
		fmt.Fprintf(&logBuf, "2026-12-%02d 10:00 @dev entry-%02d\n", i, i)
	}
	if err := os.WriteFile(store.path("log.md"), []byte(logBuf.String()), 0o644); err != nil {
		t.Fatal(err)
	}

	b, err = store.Brief(false)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"Build fast tests.",
		"- Keep locks in place.",
		"## Tasks: Doing",
		"T1 doing item @claude",
		"## Tasks: Open",
		"T2 open item @agy",
		"## Recent log",
		"entry-15",
		"entry-06",
	} {
		if !strings.Contains(b, want) {
			t.Errorf("brief missing %q:\n%s", want, b)
		}
	}
	for _, unwanted := range []string{"done item", "entry-05", "entry-01"} {
		if strings.Contains(b, unwanted) {
			t.Errorf("brief should omit %q:\n%s", unwanted, b)
		}
	}
	if strings.Index(b, "entry-15") > strings.Index(b, "entry-06") {
		t.Fatalf("recent log not newest-first:\n%s", b)
	}

	// Over-cap trimming: huge memory (rank 1) gets trimmed while direction (rank 5) and Doing (rank 0) stay intact.
	bigMem := "# Memory\n\n" + strings.Repeat("- important convention line for trimming test\n", 400)
	if err := store.SaveDoc("memory.md", bigMem); err != nil {
		t.Fatal(err)
	}
	trimmed, err := store.Brief(false)
	if err != nil {
		t.Fatal(err)
	}
	if len(trimmed) > BriefCap+200 {
		t.Fatalf("trimmed brief exceeded cap: %d", len(trimmed))
	}
	if !strings.Contains(trimmed, "[trimmed: run `lookout brief --full`]") ||
		!strings.Contains(trimmed, "T1 doing item @claude") ||
		!strings.Contains(trimmed, "Build fast tests.") {
		t.Fatalf("trimmed brief missing expected sections:\n%s", trimmed)
	}
	full, err := store.Brief(true)
	if err != nil {
		t.Fatal(err)
	}
	if len(full) <= len(bigMem) {
		t.Fatalf("Brief(true) was truncated: %d <= %d", len(full), len(bigMem))
	}
}

func git(t *testing.T, dir string, args ...string) {
	t.Helper()
	args = append([]string{"-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"}, args...)
	if out, err := exec.Command("git", args...).CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}

// A repo whose branches track their own tasks.md gets one list that no checkout can change.
func TestSharedTaskListAcrossBranchesAndWorktrees(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git unavailable")
	}
	base := t.TempDir()
	dir := filepath.Join(base, "app")
	lk := filepath.Join(dir, DirName)
	if err := os.MkdirAll(lk, 0o755); err != nil {
		t.Fatal(err)
	}
	const tasks = "# Tasks\n\n## Open\n- [ ] T7 keep me\n\n## Doing\n\n## Done\n"
	for name, body := range map[string]string{"tasks.md": tasks, "log.md": "# Log\n\n2026-12-01 @a old line\n", "direction.md": "# Direction\nShip\n"} {
		if err := os.WriteFile(filepath.Join(lk, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	git(t, dir, "init", "-q", "-b", "main")
	git(t, dir, "add", "-A")
	git(t, dir, "commit", "-qm", "x")
	git(t, dir, "branch", "old")

	s := Open(dir)
	if s.path("tasks.md") != filepath.Join(lk, "tasks.md") {
		t.Fatalf("before init the old file is still the list, got %s", s.path("tasks.md"))
	}
	files, err := s.Init()
	if err != nil {
		t.Fatal(err)
	}
	moved := 0
	for _, f := range files {
		if f.From != "" {
			moved++
		}
	}
	shared := filepath.Join(dir, ".git", "lookout", "tasks.md")
	if b, _ := os.ReadFile(shared); moved != 2 || string(b) != tasks {
		t.Fatalf("moved %d files, shared tasks = %q", moved, b)
	}
	if _, err := os.Stat(filepath.Join(lk, "tasks.md")); !os.IsNotExist(err) {
		t.Fatalf("old tasks.md still there: %v", err)
	}
	if !strings.Contains(s.readFile("log.md"), "old line") || s.path("direction.md") != filepath.Join(lk, "direction.md") {
		t.Fatal("log lost or direction moved")
	}
	git(t, dir, "add", "-A")
	git(t, dir, "commit", "-qm", "move")

	now := time.Date(2026, 12, 28, 10, 0, 0, 0, time.UTC)
	if _, err := s.StartTask(7, "claude", "claude", now); err != nil {
		t.Fatal(err)
	}
	git(t, dir, "checkout", "-q", "old") // brings back its own tracked tasks.md
	if !s.Claimed(7) {
		t.Fatal("checking out an old branch changed the task list")
	}
	if _, err := s.Init(); err != nil || !s.Claimed(7) {
		t.Fatalf("init on the old branch replaced the shared list: %v", err)
	}
	if _, err := os.Stat(filepath.Join(lk, "tasks.md")); err != nil {
		t.Fatalf("init removed a file it did not move: %v", err)
	}

	tree := filepath.Join(base, "tree")
	git(t, dir, "worktree", "add", "-q", tree, "main")
	w := Open(tree)
	if _, err := w.CompleteTask(7, "claude", now); err != nil {
		t.Fatal(err)
	}
	if l := s.Read(now); len(l.Doing) != 0 || len(l.Done) != 1 || len(l.Log) != 3 {
		t.Fatalf("the main checkout does not see the worktree's change: %+v", l)
	}
}
