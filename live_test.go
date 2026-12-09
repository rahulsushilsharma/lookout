package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestMd(t *testing.T) {
	cases := map[string]string{
		"<script>x</script>":             "&lt;script&gt;x&lt;/script&gt;",
		"[a](javascript:alert(1))":       "[a](javascript:alert(1))",
		"[a](https://x.io)":              `<a href="https://x.io" target="_blank" rel="noopener">a</a>`,
		"`c` **b** *i*":                  "<code>c</code> <b>b</b> <i>i</i>",
		"a *b*c":                         "a *b*c",
		`[x](https://a.io/"onmouseover)`: `<a href="https://a.io/&quot;onmouseover" target="_blank" rel="noopener">x</a>`,
	}
	for in, want := range cases {
		if got := md(in); got != want {
			t.Errorf("md(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestClaudeLine(t *testing.T) {
	l := newLive(defaultLiveConfig("/p", "/h"))
	b := &pollBatch{changed: map[string]bool{}, dirtyProjects: map[string]bool{}}
	s := newSession("claude", "x")
	l.claudeLine(b, s, `{"type":"user","timestamp":"2026-01-01T00:00:00.000Z","cwd":"/p/app/src","message":{"content":"fix   the bug"}}`)
	l.claudeLine(b, s, `{"type":"assistant","timestamp":"2026-01-01T00:00:01.000Z","message":{"content":[{"type":"tool_use","name":"Edit","input":{"file_path":"/p/app/a.go"}}]}}`)
	l.claudeLine(b, s, `not json`)
	if s.Project != "app" || s.Prompt != "fix the bug" || len(s.Actions) != 1 || s.Actions[0].A != "Edit: /p/app/a.go" || s.Files[0] != "app/a.go" {
		t.Fatalf("%+v", s)
	}
	if !b.dirtyProjects["app"] || !b.changed["x"] {
		t.Fatal("not marked changed")
	}
}

func TestProjectOf(t *testing.T) {
	l := newLive(defaultLiveConfig("/p", "/h"))
	for in, want := range map[string]string{"/p/a/b": "a", "/p": "(projects root)", "/elsewhere/z": "z"} {
		if got := l.projectOf(in); got != want {
			t.Errorf("%s: %s", in, got)
		}
	}
	if got := clip(strings.Repeat("é", 5), 3); got != "ééé" {
		t.Error(got)
	}
}

func TestAgyTranscript(t *testing.T) {
	l := newLive(defaultLiveConfig("/p", "/h"))
	b := &pollBatch{changed: map[string]bool{}, dirtyProjects: map[string]bool{}}
	l.agyTranscript(b, "/nonexistent.db", "c1", []string{
		`{"type":"USER_INPUT","created_at":"2026-12-08T07:26:07Z","content":"<USER_REQUEST>\nfix   it\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>"}`,
		`{"type":"PLANNER_RESPONSE","created_at":"2026-12-08T07:26:08Z","tool_calls":[{"name":"edit_file","args":{"Path":"\"/p/app/a.go\""}},{"name":"update_steps","args":{"steps":"[{\"title\":\"one\",\"status\":\"done\"},{\"title\":\"two\",\"status\":\"todo\"}]"}}]}`,
		`{"type":"PLANNER_RESPONSE","created_at":"2026-12-08T07:26:09Z","model":"m1","input_tokens":100,"cache_read_tokens":50,"output_tokens":7,"content":"all   done"}`,
		`garbage`,
	})
	s := l.sessions["c1"]
	if s.Prompt != "fix it" || len(s.Actions) != 3 || s.Actions[0].A != "edit_file: /p/app/a.go" || s.Actions[1].A != "update_steps: two" || s.Actions[2].A != "💬 all done" || s.Files[0] != "app/a.go" ||
		s.Project != "app" || s.Model != "m1" || s.Tokens != (Tokens{In: 100, CacheRead: 50, Out: 7}) {
		t.Fatalf("%+v", s)
	}
}

func TestClaudeTokensOncePerMessage(t *testing.T) {
	l := newLive(defaultLiveConfig("/p", "/h"))
	b := &pollBatch{changed: map[string]bool{}, dirtyProjects: map[string]bool{}}
	s := newSession("claude", "x")
	u := `"usage":{"input_tokens":3,"output_tokens":5,"cache_read_input_tokens":10,"cache_creation_input_tokens":2}`
	l.claudeLine(b, s, `{"type":"assistant","message":{"id":"m1","model":"claude-x","content":[{"type":"text","text":"a"}],`+u+`}}`)
	l.claudeLine(b, s, `{"type":"assistant","message":{"id":"m1","model":"claude-x","content":[{"type":"tool_use","name":"Read","input":{}}],`+u+`}}`)
	l.claudeLine(b, s, `{"type":"assistant","message":{"id":"m2","model":"claude-x","content":[],`+u+`}}`)
	if s.Tokens != (Tokens{In: 6, Out: 10, CacheRead: 20, CacheWrite: 4}) || s.Model != "claude-x" {
		t.Fatalf("%+v", s)
	}
}

func TestCleanRemote(t *testing.T) {
	cases := map[string]string{
		"https://user:ghp_secret@github.com/a/b.git": "a/b",
		"https://user:secret@gitlab.com/a/b.git":     "https://gitlab.com/a/b",
		"user:secret@gitlab.com:a/b.git":             "user@gitlab.com:a/b",
		"git@gitlab.com:a/b.git":                     "git@gitlab.com:a/b",
		"git@github.com:a/b.git":                     "a/b",
	}
	for in, want := range cases {
		if got := cleanRemote(in); got != want {
			t.Errorf("cleanRemote(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestPollSubagentsTokens(t *testing.T) {
	dir := t.TempDir()
	sub := filepath.Join(dir, "subagents")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	line := `{"type":"assistant","timestamp":"2026-12-08T10:00:00Z","cwd":"/p/app","message":{"id":"m1","model":"claude-sub","content":[{"type":"text","text":"hi"}],"usage":{"input_tokens":10,"output_tokens":4,"cache_read_input_tokens":20,"cache_creation_input_tokens":5}}}` + "\n"
	if err := os.WriteFile(filepath.Join(sub, "agent-1.jsonl"), []byte(line), 0o600); err != nil {
		t.Fatal(err)
	}
	l := newLive(defaultLiveConfig("/p", dir))
	b := &pollBatch{changed: map[string]bool{}, dirtyProjects: map[string]bool{}}
	l.pollSubagents(b, sub, "parent-1")
	s := l.sessions["parent-1"]
	if s == nil || s.Tokens != (Tokens{In: 10, Out: 4, CacheRead: 20, CacheWrite: 5}) || s.Model != "claude-sub" {
		t.Fatalf("subagent tokens not merged: %+v", s)
	}
}

func TestPollPublishesRecent(t *testing.T) {
	dir := t.TempDir()
	claudeDir := filepath.Join(dir, "claude", "proj")
	if err := os.MkdirAll(claudeDir, 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	cfg := defaultLiveConfig("/p", dir)
	cfg.ClaudeDir = filepath.Join(dir, "claude")
	cfg.AgyBrain = filepath.Join(dir, "agybrain")
	cfg.Now = func() time.Time { return now }
	l := newLive(cfg)

	// Empty initially: Recent returns non-nil empty slice.
	if got := l.Recent(); got == nil || len(got) != 0 {
		t.Fatalf("expected non-nil empty slice, got %#v", got)
	}

	writeSess := func(id, ts string) {
		line := `{"type":"assistant","timestamp":"` + ts + `","cwd":"/p/app","message":{"id":"m1","content":[{"type":"text","text":"hi"}]}}` + "\n"
		if err := os.WriteFile(filepath.Join(claudeDir, id+".jsonl"), []byte(line), 0o600); err != nil {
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
