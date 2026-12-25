package project

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestScanProjectBucketsAndSorting(t *testing.T) {
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	root := t.TempDir()

	mkFile := func(dir, name string, ageDays int) {
		p := filepath.Join(dir, name)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("x\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		ts := now.Add(-time.Duration(ageDays) * 24 * time.Hour)
		if err := os.Chtimes(p, ts, ts); err != nil {
			t.Fatal(err)
		}
	}

	mkGit := func(name string, ageDays int) {
		dir := filepath.Join(root, name)
		mkFile(dir, "a.txt", ageDays)
		ts := now.Add(-time.Duration(ageDays) * 24 * time.Hour)
		dateStr := ts.Format("2006-01-02T12:00:00Z")
		runGit := func(args ...string) {
			cmd := exec.Command("git", args...)
			cmd.Dir = dir
			cmd.Env = append(os.Environ(), "GIT_AUTHOR_DATE="+dateStr, "GIT_COMMITTER_DATE="+dateStr)
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Fatalf("git %v: %v\n%s", args, err, string(out))
			}
		}
		runGit("init", "-q")
		runGit("config", "user.email", "test@example.com")
		runGit("config", "user.name", "Tester")
		runGit("add", "a.txt")
		runGit("commit", "-q", "-m", "old commit")
		_ = os.Chtimes(filepath.Join(dir, "a.txt"), ts, ts)
	}

	// Non-git bucket boundaries: <=7 Active, <=30 Recent, <=180 Dormant, >180 Archive
	mkFile(filepath.Join(root, "p-active"), "f", 3)
	mkFile(filepath.Join(root, "p-recent"), "f", 15)
	mkFile(filepath.Join(root, "p-dormant"), "f", 100)
	mkFile(filepath.Join(root, "p-nongit-old"), "f", 200)

	// Git repo at 200d stays Dormant (<=365d); at 400d becomes Archive
	mkGit("p-git-dormant", 200)
	mkGit("p-git-archive", 400)

	// Hidden dir and loose file
	mkFile(filepath.Join(root, ".hidden"), "f", 1)
	_ = os.WriteFile(filepath.Join(root, "loose.md"), []byte("hi"), 0o644)

	ps, loose := ScanRoot(root, now)
	if len(loose) != 1 || loose[0] != "loose.md" {
		t.Fatalf("loose = %v", loose)
	}

	gotBucket := map[string]string{}
	for _, p := range ps {
		gotBucket[p.Name] = p.Bucket
	}
	wantBucket := map[string]string{
		"p-active":      "Active",
		"p-recent":      "Recent",
		"p-dormant":     "Dormant",
		"p-nongit-old":  "Archive",
		"p-git-dormant": "Dormant",
		"p-git-archive": "Archive",
	}
	for name, want := range wantBucket {
		if gotBucket[name] != want {
			t.Errorf("%s bucket = %q, want %q", name, gotBucket[name], want)
		}
	}
	if _, ok := gotBucket[".hidden"]; ok {
		t.Fatal(".hidden directory should be skipped")
	}

	// Order check: Active -> Recent -> Dormant (newer 100d before 200d) -> Archive (newer 200d before 400d)
	wantOrder := []string{"p-active", "p-recent", "p-dormant", "p-git-dormant", "p-nongit-old", "p-git-archive"}
	if len(ps) != len(wantOrder) {
		t.Fatalf("len(ps) = %d, want %d", len(ps), len(wantOrder))
	}
	for i, w := range wantOrder {
		if ps[i].Name != w {
			t.Errorf("ps[%d].Name = %q, want %q", i, ps[i].Name, w)
		}
	}

	// Nonexistent root returns empty without panicking.
	psMissing, looseMissing := ScanRoot(filepath.Join(root, "does-not-exist"), now)
	if len(psMissing) != 0 || len(looseMissing) != 0 {
		t.Fatalf("nonexistent root returned %v %v", psMissing, looseMissing)
	}
}
