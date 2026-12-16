package main

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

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

func TestInspectGitAndBriefSummary(t *testing.T) {
	nonGit := t.TempDir()
	if gs := inspectGit(nonGit, true); gs.IsRepo {
		t.Fatalf("non-git dir reported IsRepo=true: %+v", gs)
	}
	if got := gitBriefSummary(nonGit); got != "" {
		t.Fatalf("non-git gitBriefSummary = %q, want empty", got)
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

	got := gitChangedFiles(dir)
	want := []string{"tracked.txt", "untracked.txt"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("gitChangedFiles = %v, want %v", got, want)
	}

	gs := inspectGit(dir, true)
	if !gs.IsRepo || gs.LastSubject != "initial" || gs.LastDate == "" || len(gs.Commits) != 1 || !strings.HasSuffix(gs.Commits[0], "  initial") {
		t.Fatalf("inspectGit unexpected: %+v", gs)
	}
	if !reflect.DeepEqual(gs.Changed, want) {
		t.Fatalf("inspectGit.Changed = %v, want %v", gs.Changed, want)
	}

	sum := gitBriefSummary(dir)
	if !strings.Contains(sum, "## Git\nbranch: ") || !strings.Contains(sum, "(2 uncommitted)") || !strings.Contains(sum, "initial") {
		t.Fatalf("gitBriefSummary unexpected:\n%s", sum)
	}
}
