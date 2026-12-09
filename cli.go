package main

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const claudeLine = "Project memory and tasks: see `.lookout/`, run `lookout brief`."

const hookSnippet = `Claude Code hooks (add to .claude/settings.json yourself; if added globally to ~/.claude/settings.json, set -root ~/projects or $LOOKOUT_ROOT so untrusted repos outside it are ignored):
  "hooks": {
    "SessionStart": [{"hooks": [{"type": "command", "command": "lookout hook start"}]}],
    "Stop": [{"hooks": [{"type": "command", "command": "lookout hook stop"}]}]
  }
Both stay silent in folders without .lookout/.`

type cliEnv struct {
	root, trustedRoot, cwd string
	user, agent            string
	now                    func() time.Time
	in                     io.Reader
	out                    io.Writer
}

func (e cliEnv) currentTime() time.Time {
	if e.now != nil {
		return e.now()
	}
	return time.Now()
}

// projectDir resolves the project for a CLI command: an explicit path, a folder under
// root, or else the nearest parent of cwd that has .lookout/.
func projectDir(root, cwd, arg string) (string, error) {
	if arg != "" {
		for _, p := range []string{arg, filepath.Join(root, arg)} {
			if st, err := os.Stat(p); err == nil && st.IsDir() {
				return filepath.Abs(p)
			}
		}
		return "", fmt.Errorf("no project folder %q", arg)
	}
	for dir := cwd; ; dir = filepath.Dir(dir) {
		if st, err := os.Stat(filepath.Join(dir, lookoutDir)); err == nil && st.IsDir() {
			return dir, nil
		}
		if dir == filepath.Dir(dir) {
			return cwd, nil // init uses cwd; other commands then report the missing .lookout/
		}
	}
}

func runCLI(env cliEnv, cmd string, args []string) error {
	switch cmd {
	case "init":
		dir, err := projectDir(env.root, env.cwd, firstArg(args))
		if err != nil {
			return err
		}
		return initProject(dir, env.in, env.out)
	case "brief":
		full := false
		var rest []string
		for _, a := range args {
			if a == "--full" || a == "-full" {
				full = true
			} else {
				rest = append(rest, a)
			}
		}
		dir, err := projectDir(env.root, env.cwd, firstArg(rest))
		if err != nil {
			return err
		}
		b, err := openLookout(dir).Brief(full)
		if err != nil {
			return err
		}
		fmt.Fprint(env.out, b)
		return nil
	case "hook":
		return hook(env, firstArg(args))
	case "task":
		if len(args) < 2 {
			return errors.New(`usage: lookout task add "<title>" [@owner] [#label] | start <id> [@owner] | done <id>`)
		}
		dir, err := projectDir(env.root, env.cwd, "")
		if err != nil {
			return err
		}
		msg, err := taskCmd(openLookout(dir), args[0], args[1:], env.user, env.currentTime())
		if err == nil {
			fmt.Fprintln(env.out, msg)
		}
		return err
	}
	return fmt.Errorf("unknown command %q", cmd)
}

func firstArg(a []string) string {
	if len(a) > 0 {
		return a[0]
	}
	return ""
}

func initProject(dir string, in io.Reader, out io.Writer) error {
	files, err := openLookout(dir).Init()
	if err != nil {
		return err
	}
	for _, f := range files {
		if f.Created {
			fmt.Fprintf(out, "wrote  %s\n", f.Path)
		} else {
			fmt.Fprintf(out, "kept   %s\n", f.Path)
		}
	}
	cm := filepath.Join(dir, "CLAUDE.md")
	old, _ := os.ReadFile(cm)
	if !strings.Contains(string(old), claudeLine) {
		fmt.Fprintf(out, "\nAdd this line to %s?\n  %s\n[y/N] ", cm, claudeLine)
		ans, _ := bufio.NewReader(in).ReadString('\n')
		if strings.EqualFold(strings.TrimSpace(ans), "y") {
			sep := ""
			if len(old) > 0 && !strings.HasSuffix(string(old), "\n") {
				sep = "\n"
			}
			if err := os.WriteFile(cm, append(old, []byte(sep+claudeLine+"\n")...), 0o644); err != nil {
				return err
			}
			fmt.Fprintln(out, "added.")
		}
	}
	fmt.Fprintln(out, "\n"+hookSnippet)
	return nil
}

func parseTaskID(raw string) (int, error) {
	id, err := strconv.Atoi(strings.TrimPrefix(strings.ToUpper(raw), "T"))
	if err != nil {
		return 0, fmt.Errorf("bad task id %q", raw)
	}
	return id, nil
}

func taskCmd(store LookoutStore, op string, args []string, fallbackAgent string, now time.Time) (string, error) {
	switch op {
	case "add":
		t, err := store.AddTask(strings.Join(args, " "))
		if err != nil {
			return "", err
		}
		return "added " + t.line(), nil
	case "start":
		id, err := parseTaskID(args[0])
		if err != nil {
			return "", err
		}
		owner := ""
		if len(args) > 1 && strings.HasPrefix(args[1], "@") {
			owner = args[1][1:]
		}
		t, err := store.StartTask(id, owner, fallbackAgent, now)
		if err != nil {
			return "", err
		}
		return "started " + t.line(), nil
	case "done":
		id, err := parseTaskID(args[0])
		if err != nil {
			return "", err
		}
		t, err := store.CompleteTask(id, fallbackAgent, now)
		if err != nil {
			return "", err
		}
		return "done " + t.line(), nil
	default:
		return "", fmt.Errorf("unknown task command %q", op)
	}
}

func withinRoot(dir, trustedRoot string) bool {
	if trustedRoot == "" {
		return true
	}
	d, r := filepath.Clean(dir), filepath.Clean(trustedRoot)
	return d == r || strings.HasPrefix(d, r+string(filepath.Separator))
}

// hook runs from Claude Code hooks. It is silent and succeeds where there is no .lookout/
// or when dir is outside trustedRoot, so it can be set globally.
func hook(env cliEnv, event string) error {
	dir, err := projectDir("", env.cwd, "")
	if err != nil {
		return nil
	}
	if !withinRoot(dir, env.trustedRoot) {
		return nil
	}
	store := openLookout(dir)
	if !store.Exists() {
		return nil
	}
	switch event {
	case "start":
		if b, err := store.Brief(false); err == nil {
			fmt.Fprint(env.out, b)
		}
		return nil
	case "stop":
		return stopLog(store, env.agent, env.currentTime())
	}
	return fmt.Errorf("unknown hook %q (want start or stop)", event)
}

// stopLog appends one log line naming the changed files, unless nothing changed or the
// last line already says the same (Stop fires after every turn).
func stopLog(store LookoutStore, agent string, now time.Time) error {
	var files []string
	for _, f := range gitChangedFiles(store.dir) {
		if !strings.HasPrefix(f, lookoutDir+"/") {
			files = append(files, f)
		}
	}
	if len(files) == 0 {
		return nil
	}
	text := "changed: " + strings.Join(files[:min(5, len(files))], ", ")
	if len(files) > 5 {
		text += fmt.Sprintf(" (+%d more)", len(files)-5)
	}
	if agent == "" {
		agent = "claude"
	}
	e := LogEntry{
		Date:  now.Format("2006-01-02"),
		Time:  now.Format("15:04"),
		Agent: agent,
		Text:  text,
	}
	return store.AppendLog(e, true)
}
