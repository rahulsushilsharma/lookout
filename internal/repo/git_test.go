package repo

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestCleanRemote(t *testing.T) {
	cases := map[string]string{
		"":    "",
		"   ": "",
		"https://user:ghp_secret@github.com/a/b.git": "a/b",
		"https://user:secret@gitlab.com/a/b.git":     "https://gitlab.com/a/b",
		"ssh://user:pass@gitlab.com:22/a/b.git":      "ssh://gitlab.com:22/a/b",
		"user:secret@gitlab.com:a/b.git":             "user@gitlab.com:a/b",
		"git@gitlab.com:a/b.git":                     "git@gitlab.com:a/b",
		"git@github.com:a/b.git":                     "a/b",
	}
	for in, want := range cases {
		if got := CleanRemote(in); got != want {
			t.Errorf("CleanRemote(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestInspectGitAndBriefSummary(t *testing.T) {
	nonGit := t.TempDir()
	if gs := InspectGit(nonGit, true); gs.IsRepo {
		t.Fatalf("non-git dir reported IsRepo=true: %+v", gs)
	}
	if got := BriefSummary(nonGit); got != "" {
		t.Fatalf("non-git BriefSummary = %q, want empty", got)
	}

	dir := t.TempDir()
	sh(dir, "git", "init", "-q")
	sh(dir, "git", "config", "user.email", "test@example.com")
	sh(dir, "git", "config", "user.name", "Tester")

	// Tracked file, committed, then modified (" M tracked.txt") + untracked file ("?? untracked.txt").
	_ = os.WriteFile(filepath.Join(dir, "tracked.txt"), []byte("v1\n"), 0o644)
	sh(dir, "git", "add", "tracked.txt")
	sh(dir, "git", "commit", "-q", "-m", "initial")

	_ = os.WriteFile(filepath.Join(dir, "tracked.txt"), []byte("v2\n"), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "untracked.txt"), []byte("new\n"), 0o644)

	got := ChangedFiles(dir)
	want := []string{"tracked.txt", "untracked.txt"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ChangedFiles = %v, want %v", got, want)
	}

	gs := InspectGit(dir, true)
	if gs.Today != 1 {
		t.Fatalf("Today = %d, want 1 commit made today", gs.Today)
	}
	if !gs.IsRepo || gs.LastSubject != "initial" || gs.LastDate == "" || len(gs.Commits) != 1 || !strings.HasSuffix(gs.Commits[0], "  initial") {
		t.Fatalf("InspectGit unexpected: %+v", gs)
	}
	if !reflect.DeepEqual(gs.Changed, want) {
		t.Fatalf("InspectGit.Changed = %v, want %v", gs.Changed, want)
	}

	sum := BriefSummary(dir)
	if !strings.Contains(sum, "## Git\nbranch: ") || !strings.Contains(sum, "(2 uncommitted)") || !strings.Contains(sum, "initial") {
		t.Fatalf("BriefSummary unexpected:\n%s", sum)
	}
}

func TestChangedFilesEdgeCases(t *testing.T) {
	if got := ChangedFiles(t.TempDir()); got != nil {
		t.Fatalf("non-git ChangedFiles = %v, want nil", got)
	}

	dir := t.TempDir()
	sh(dir, "git", "init", "-q")
	sh(dir, "git", "config", "user.email", "test@example.com")
	sh(dir, "git", "config", "user.name", "Tester")

	_ = os.WriteFile(filepath.Join(dir, "old.txt"), []byte("v1\n"), 0o644)
	sh(dir, "git", "add", "old.txt")
	sh(dir, "git", "commit", "-q", "-m", "init")
	if got := ChangedFiles(dir); got != nil {
		t.Fatalf("clean repo ChangedFiles = %v, want nil", got)
	}

	sh(dir, "git", "mv", "old.txt", "new.txt")
	_ = os.WriteFile(filepath.Join(dir, "with space.txt"), []byte("s\n"), 0o644)
	got := ChangedFiles(dir)
	want := []string{"new.txt", "with space.txt"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ChangedFiles = %v, want %v", got, want)
	}
}

func TestInspectGitExtrasAndUpstream(t *testing.T) {
	bare := t.TempDir()
	sh(bare, "git", "init", "--bare", "-q")

	dir := t.TempDir()
	sh(dir, "git", "init", "-q")
	sh(dir, "git", "config", "user.email", "test@example.com")
	sh(dir, "git", "config", "user.name", "Tester")

	_ = os.WriteFile(filepath.Join(dir, "main.go"), []byte("// TODO: one\n// FIXME: two\n// shortcut: three\n"), 0o644)
	sh(dir, "git", "add", "main.go")
	sh(dir, "git", "commit", "-q", "-m", "init")

	sh(dir, "git", "remote", "add", "origin", bare)
	gsNoUp := InspectGit(dir, true)
	if gsNoUp.Ahead != "?" || gsNoUp.Shortcuts != 3 || gsNoUp.Remote != bare {
		t.Fatalf("without upstream: %+v", gsNoUp)
	}

	gsFast := InspectGit(dir, false)
	if gsFast.Remote != "" || gsFast.Shortcuts != 0 {
		t.Fatalf("includeExtras=false populated extras: %+v", gsFast)
	}

	branch := gsNoUp.Branch
	sh(dir, "git", "push", "-q", "-u", "origin", branch)
	_ = os.WriteFile(filepath.Join(dir, "main.go"), []byte("package main\n"), 0o644)
	sh(dir, "git", "commit", "-q", "-am", "second")

	gsAhead := InspectGit(dir, true)
	if gsAhead.Ahead != "1" {
		t.Fatalf("Ahead = %q, want 1", gsAhead.Ahead)
	}
	if sum := BriefSummary(dir); !strings.Contains(sum, "(1 unpushed)") {
		t.Fatalf("BriefSummary missing unpushed:\n%s", sum)
	}

	// Detached HEAD
	sh(dir, "git", "checkout", "-q", "--detach", "HEAD")
	if sum := BriefSummary(dir); !strings.Contains(sum, "## Git\nbranch: detached (clean)") {
		t.Fatalf("detached BriefSummary:\n%s", sum)
	}
}
