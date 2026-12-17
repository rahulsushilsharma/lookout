//go:build agysqlite

package live

import (
	"bytes"
	"context"
	"database/sql"
	"log"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWalk(t *testing.T) {
	// field 1 { field 1: varint 1700000000 }, field 5: "hi"
	inner := []byte{0x08, 0x80, 0xe2, 0xcf, 0xaa, 0x06}
	b := append([]byte{0x0a, byte(len(inner))}, inner...)
	b = append(b, 0x2a, 0x02, 'h', 'i')
	var gotT uint64
	var gotS string
	for _, f := range walk(b, "") {
		if f.path == ".1.1" && !f.isB {
			gotT = f.num
		}
		if f.path == ".5" && f.isB {
			gotS = string(f.bytes)
		}
	}
	if gotT != 1700000000 || gotS != "hi" {
		t.Fatalf("got %d %q", gotT, gotS)
	}
	walk([]byte{0x0a, 0xff, 0x01}, "") // truncated length must not panic

	// Wire type 1 (64-bit fixed) + wire type 5 (32-bit fixed) + invalid wire type 3.
	b2 := []byte{
		0x09, 1, 2, 3, 4, 5, 6, 7, 8, // field 1 wire 1
		0x15, 1, 2, 3, 4, // field 2 wire 5
		0x18, 0x2a, // field 3 varint 42
		0x23, // field 4 wire 3 (invalid -> stops)
	}
	fields := walk(b2, "")
	if len(fields) != 1 || fields[0].path != ".3" || fields[0].num != 42 {
		t.Fatalf("walk wire types = %+v", fields)
	}
}

func TestPollAgyKeepsStateOnError(t *testing.T) {
	dir := t.TempDir()
	cfg := DefaultConfig(dir, dir)
	cfg.AgyDir = dir
	cfg.AgySQL = true
	cfg.Quiet = 0
	l := New(cfg)

	db, err := sql.Open("sqlite", filepath.Join(dir, "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("create table other(a)"); err != nil { // no steps table: readAgy errors
		t.Fatal(err)
	}
	db.Close()

	var logs bytes.Buffer
	oldOut := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(oldOut)

	l.Poll()
	if strings.Count(logs.String(), "agy x.db:") != 1 {
		t.Fatalf("expected 1 error log on first Poll, got:\n%s", logs.String())
	}
	l.Poll()
	if strings.Count(logs.String(), "agy x.db:") != 1 {
		t.Fatalf("unchanged broken DB was re-read on second Poll:\n%s", logs.String())
	}
}

func TestPollAgyWaitsForQuiet(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	cfg := DefaultConfig(dir, dir)
	cfg.AgyDir = dir
	cfg.AgySQL = true
	cfg.Quiet = 10 * time.Second
	cfg.Now = func() time.Time { return now }
	l := New(cfg)

	dbPath := filepath.Join(dir, "x.db")
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec("create table steps(idx integer, step_type integer, metadata blob, step_payload blob)"); err != nil {
		t.Fatal(err)
	}
	meta := []byte{0x0a, 0x06, 0x08, 0x80, 0xe2, 0xcf, 0xaa, 0x06}
	payload1 := append([]byte{0x2a, 0x05}, []byte("first")...)
	if _, err := db.Exec("insert into steps values(1, 14, ?, ?)", meta, payload1); err != nil {
		t.Fatal(err)
	}

	// First sight: read immediately.
	changed, _ := l.Poll()
	if len(changed) != 1 || changed[0].Prompt != "first" {
		t.Fatalf("initial Poll = %+v", changed)
	}

	// Update DB: second Poll records pending change without reading yet.
	payload2 := append([]byte{0x2a, 0x06}, []byte("second")...)
	if _, err := db.Exec("insert into steps values(2, 14, ?, ?)", meta, payload2); err != nil {
		t.Fatal(err)
	}
	changed, _ = l.Poll()
	if len(changed) != 0 {
		t.Fatalf("read immediately on change before quiet period: %+v", changed)
	}

	// Still within Quiet window: must not read yet.
	now = now.Add(5 * time.Second)
	changed, _ = l.Poll()
	if len(changed) != 0 {
		t.Fatalf("read before quiet period elapsed: %+v", changed)
	}

	// Past Quiet window: must read the new step.
	now = now.Add(6 * time.Second)
	changed, _ = l.Poll()
	if len(changed) != 1 || changed[0].Prompt != "second" {
		t.Fatalf("did not read after quiet period: %+v", changed)
	}
}

func pbField(num int, wire int, data []byte) []byte {
	key := byte((num << 3) | wire)
	if wire == 2 {
		return append([]byte{key, byte(len(data))}, data...)
	}
	return append([]byte{key}, data...)
}

func TestReadAgyToolsAndDriftWarning(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	cfg := DefaultConfig("/p", dir)
	cfg.AgyDir = dir
	cfg.AgySQL = true
	cfg.Quiet = 0
	cfg.Now = func() time.Time { return now }
	l := New(cfg)

	// Craft protobuf payload: .5.4.2 = "edit_file", .5.4.3 = `{"Path":"/p/app/main.go"}`
	f2 := pbField(2, 2, []byte("edit_file"))
	f3 := pbField(3, 2, []byte(`{"Path":"/p/app/main.go"}`))
	f4 := pbField(4, 2, append(f2, f3...))
	toolPayload := pbField(5, 2, f4)
	meta := []byte{0x0a, 0x06, 0x08, 0x80, 0xe2, 0xcf, 0xaa, 0x06}

	db, err := sql.Open("sqlite", filepath.Join(dir, "tools.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("create table steps(idx integer, step_type integer, metadata blob, step_payload blob)"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("insert into steps values(1, 5, ?, ?)", meta, toolPayload); err != nil {
		t.Fatal(err)
	}
	db.Close()

	changed, _ := l.Poll()
	if len(changed) != 1 || len(changed[0].Actions) != 1 || changed[0].Actions[0].A != "edit_file: /p/app/main.go" {
		t.Fatalf("tool step decode = %+v", changed)
	}
	if len(changed[0].Files) != 1 || changed[0].Files[0] != "app/main.go" {
		t.Fatalf("tool step files = %v", changed[0].Files)
	}

	// 10 undecodable steps trigger drift warning once.
	db2, err := sql.Open("sqlite", filepath.Join(dir, "drift.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db2.Exec("create table steps(idx integer, step_type integer, metadata blob, step_payload blob)"); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 10; i++ {
		if _, err := db2.Exec("insert into steps values(?, 99, ?, ?)", i, meta, []byte{0x08, 0x01}); err != nil {
			t.Fatal(err)
		}
	}
	db2.Close()

	var logs bytes.Buffer
	oldOut := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(oldOut)

	l.Poll()
	if !strings.Contains(logs.String(), "Antigravity format may have changed") {
		t.Fatalf("expected drift warning, got:\n%s", logs.String())
	}
}

func TestPollAgySkipsOldDBAndPrefersTranscript(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	cfg := DefaultConfig("/p", dir)
	cfg.AgyDir = filepath.Join(dir, "agy")
	cfg.AgyBrain = filepath.Join(dir, "brain")
	cfg.AgySQL = true
	cfg.Quiet = 0
	cfg.Now = func() time.Time { return now }
	_ = os.MkdirAll(cfg.AgyDir, 0o755)
	l := New(cfg)

	// DB idle >24h is skipped on first sight.
	oldDB := filepath.Join(cfg.AgyDir, "old.db")
	_ = os.WriteFile(oldDB, []byte("not-even-opened"), 0o600)
	oldTS := now.Add(-48 * time.Hour)
	_ = os.Chtimes(oldDB, oldTS, oldTS)

	// DB with matching transcript uses transcript even if DB is invalid.
	_ = os.WriteFile(filepath.Join(cfg.AgyDir, "c1.db"), []byte("broken"), 0o600)
	logDir := filepath.Join(cfg.AgyBrain, "c1", ".system_generated", "logs")
	_ = os.MkdirAll(logDir, 0o755)
	_ = os.WriteFile(filepath.Join(logDir, "transcript.jsonl"), []byte(`{"type":"USER_INPUT","created_at":"2026-12-08T11:50:00Z","content":"hi"}`+"\n"), 0o600)

	changed, _ := l.Poll()
	if len(changed) != 1 || changed[0].ID != "c1" || changed[0].Prompt != "hi" {
		t.Fatalf("expected only c1 from transcript, got %+v", changed)
	}
}

func TestAgySQLiteWatch(t *testing.T) {
	dir := t.TempDir()
	cfg := DefaultConfig(dir, dir)
	cfg.AgyDir = dir
	cfg.AgySQL = true
	cfg.Quiet = 20 * time.Millisecond
	l := New(cfg)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ch := l.Watch(ctx)
	if ch == nil {
		t.Fatal("expected non-nil Watch channel")
	}

	if err := os.WriteFile(filepath.Join(dir, "x.db"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	select {
	case _, ok := <-ch:
		if !ok {
			t.Fatal("watch channel closed before emitting event")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for watch signal")
	}

	cancel()
	select {
	case _, ok := <-ch:
		if ok {
			// drain any buffered signal then wait for close
			select {
			case _, ok2 := <-ch:
				if ok2 {
					t.Fatal("expected channel to close after cancel")
				}
			case <-time.After(2 * time.Second):
				t.Fatal("timed out waiting for channel close")
			}
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for channel close")
	}
}
