//go:build agysqlite

package main

import (
	"database/sql"
	"os"
	"path/filepath"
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
	l.Poll()
	st := l.agy["x.db"]
	if st == nil || st.idx != -1 {
		t.Fatalf("state dropped after error: %+v", st)
	}
	l.Poll()
	if l.agy["x.db"] != st {
		t.Fatal("unchanged broken DB was re-read")
	}
}

func TestPollAgyWaitsForQuiet(t *testing.T) {
	dir := t.TempDir()
	cfg := defaultLiveConfig(dir, dir)
	cfg.AgyDir = dir
	cfg.AgySQL = true
	cfg.Quiet = time.Hour
	l := newLive(cfg)
	os.WriteFile(filepath.Join(dir, "x.db"), []byte("x"), 0o600)
	st := &agyState{key: "old", idx: 5}
	l.agy["x.db"] = st
	l.Poll()
	l.Poll()
	if st.key != "old" || st.pend == "" || l.agy["x.db"] != st {
		t.Fatalf("read before quiet period: %+v", st)
	}
}
