//go:build unix

package term

import (
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"

	"github.com/creack/pty"
)

type ptyProcess struct {
	f         *os.File
	cmd       *exec.Cmd
	closeOnce sync.Once
}

func startPTY(dir string, info *tabInfo, restore bool, cols, rows uint16) (*ptyProcess, error) {
	sh := os.Getenv("SHELL")
	if sh == "" {
		sh = "/bin/bash"
	}
	cmd := exec.Command(sh, "-lc", info.command(restore))
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "SHELL="+sh)
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: cols, Rows: rows})
	if err != nil {
		return nil, err
	}
	return &ptyProcess{f: f, cmd: cmd}, nil
}

func (p *ptyProcess) Read(b []byte) (int, error)  { return p.f.Read(b) }
func (p *ptyProcess) Write(b []byte) (int, error) { return p.f.Write(b) }
func (p *ptyProcess) Resize(cols, rows uint16) error {
	return pty.Setsize(p.f, &pty.Winsize{Cols: cols, Rows: rows})
}

func (p *ptyProcess) Wait() int {
	_ = p.cmd.Wait() // the exit code below carries the result
	p.closeOnce.Do(func() { _ = p.f.Close() })
	return p.cmd.ProcessState.ExitCode()
}

func (p *ptyProcess) Kill() {
	if p.cmd != nil && p.cmd.Process != nil {
		_ = syscall.Kill(-p.cmd.Process.Pid, syscall.SIGHUP)
		_ = p.cmd.Process.Kill()
	}
	p.closeOnce.Do(func() { _ = p.f.Close() })
}

// command picks what to run; restore resumes the agent conversation by its own documented flag.
func (i *tabInfo) command(restore bool) string {
	switch i.Kind {
	case "claude":
		if restore && i.AgentID != "" {
			// A tab closed before its first message has nothing to resume, so start it fresh under the same id.
			return "claude --resume " + i.AgentID + " || claude --session-id " + i.AgentID + "; exec $SHELL -l"
		}
		if i.AgentID == "" {
			i.AgentID = uuid()
		}
		return "claude --session-id " + i.AgentID + "; exec $SHELL -l"
	case "agy":
		if restore && i.AgentID != "" {
			return "agy --conversation " + i.AgentID + "; exec $SHELL -l"
		}
		return "agy; exec $SHELL -l"
	}
	return "exec $SHELL -l"
}

