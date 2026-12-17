//go:build agysqlite

package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestRunAgySQLiteFlag(t *testing.T) {
	root := t.TempDir()
	outDir := t.TempDir()
	var out, errOut bytes.Buffer
	code := run([]string{"-agy-sqlite", "-root", root, "-out", outDir, "status"}, strings.NewReader(""), &out, &errOut)
	if code != 0 {
		t.Fatalf("-agy-sqlite status exit=%d, stderr=%q", code, errOut.String())
	}
}
