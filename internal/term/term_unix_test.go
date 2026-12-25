//go:build unix

package term

import (
	"encoding/xml"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestCommand(t *testing.T) {
	for _, c := range []struct {
		kind, id string
		restore  bool
		want     string
	}{
		{"claude", "x", true, "claude --resume x || claude --session-id x; exec $SHELL -l"},
		{"claude", "x", false, "claude --session-id x; exec $SHELL -l"},
		{"agy", "x", true, "agy --conversation x; exec $SHELL -l"},
		{"agy", "", true, "agy; exec $SHELL -l"},
		{"shell", "", true, "exec $SHELL -l"},
	} {
		i := tabInfo{Kind: c.kind, AgentID: c.id}
		if got := i.command(c.restore); got != c.want {
			t.Errorf("%+v: got %q", c, got)
		}
	}
	i := tabInfo{Kind: "claude"}
	i.command(false)
	if len(i.AgentID) != 36 {
		t.Errorf("claude tab got no session id: %q", i.AgentID)
	}
}

func TestUnitQuoting(t *testing.T) {
	u := unit("/opt/my apps/lookout", "/home/a/50% $x", "http://127.0.0.1:4322", 4321, "/bin:/a b", "/bin/sh")
	for _, want := range []string{`ExecStart="/opt/my apps/lookout" -root "/home/a/50%% $$x" -termd "http://127.0.0.1:4322" -port 4321 term`, `Environment="PATH=/bin:/a b"`} {
		if !strings.Contains(u, want) {
			t.Errorf("missing %s in:\n%s", want, u)
		}
	}
}

// A fake launchctl records its calls, so this runs on any Unix.
func TestInstallLaunchd(t *testing.T) {
	home, bin := t.TempDir(), t.TempDir()
	calls := filepath.Join(bin, "calls")
	fake := "#!/bin/sh\necho \"$1\" >> '" + calls + "'\n[ \"$1\" != print ] || [ -e '" + bin + "/loaded' ]\n"
	if err := os.WriteFile(filepath.Join(bin, "launchctl"), []byte(fake), 0o755); err != nil {
		t.Fatal(err)
	}
	path := bin + ":/bin:/usr/bin:/a & b"
	t.Setenv("PATH", path)
	t.Setenv("LANG", "en_US.UTF-8")
	root := `/Users/a/<my> & "own" $x %h`
	install := func(want string) string {
		t.Helper()
		os.Remove(calls)
		note, err := installLaunchd("/opt/my apps/lookout", root, home, "http://127.0.0.1:4322", 4321)
		if err != nil {
			t.Fatal(err)
		}
		got, _ := os.ReadFile(calls)
		if string(got) != want {
			t.Errorf("launchctl calls = %q, want %q", got, want)
		}
		return note
	}

	install("print\nenable\nbootstrap\n")
	b, err := os.ReadFile(filepath.Join(home, "Library/LaunchAgents/lookout.term.plist"))
	if err != nil {
		t.Fatal(err)
	}
	var p struct {
		Args []string `xml:"dict>array>string"`
		Env  []string `xml:"dict>dict>string"`
	}
	if err := xml.Unmarshal(b, &p); err != nil {
		t.Fatal(err)
	}
	if want := []string{"/opt/my apps/lookout", "-root", root, "-termd", "http://127.0.0.1:4322", "-port", "4321", "term"}; !slices.Equal(p.Args, want) {
		t.Errorf("args = %q, want %q", p.Args, want)
	}
	if !slices.Contains(p.Env, path) || !slices.Contains(p.Env, "en_US.UTF-8") {
		t.Errorf("env = %q, want PATH and LANG", p.Env)
	}

	// A loaded agent may hold running tabs: update the file, never reload it.
	if err := os.WriteFile(filepath.Join(bin, "loaded"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if note := install("print\n"); !strings.Contains(note, "launchctl bootout") {
		t.Errorf("note does not say how to restart: %s", note)
	}
}
