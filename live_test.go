package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func newTestLive(t *testing.T, root string, now time.Time) (*Live, string, string) {
	t.Helper()
	dir := t.TempDir()
	claudeDir := filepath.Join(dir, "claude")
	agyBrain := filepath.Join(dir, "agybrain")
	cfg := defaultLiveConfig(root, dir)
	cfg.ClaudeDir = claudeDir
	cfg.AgyBrain = agyBrain
	cfg.Now = func() time.Time { return now }
	return newLive(cfg), claudeDir, agyBrain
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
