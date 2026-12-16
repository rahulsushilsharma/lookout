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
		"https://user:ghp_secret@github.com/a/b.git": "a/b",
		"https://user:secret@gitlab.com/a/b.git":     "https://gitlab.com/a/b",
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
