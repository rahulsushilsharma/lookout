package live

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func newTestLive(t *testing.T, root string, now time.Time) (*Live, string, string) {
	t.Helper()
	dir := t.TempDir()
	claudeDir := filepath.Join(dir, "claude")
	agyBrain := filepath.Join(dir, "agybrain")
	cfg := DefaultConfig(root, dir)
	cfg.ClaudeDir = claudeDir
	cfg.AgyBrain = agyBrain
	cfg.Now = func() time.Time { return now }
	return New(cfg), claudeDir, agyBrain
}

func TestLiveClaudeAndSubagents(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	l, claudeDir, _ := newTestLive(t, "/p", now)

	projDir := filepath.Join(claudeDir, "proj")
	subDir := filepath.Join(projDir, "x", "subagents")
	if err := os.MkdirAll(subDir, 0o755); err != nil {
		t.Fatal(err)
	}

	mainLines := strings.Join([]string{
		`{"type":"user","timestamp":"2026-01-01T11:00:00.000Z","cwd":"/p/app/src","message":{"content":"fix   the bug"}}`,
		`{"type":"assistant","timestamp":"2026-01-01T11:00:01.000Z","message":{"id":"m1","model":"claude-x","content":[{"type":"tool_use","name":"Edit","input":{"file_path":"/p/app/a.go"}}],"usage":{"input_tokens":3,"output_tokens":5,"cache_read_input_tokens":10,"cache_creation_input_tokens":2}}}`,
		`{"type":"assistant","timestamp":"2026-01-01T11:00:02.000Z","message":{"id":"m1","model":"claude-x","content":[{"type":"tool_use","name":"Read","input":{}}],"usage":{"input_tokens":3,"output_tokens":5,"cache_read_input_tokens":10,"cache_creation_input_tokens":2}}}`,
		`{"type":"assistant","timestamp":"2026-01-01T11:00:03.000Z","message":{"id":"m2","model":"claude-x","content":[],"usage":{"input_tokens":3,"output_tokens":5,"cache_read_input_tokens":10,"cache_creation_input_tokens":2}}}`,
		`not json`,
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(projDir, "x.jsonl"), []byte(mainLines), 0o600); err != nil {
		t.Fatal(err)
	}

	subLine := `{"type":"assistant","timestamp":"2026-01-01T11:00:04.000Z","cwd":"/p/app","message":{"id":"sm1","model":"claude-sub","content":[{"type":"text","text":"hi"}],"usage":{"input_tokens":10,"output_tokens":4,"cache_read_input_tokens":20,"cache_creation_input_tokens":5}}}` + "\n"
	if err := os.WriteFile(filepath.Join(subDir, "agent-1.jsonl"), []byte(subLine), 0o600); err != nil {
		t.Fatal(err)
	}

	changed, dirty := l.Poll()
	if len(changed) != 1 || len(dirty) != 1 || dirty[0] != "app" {
		t.Fatalf("Poll() = changed:%d dirty:%v", len(changed), dirty)
	}
	rec := l.Recent()
	if len(rec) != 1 {
		t.Fatalf("Recent() = %+v", rec)
	}
	s := rec[0]
	wantTokens := Tokens{In: 16, Out: 14, CacheRead: 40, CacheWrite: 9}
	if s.Project != "app" || s.Prompt != "fix the bug" || s.Model != "claude-x" || s.Tokens != wantTokens {
		t.Fatalf("session mismatch: %+v", s)
	}
	if len(s.Actions) != 3 {
		t.Fatalf("actions = %+v", s.Actions)
	}
	seenActions := map[string]bool{}
	for _, a := range s.Actions {
		seenActions[a.A] = true
	}
	for _, want := range []string{"Edit: /p/app/a.go", "Read: ", "↳ 💬 hi"} {
		if !seenActions[want] {
			t.Fatalf("missing action %q in %+v", want, s.Actions)
		}
	}
	if len(s.Files) != 1 || s.Files[0] != "app/a.go" {
		t.Fatalf("files = %+v", s.Files)
	}
}

func TestLiveAgyTranscriptAndProjectMapping(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	l, _, agyBrain := newTestLive(t, "/p", now)

	logDir := filepath.Join(agyBrain, "c1", ".system_generated", "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	transcript := strings.Join([]string{
		`{"type":"USER_INPUT","created_at":"2026-12-08T07:26:07Z","content":"<USER_REQUEST>\nfix   it\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>"}`,
		`{"type":"PLANNER_RESPONSE","created_at":"2026-12-08T07:26:08Z","tool_calls":[{"name":"edit_file","args":{"Path":"\"/p/app/a.go\""}},{"name":"update_steps","args":{"steps":"[{\"title\":\"one\",\"status\":\"done\"},{\"title\":\"two\",\"status\":\"todo\"}]"}}]}`,
		`{"type":"PLANNER_RESPONSE","created_at":"2026-12-08T07:26:09Z","model":"m1","input_tokens":100,"cache_read_tokens":50,"output_tokens":7,"content":"all   done"}`,
		`garbage`,
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(logDir, "transcript.jsonl"), []byte(transcript), 0o600); err != nil {
		t.Fatal(err)
	}

	changed, dirty := l.Poll()
	if len(changed) != 1 || len(dirty) != 1 || dirty[0] != "app" {
		t.Fatalf("Poll() = changed:%d dirty:%v", len(changed), dirty)
	}
	s := l.Recent()[0]
	if s.Prompt != "fix it" || len(s.Actions) != 3 || s.Actions[0].A != "edit_file: /p/app/a.go" ||
		s.Actions[1].A != "update_steps: two" || s.Actions[2].A != "💬 all done" ||
		s.Files[0] != "app/a.go" || s.Project != "app" || s.Model != "m1" ||
		s.Tokens != (Tokens{In: 100, CacheRead: 50, Out: 7}) {
		t.Fatalf("session = %+v", s)
	}

	// Root and external cwd mapping through Claude log lines.
	l2, claudeDir2, _ := newTestLive(t, "/p", now)
	projDir := filepath.Join(claudeDir2, "misc")
	_ = os.MkdirAll(projDir, 0o755)
	_ = os.WriteFile(filepath.Join(projDir, "r1.jsonl"), []byte(`{"type":"assistant","timestamp":"2026-12-08T10:00:00Z","cwd":"/p","message":{"content":[{"type":"text","text":"root"}]}}`+"\n"), 0o600)
	_ = os.WriteFile(filepath.Join(projDir, "r2.jsonl"), []byte(`{"type":"assistant","timestamp":"2026-12-08T10:01:00Z","cwd":"/elsewhere/z","message":{"content":[{"type":"text","text":"ext"}]}}`+"\n"), 0o600)
	l2.Poll()
	projects := map[string]bool{}
	for _, rs := range l2.Recent() {
		projects[rs.Project] = true
	}
	if !projects["(projects root)"] || !projects["z"] {
		t.Fatalf("project mapping = %+v", projects)
	}
	if got := clip(strings.Repeat("é", 5), 3); got != "ééé" {
		t.Error(got)
	}
}

func TestPollPublishesRecent(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	l, claudeDir, _ := newTestLive(t, "/p", now)
	projDir := filepath.Join(claudeDir, "proj")
	if err := os.MkdirAll(projDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// Empty initially: Recent returns non-nil empty slice.
	if got := l.Recent(); got == nil || len(got) != 0 {
		t.Fatalf("expected non-nil empty slice, got %#v", got)
	}

	writeSess := func(id, ts string) {
		line := `{"type":"assistant","timestamp":"` + ts + `","cwd":"/p/app","message":{"id":"m1","content":[{"type":"text","text":"hi"}]}}` + "\n"
		if err := os.WriteFile(filepath.Join(projDir, id+".jsonl"), []byte(line), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	writeSess("older", "2026-12-08T10:00:00Z")
	writeSess("newer", "2026-12-08T11:30:00Z")
	// Older than 24h: file mtime is recent so readNew reads it, but entry timestamp is >24h old.
	writeSess("stale", "2026-12-06T10:00:00Z")

	changed, dirty := l.Poll()
	if len(changed) != 3 || len(dirty) != 1 || dirty[0] != "app" {
		t.Fatalf("Poll() = changed:%d dirty:%v", len(changed), dirty)
	}
	rec := l.Recent()
	if len(rec) != 2 || rec[0].ID != "newer" || rec[1].ID != "older" {
		t.Fatalf("Recent() = %+v", rec)
	}
	// Mutating returned slice does not mutate internal state.
	rec[0].Actions[0].A = "mutated"
	if l.Recent()[0].Actions[0].A == "mutated" {
		t.Fatal("Recent() did not deep-copy Actions")
	}
}

func TestFileTailerIncrementalAndTruncation(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	ft := fileTailer{files: map[string]*tail{}, now: func() time.Time { return now }}
	f := filepath.Join(t.TempDir(), "s.jsonl")

	if got := ft.readNew(f); got != nil {
		t.Fatalf("missing file readNew = %v, want nil", got)
	}

	// Write 1 complete line + 1 partial line (no trailing newline).
	if err := os.WriteFile(f, []byte("line1\npart"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := ft.readNew(f); len(got) != 1 || got[0] != "line1" {
		t.Fatalf("first readNew = %v, want [line1]", got)
	}

	// Append rest of line2 + newline.
	fh, err := os.OpenFile(f, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = fh.WriteString("2\n")
	fh.Close()
	if got := ft.readNew(f); len(got) != 1 || got[0] != "part2" {
		t.Fatalf("second readNew = %v, want [part2]", got)
	}

	// No new bytes -> nil.
	if got := ft.readNew(f); got != nil {
		t.Fatalf("unchanged readNew = %v, want nil", got)
	}

	// Truncate and write shorter content -> resets offset and reads line3.
	if err := os.WriteFile(f, []byte("l3\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := ft.readNew(f); len(got) != 1 || got[0] != "l3" {
		t.Fatalf("truncated readNew = %v, want [l3]", got)
	}

	// File >24h old on first sight starts at EOF; only newly appended lines are returned.
	oldFile := filepath.Join(t.TempDir(), "old.jsonl")
	_ = os.WriteFile(oldFile, []byte("old1\nold2\n"), 0o600)
	oldTS := now.Add(-48 * time.Hour)
	_ = os.Chtimes(oldFile, oldTS, oldTS)
	if got := ft.readNew(oldFile); got != nil {
		t.Fatalf("old file first sight = %v, want nil", got)
	}
	fh2, _ := os.OpenFile(oldFile, os.O_APPEND|os.O_WRONLY, 0o600)
	_, _ = fh2.WriteString("fresh\n")
	fh2.Close()
	if got := ft.readNew(oldFile); len(got) != 1 || got[0] != "fresh" {
		t.Fatalf("old file append = %v, want [fresh]", got)
	}
}

func TestClaudeLineEdgeCasesAndCaps(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	l, _, _ := newTestLive(t, "/p", now)
	s := l.sess("claude", "c1")
	b := &pollBatch{changed: map[string]bool{}, dirtyProjects: map[string]bool{}}

	// Array user content sets Prompt; meta/tag/toolUseResult lines do not overwrite it.
	l.claudeLine(b, s, `{"type":"user","timestamp":"2026-12-08T11:00:00Z","cwd":"/p/app","message":{"content":[{"type":"text","text":"arr prompt"}]}}`)
	l.claudeLine(b, s, `{"type":"user","timestamp":"2026-12-08T11:00:01Z","isMeta":true,"message":{"content":"meta"}}`)
	l.claudeLine(b, s, `{"type":"user","timestamp":"2026-12-08T11:00:02Z","message":{"content":"<command-name>x</command-name>"}}`)
	l.claudeLine(b, s, `{"type":"user","timestamp":"2026-12-08T11:00:03Z","toolUseResult":{"ok":true},"message":{"content":"tool res"}}`)
	if s.Prompt != "arr prompt" {
		t.Fatalf("Prompt = %q, want arr prompt", s.Prompt)
	}

	// Synthetic model ignored; >15 actions capped at 15; >10 edited files capped at 10 with MRU order.
	l.claudeLine(b, s, `{"type":"assistant","timestamp":"2026-12-08T11:00:04Z","message":{"id":"m0","model":"<synthetic>","content":[]}}`)
	if s.Model != "" {
		t.Fatalf("synthetic model recorded: %q", s.Model)
	}
	for i := 1; i <= 18; i++ {
		line := fmt.Sprintf(`{"type":"assistant","timestamp":"2026-12-08T11:00:%02dZ","message":{"id":"m%d","model":"claude-sonnet","content":[{"type":"tool_use","name":"Edit","input":{"file_path":"/p/app/f%d.go"}}]}}`, i, i, i)
		l.claudeLine(b, s, line)
	}
	if len(s.Actions) != maxActions {
		t.Fatalf("len(Actions) = %d, want %d", len(s.Actions), maxActions)
	}
	if s.Actions[len(s.Actions)-1].A != "Edit: /p/app/f18.go" {
		t.Fatalf("last action = %+v", s.Actions[len(s.Actions)-1])
	}
	if len(s.Files) != 10 || s.Files[0] != "app/f18.go" {
		t.Fatalf("Files = %v", s.Files)
	}

	if got := toolText("Bash", map[string]any{"command": "go test ./..."}); got != "Bash: go test ./..." {
		t.Fatalf("toolText = %q", got)
	}
	if got := toolText("Custom", map[string]any{}); got != "Custom: " {
		t.Fatalf("toolText empty = %q", got)
	}
}

func TestAgyArgsAndWriteTools(t *testing.T) {
	if got := agyArgs("plan_tool", map[string]any{"plan": "step 1"}); got != "plan_tool: step 1" {
		t.Fatalf("agyArgs plan = %q", got)
	}
	gotAllDone := agyArgs("update_steps", map[string]any{
		"steps": []any{
			map[string]any{"title": "one", "status": "done"},
			map[string]any{"title": "two", "status": "done"},
		},
	})
	if gotAllDone != "update_steps: two" {
		t.Fatalf("agyArgs all done = %q", gotAllDone)
	}

	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	l, _, _ := newTestLive(t, "/p", now)
	s := l.sess("agy", "a1")
	l.agyTool(s, now.UnixMilli(), "write_file", map[string]any{"TargetFile": "/p/app/w.go"})
	l.agyTool(s, now.UnixMilli(), "replace_file_content", map[string]any{"AbsolutePath": "/p/app/r.go"})
	if len(s.Files) != 2 || s.Files[0] != "app/r.go" || s.Files[1] != "app/w.go" {
		t.Fatalf("agyTool files = %v", s.Files)
	}
}

func TestConcurrentPollRecent(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	l, claudeDir, _ := newTestLive(t, "/p", now)

	projDir := filepath.Join(claudeDir, "proj")
	_ = os.MkdirAll(projDir, 0o755)
	_ = os.WriteFile(filepath.Join(projDir, "s1.jsonl"), []byte(`{"type":"assistant","timestamp":"2026-12-08T11:55:00Z","cwd":"/p/app","message":{"id":"m1","content":[{"type":"text","text":"ok"}]}}`+"\n"), 0o600)

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			l.Poll()
		}()
		go func() {
			defer wg.Done()
			_ = l.Recent()
		}()
	}
	wg.Wait()
	if rec := l.Recent(); len(rec) != 1 || rec[0].ID != "s1" {
		t.Fatalf("concurrent Recent = %+v", rec)
	}
}

func TestSubagentRecords(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	l, claudeDir, _ := newTestLive(t, "/p", now)
	projDir := filepath.Join(claudeDir, "proj")
	subDir := filepath.Join(projDir, "x", "subagents")
	if err := os.MkdirAll(subDir, 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(name, body string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(subDir, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	appendTo := func(name, body string) {
		t.Helper()
		f, err := os.OpenFile(filepath.Join(subDir, name), os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		if _, err := f.WriteString(body); err != nil {
			t.Fatal(err)
		}
	}
	main := `{"type":"user","timestamp":"2026-01-01T11:00:00.000Z","cwd":"/p/app","message":{"content":"go"}}` + "\n"
	if err := os.WriteFile(filepath.Join(projDir, "x.jsonl"), []byte(main), 0o600); err != nil {
		t.Fatal(err)
	}
	line := func(ts, id, tool string) string {
		return `{"type":"assistant","timestamp":"2026-01-01T11:00:0` + ts + `.000Z","message":{"id":"` + id + `","model":"claude-haiku","content":[{"type":"tool_use","name":"` + tool + `","input":{}}],"usage":{"input_tokens":1,"output_tokens":2,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}}` + "\n"
	}
	// a: finished, with meta. b: no meta file, and its message m2 is split across two polls.
	write("agent-a.jsonl", line("1", "m1", "Read")+line("2", "m1", "Grep"))
	write("agent-a.meta.json", `{"agentType":"Explore","description":"find  the thing","model":"haiku","finished":false}`)
	write("agent-b.jsonl", line("3", "m2", "Edit"))
	l.Poll()
	appendTo("agent-b.jsonl", line("4", "m2", "Write"))
	write("agent-a.meta.json", `{"agentType":"Explore","description":"find  the thing","model":"haiku","finished":true}`)
	if changed, _ := l.Poll(); len(changed) != 1 {
		t.Fatalf("second poll changed = %d", len(changed))
	}

	s := l.Recent()[0]
	if len(s.Subs) != 2 {
		t.Fatalf("subs = %+v", s.Subs)
	}
	a, b := s.Subs[0], s.Subs[1]
	if a.ID != "agent-a" || a.Type != "Explore" || a.Desc != "find the thing" || !a.Done || a.Act != "Grep: " || a.Model != "claude-haiku" {
		t.Fatalf("sub a = %+v", a)
	}
	if a.Start != now.Add(-time.Hour+time.Second).UnixMilli() || a.Last != now.Add(-time.Hour+2*time.Second).UnixMilli() {
		t.Fatalf("sub a times = %d..%d", a.Start, a.Last)
	}
	if b.Type != "" || b.Done || b.Act != "Write: " {
		t.Fatalf("sub b = %+v", b)
	}
	one := Tokens{In: 1, Out: 2}
	if a.Tokens != one || b.Tokens != one {
		t.Fatalf("sub tokens a=%+v b=%+v, want each %+v", a.Tokens, b.Tokens, one)
	}
	if s.Tokens != (Tokens{In: 2, Out: 4}) {
		t.Fatalf("session tokens = %+v", s.Tokens)
	}
}

func TestClaimTask(t *testing.T) {
	s := newSession("claude", "x")
	claim(s, "cd /p/app && lookout task start T35 @claude")
	claim(s, "lookout task add \"T9 later\"")
	claim(s, nil)
	if s.Task != 35 {
		t.Fatalf("task = %d", s.Task)
	}
	claim(s, "lookout task start 7")
	if s.Task != 7 {
		t.Fatalf("task = %d", s.Task)
	}
}