// lockState stops a second instance on another port from resuming the same conversations.
func lockState(dir string) (*os.File, error) {
	f, err := os.OpenFile(filepath.Join(dir, "lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		return nil, fmt.Errorf("another lookout term is using %s", dir)
	}
	return f, nil
}

// StartBackground is only used on Windows for hidden background launch.
func StartBackground(root, home, rawURL string, dashPort int) error {
	return errors.New("term start is for Windows background launch; use `lookout term` or `lookout term install`")
}

// unitQuote quotes one systemd argument; % and $ would otherwise be expanded.
func unitQuote(s string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`, `%`, `%%`, `$`, `$$`).Replace(s) + `"`
}

func unit(exe, root, rawURL string, dashPort int, path, shell string) string {
	env := func(k, v string) string {
		return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`, `%`, `%%`).Replace(k+"="+v) + `"`
	}
	return fmt.Sprintf(`[Unit]
Description=lookout term: persistent terminal tabs for the Lookout dashboard

[Service]
ExecStart=%s -root %s -termd %s -port %d term
# systemd gives services a bare PATH; keep the installing shell's so claude/agy in ~/.local/bin resolve.
Environment=%s
Environment=%s
Restart=on-failure
KillMode=control-group

[Install]
WantedBy=default.target
`, unitQuote(exe), unitQuote(root), unitQuote(rawURL), dashPort, env("PATH", path), env("SHELL", shell))
}

// launchdLabel names the macOS login agent.
const launchdLabel = "lookout.term"

func launchdPlist(exe, root, rawURL string, dashPort int, env map[string]string, logPath string) string {
	esc := func(v string) string {
		var b strings.Builder
		_ = xml.EscapeText(&b, []byte(v)) // a strings.Builder never fails
		return b.String()
	}
	envKeys := make([]string, 0, len(env))
	for k := range env {
		envKeys = append(envKeys, k)
	}
	slices.Sort(envKeys)
	var args, vars strings.Builder
	for _, a := range []string{exe, "-root", root, "-termd", rawURL, "-port", strconv.Itoa(dashPort), "term"} {
		fmt.Fprintf(&args, "\t\t<string>%s</string>\n", esc(a))
	}
	for _, k := range envKeys {
		fmt.Fprintf(&vars, "\t\t<key>%s</key>\n\t\t<string>%s</string>\n", esc(k), esc(env[k]))
	}
	return fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>%s</string>
	<key>ProgramArguments</key>
	<array>
%s	</array>
	<key>EnvironmentVariables</key>
	<dict>
%s	</dict>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<dict>
		<key>SuccessfulExit</key>
		<false/>
	</dict>
	<!-- the default type throttles CPU and disk, which would slow builds run in the tabs -->
	<key>ProcessType</key>
	<string>Interactive</string>
	<key>StandardErrorPath</key>
	<string>%s</string>
</dict>
</plist>
`, launchdLabel, &args, &vars, esc(logPath))
}

// Install starts lookout term at login, through launchd on macOS and systemd elsewhere, and returns what to tell the user.
// It never restarts a running service, because that would stop the agents in its tabs.
func Install(root, home, rawURL string, dashPort int) (string, error) {
	if _, err := listenAddr(rawURL); err != nil {
		return "", err
	}
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if runtime.GOOS == "darwin" {
		return installLaunchd(exe, root, home, rawURL, dashPort)
	}
	return installSystemd(exe, root, home, rawURL, dashPort)
}

func installLaunchd(exe, root, home, rawURL string, dashPort int) (string, error) {
	// launchd sets a bare PATH and no locale; keep the installing shell's.
	env := map[string]string{}
	for _, k := range []string{"PATH", "SHELL", "LANG", "LC_ALL", "LC_CTYPE"} {
		if v := os.Getenv(k); v != "" {
			env[k] = v
		}
	}
	dir, logs := filepath.Join(home, "Library/LaunchAgents"), filepath.Join(home, "Library/Logs")
	for _, d := range []string{dir, logs} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return "", err
		}
	}
	plist := filepath.Join(dir, launchdLabel+".plist")
	p := launchdPlist(exe, root, rawURL, dashPort, env, filepath.Join(logs, "lookout-term.log"))
	if err := os.WriteFile(plist, []byte(p), 0o644); err != nil {
		return "", err
	}
	domain := fmt.Sprintf("gui/%d", os.Getuid())
	job := domain + "/" + launchdLabel
	if exec.Command("launchctl", "print", job).Run() == nil {
		return "lookout term is already loaded; a running one keeps the old version until you log in again, or until:\n  launchctl bootout " + job +
			"; sleep 2; launchctl bootstrap " + domain + " ~/Library/LaunchAgents/" + launchdLabel + ".plist\nThis stops the agents in its tabs.", nil
	}
	for _, a := range [][]string{{"enable", job}, {"bootstrap", domain, plist}} {
		if out, err := exec.Command("launchctl", a...).CombinedOutput(); err != nil {
			return "", fmt.Errorf("launchctl %v: %w: %s", a, err, out)
		}
	}
	return "lookout term installed as the launchd agent " + launchdLabel + "; it starts at login.", nil
}

// installSystemd keeps the unit name termd, so it replaces a standalone termd.
func installSystemd(exe, root, home, rawURL string, dashPort int) (string, error) {
	if _, err := exec.LookPath("systemctl"); err != nil {
		return "", errors.New("term install needs systemd or macOS; run `lookout term` from your own login script instead")
	}
	dir := filepath.Join(home, ".config/systemd/user")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	u := unit(exe, root, rawURL, dashPort, os.Getenv("PATH"), os.Getenv("SHELL"))
	if err := os.WriteFile(filepath.Join(dir, "termd.service"), []byte(u), 0o644); err != nil {
		return "", err
	}
	for _, a := range [][]string{{"daemon-reload"}, {"enable", "--now", "termd"}} {
		if out, err := exec.Command("systemctl", append([]string{"--user"}, a...)...).CombinedOutput(); err != nil {
			return "", fmt.Errorf("systemctl %v: %w: %s", a, err, out)
		}
	}
	return "lookout term installed as the user service termd; it starts at login.\nIf termd was already running, it keeps the old version until: systemctl --user restart termd (this stops the agents in its tabs)", nil
}
