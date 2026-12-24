//go:build windows

package term

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"unicode/utf16"
)

func TestWindowsCommand(t *testing.T) {
	ps := `C:\Program Files\PowerShell\7\pwsh.exe`
	cmd := `C:\Windows\System32\cmd.exe`

	if got := windowsCommand(ps, true, &tabInfo{Kind: "shell"}, false); !strings.Contains(got, "-NoLogo") || strings.Contains(got, "-Command") {
		t.Errorf("ps shell = %q", got)
	}
	ci := tabInfo{Kind: "claude"}
	if got := windowsCommand(ps, true, &ci, false); !strings.Contains(got, "claude --session-id "+ci.AgentID) || len(ci.AgentID) != 36 {
		t.Errorf("ps claude fresh = %q (id=%q)", got, ci.AgentID)
	}
	if got := windowsCommand(ps, true, &tabInfo{Kind: "claude", AgentID: "abc-123"}, true); !strings.Contains(got, "claude --resume abc-123") || !strings.Contains(got, "claude --session-id abc-123") {
		t.Errorf("ps claude restore = %q", got)
	}
	if got := windowsCommand(ps, true, &tabInfo{Kind: "agy", AgentID: "a'b"}, true); !strings.Contains(got, "agy --conversation 'a''b'") {
		t.Errorf("ps agy quoted = %q", got)
	}

	if got := windowsCommand(cmd, false, &tabInfo{Kind: "shell"}, false); got != cmd {
		t.Errorf("cmd shell = %q, want %q", got, cmd)
	}
	if got := windowsCommand(cmd, false, &tabInfo{Kind: "claude", AgentID: "abc-123"}, true); !strings.Contains(got, "/K") || !strings.Contains(got, "claude --resume abc-123 || claude --session-id abc-123") {
		t.Errorf("cmd claude restore = %q", got)
	}
	if got := windowsCommand(cmd, false, &tabInfo{Kind: "agy"}, false); !strings.Contains(got, `/K "agy"`) {
		t.Errorf("cmd agy fresh = %q", got)
	}
}

func TestBuildEnvBlock(t *testing.T) {
	block := buildEnvBlock([]string{"Z=1", "term=dumb", "bad\x00=1", "a=2"}, "TERM=xterm-256color")
	if len(block) < 2 || block[len(block)-1] != 0 || block[len(block)-2] != 0 {
		t.Fatalf("missing double-NUL terminator: %v", block)
	}
	decoded := string(utf16.Decode(block[:len(block)-2]))
	got := strings.Split(decoded, "\x00")
	want := []string{"a=2", "TERM=xterm-256color", "Z=1"}
	if !slices.Equal(got, want) {
		t.Fatalf("env = %q, want %q", got, want)
	}
}

func TestInstallWindows(t *testing.T) {
	home := t.TempDir()
	var regName, regVal string
	var started bool
	setRun := func(name, val string) error {
		regName, regVal = name, val
		return nil
	}
	startBg := func(exe, root, stateDir, rawURL string, dashPort int) error {
		started = true
		return nil
	}

	exe := `C:\Program Files\lookout\lookout.exe`
	root := `C:\Users\dev\my projects`
	note, err := installWindows(exe, root, home, "http://127.0.0.1:4322", 4321, setRun, startBg)
	if err != nil {
		t.Fatal(err)
	}
	if regName != winRunValue || !strings.Contains(regVal, `"`+exe+`"`) || !strings.Contains(regVal, `"`+root+`"`) || !strings.HasSuffix(regVal, "term start") {
		t.Errorf("run entry = (%q, %q)", regName, regVal)
	}
	if !started || !strings.Contains(note, winRunValue) {
		t.Errorf("started=%v note=%q", started, note)
	}

	// When lookout term already holds the lock, update the Run entry without starting a second copy.
	stateDir := filepath.Join(home, ".local/state/termd")
	lock, err := lockState(stateDir)
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()

	started = false
	note, err = installWindows(exe, root, home, "http://127.0.0.1:4322", 4321, setRun, startBg)
	if err != nil {
		t.Fatal(err)
	}
	if started || !strings.Contains(note, "Stopping it stops the agents in its tabs") {
		t.Errorf("started=%v note=%q", started, note)
	}
}
