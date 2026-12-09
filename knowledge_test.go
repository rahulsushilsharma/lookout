package main

import (
	"os"
	"path/filepath"
	"reflect"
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
	l := openLookout(dir).Read(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC))
	if l.Direction != "Ship v1" || len(l.Open) != 1 || l.Done7 != 1 || !reflect.DeepEqual(l.Stale, []int{1}) {
		t.Fatalf("look = %+v", l)
	}
	if openLookout(t.TempDir()).Read(time.Now()) != nil {
		t.Fatal("look without .lookout/")
	}
}
