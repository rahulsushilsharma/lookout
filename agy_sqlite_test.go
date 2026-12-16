//go:build agysqlite

package main

import (
	"bytes"
	"database/sql"
	"log"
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
}

func TestPollAgyKeepsStateOnError(t *testing.T) {
	dir := t.TempDir()
	cfg := defaultLiveConfig(dir, dir)
	cfg.AgyDir = dir
	cfg.AgySQL = true
	cfg.Quiet = 0
	l := newLive(cfg)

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
	cfg := defaultLiveConfig(dir, dir)
	cfg.AgyDir = dir
	cfg.AgySQL = true
	cfg.Quiet = 10 * time.Second
	cfg.Now = func() time.Time { return now }
	l := newLive(cfg)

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
