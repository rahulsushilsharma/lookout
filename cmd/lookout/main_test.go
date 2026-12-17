package main

import (
	"bytes"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestDefaultRoot(t *testing.T) {
	t.Setenv("LOOKOUT_ROOT", "")
	t.Setenv("DASH_ROOT", "")
	if got := defaultRoot(); got != "" {
		t.Fatalf("empty env: got %q", got)
	}

	t.Setenv("DASH_ROOT", "/legacy")
	if got := defaultRoot(); got != "/legacy" {
		t.Fatalf("fallback env: got %q, want /legacy", got)
	}

	t.Setenv("LOOKOUT_ROOT", "/modern")
	if got := defaultRoot(); got != "/modern" {
		t.Fatalf("LOOKOUT_ROOT: got %q, want /modern", got)
	}
}

func TestRunStatus(t *testing.T) {
	root := t.TempDir()
	outDir := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "alpha"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "notes.txt"), []byte("loose\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	var out, errOut bytes.Buffer
	code := run([]string{"-root", root, "-out", outDir, "status"}, strings.NewReader(""), &out, &errOut)
	if code != 0 {
		t.Fatalf("status exit=%d, stderr=%q", code, errOut.String())
	}
	if !strings.Contains(out.String(), "1 projects ->") {
		t.Fatalf("stdout = %q", out.String())
	}

	for _, name := range []string{"STATUS.md", "index.html"} {
		p := filepath.Join(outDir, name)
		st, err := os.Stat(p)
		if err != nil {
			t.Fatalf("stat %s: %v", name, err)
		}
		if runtime.GOOS != "windows" && st.Mode().Perm() != 0o600 {
			t.Fatalf("%s perm = %o, want 0600", name, st.Mode().Perm())
		}
		b, err := os.ReadFile(p)
		if err != nil || !strings.Contains(string(b), "alpha") {
			t.Fatalf("%s missing alpha: err=%v", name, err)
		}
	}
}

func TestRunCLISubcommands(t *testing.T) {
	root := t.TempDir()
	proj := filepath.Join(root, "alpha")
	if err := os.Mkdir(proj, 0o755); err != nil {
		t.Fatal(err)
	}

	exec := func(stdin string, args ...string) (int, string, string) {
		var out, errOut bytes.Buffer
		code := run(args, strings.NewReader(stdin), &out, &errOut)
		return code, out.String(), errOut.String()
	}

	if code, out, errOut := exec("n\n", "-root", root, "init", "alpha"); code != 0 || !strings.Contains(out, "tasks.md") {
		t.Fatalf("init: code=%d out=%q err=%q", code, out, errOut)
	}

	origWd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = os.Chdir(origWd) }()
	if err := os.Chdir(proj); err != nil {
		t.Fatal(err)
	}

	if code, out, errOut := exec("", "task", "add", "ship tests", "#ci"); code != 0 || !strings.Contains(out, "T1 ship tests") {
		t.Fatalf("task add: code=%d out=%q err=%q", code, out, errOut)
	}
	if code, out, errOut := exec("", "task", "start", "T1", "@claude"); code != 0 || !strings.Contains(out, "started - [ ] T1") {
		t.Fatalf("task start: code=%d out=%q err=%q", code, out, errOut)
	}
	if code, out, errOut := exec("", "task", "done", "1"); code != 0 || !strings.Contains(out, "done - [x] T1") {
		t.Fatalf("task done: code=%d out=%q err=%q", code, out, errOut)
	}
	if code, out, errOut := exec("", "-root", root, "brief", "alpha"); code != 0 || !strings.Contains(out, "# Lookout brief: alpha") {
		t.Fatalf("brief: code=%d out=%q err=%q", code, out, errOut)
	}
	if code, out, errOut := exec("", "-root", root, "hook", "start"); code != 0 || !strings.Contains(out, "# Lookout brief: alpha") {
		t.Fatalf("hook start: code=%d out=%q err=%q", code, out, errOut)
	}
}

func TestRunErrors(t *testing.T) {
	var out, errOut bytes.Buffer

	if code := run([]string{"bogus"}, strings.NewReader(""), &out, &errOut); code != 2 || !strings.Contains(errOut.String(), "usage: lookout") {
		t.Fatalf("unknown cmd: code=%d err=%q", code, errOut.String())
	}

	errOut.Reset()
	if code := run([]string{"-nope"}, strings.NewReader(""), &out, &errOut); code != 2 {
		t.Fatalf("bad flag: code=%d err=%q", code, errOut.String())
	}

	emptyDir := t.TempDir()
	errOut.Reset()
	if code := run([]string{"-root", emptyDir, "brief", "missing"}, strings.NewReader(""), &out, &errOut); code != 1 || !strings.Contains(errOut.String(), "lookout:") {
		t.Fatalf("cli err: code=%d err=%q", code, errOut.String())
	}
}
