package project

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWorkspaceLifecycleAndSafety(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	_ = os.Mkdir(filepath.Join(root, "alpha"), 0o755)
	_ = os.WriteFile(filepath.Join(root, "notes.txt"), []byte("loose\n"), 0o644)
	_ = os.Symlink(outside, filepath.Join(root, "escape"))

	now := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)
	ws := NewWorkspace(root, func() time.Time { return now })

	// Empty snapshot returns non-nil slices.
	empty := ws.Snapshot()
	if empty.Projects == nil || empty.Loose == nil {
		t.Fatalf("empty snapshot had nil slices: %+v", empty)
	}

	snap := ws.Rescan()
	if len(snap.Loose) != 1 || snap.Loose[0] != "notes.txt" || snap.ScannedAt != now.UnixMilli() {
		t.Fatalf("rescan snapshot = %+v", snap)
	}

	// Mutating returned snapshot does not corrupt internal state.
	snap.Projects[0].Name = "mutated"
	if ws.Snapshot().Projects[0].Name == "mutated" {
		t.Fatal("Snapshot() did not copy slice")
	}

	// Open rejects traversal, dot-dirs, missing dirs, and symlink escapes.
	for _, bad := range []string{"", ".", ".git", "../outside", "a/b", "missing", "escape"} {
		if _, err := ws.Open(bad); err == nil {
			t.Fatalf("Open(%q) should fail", bad)
		}
	}

	// Mutate alpha via Open + RefreshProject.
	store, err := ws.Open("alpha")
	if err != nil {
		t.Fatalf("Open(alpha): %v", err)
	}
	if _, err := store.Init(); err != nil {
		t.Fatal(err)
	}
	p, full := ws.RefreshProject("alpha")
	if p.Name != "alpha" || p.Look == nil || len(full.Projects) == 0 {
		t.Fatalf("RefreshProject = %+v, full=%+v", p, full)
	}
}
