package cli

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/knowledge"
	"github.com/rahulsushilsharma/lookout/internal/repo"
)

const claudeLine = "Project memory and tasks: see `.lookout/`, run `lookout brief`."

const hookSnippet = `Claude Code hooks (add to .claude/settings.json yourself; if added globally to ~/.claude/settings.json, set -root ~/projects or $LOOKOUT_ROOT so untrusted repos outside it are ignored):
  "hooks": {
    "SessionStart": [{"hooks": [{"type": "command", "command": "lookout hook start"}]}],
    "Stop": [{"hooks": [{"type": "command", "command": "lookout hook stop"}]}]
  }
Both stay silent in folders without .lookout/.`

type Env struct {
	Root, TrustedRoot, Cwd string
	User, Agent            string
	Now                    func() time.Time
	In                     io.Reader
	Out                    io.Writer
}

func (e Env) currentTime() time.Time {
	if e.Now != nil {
		return e.Now()
	}
	return time.Now()
}

func (e Env) fallbackAgent() string {
	if e.Agent != "" {
		return e.Agent
	}
	return e.User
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
		if st, err := os.Stat(filepath.Join(dir, knowledge.DirName)); err == nil && st.IsDir() {
			return dir, nil
		}
		if dir == filepath.Dir(dir) {
			return cwd, nil // init uses cwd; other commands then report the missing .lookout/
		}
	}
}

func Run(env Env, cmd string, args []string) error {
	switch cmd {
	case "init":
		dir, err := projectDir(env.Root, env.Cwd, firstArg(args))
		if err != nil {
			return err
		}
		return initProject(dir, env.In, env.Out)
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
		dir, err := projectDir(env.Root, env.Cwd, firstArg(rest))
		if err != nil {
			return err
		}
		b, err := knowledge.Open(dir).Brief(full)
		if err != nil {
			return err
		}
		fmt.Fprint(env.Out, b)
		return nil
	case "hook":
		return hook(env, firstArg(args))
	case "task":
		if len(args) < 2 {
			return errors.New(`usage: lookout task add "<title>" [@owner] [#label] | start <id> [@owner] | done <id>`)
		}
		dir, err := projectDir(env.Root, env.Cwd, "")
		if err != nil {
			return err
		}
		msg, err := taskCmd(knowledge.Open(dir), args[0], args[1:], env.fallbackAgent(), env.currentTime())
		if err == nil {
			fmt.Fprintln(env.Out, msg)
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
	files, err := knowledge.Open(dir).Init()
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

func taskCmd(store knowledge.Store, op string, args []string, fallbackAgent string, now time.Time) (string, error) {
	switch op {
	case "add":
		t, err := store.AddTask(strings.Join(args, " "))
		if err != nil {
			return "", err
		}
		return "added " + t.Line(), nil
	case "start":
		id, err := parseTaskID(args[0])
		if err != nil {
			return "", err
		}
		owner := ""
		if len(args) > 1 && strings.HasPrefix(args[1], "@") {
			owner = args[1]
		}
		t, err := store.StartTask(id, owner, fallbackAgent, now)
		if err != nil {
			return "", err
		}
		return "started " + t.Line(), nil
	case "done":
		id, err := parseTaskID(args[0])
		if err != nil {
			return "", err
		}
		t, err := store.CompleteTask(id, fallbackAgent, now)
		if err != nil {
			return "", err
		}
		return "done " + t.Line(), nil
	default:
		return "", fmt.Errorf("unknown task command %q", op)
	}
}

func withinRoot(dir, trustedRoot string) bool {
	if trustedRoot == "" {
		return true
	}
	resolve := func(p string) string {
		if r, err := filepath.EvalSymlinks(p); err == nil {
			return r
		}
		return filepath.Clean(p)
	}
	d, r := resolve(dir), resolve(trustedRoot)
	return d == r || strings.HasPrefix(d, r+string(filepath.Separator))
}

// hook runs from Claude Code hooks. It is silent and succeeds where there is no .lookout/
// or when dir is outside trustedRoot, so it can be set globally.
func hook(env Env, event string) error {
	dir, err := projectDir("", env.Cwd, "")
	if err != nil {
		return nil
	}
	if !withinRoot(dir, env.TrustedRoot) {
		return nil
	}
	store := knowledge.Open(dir)
	if !store.Exists() {
		return nil
	}
	switch event {
	case "start":
		if b, err := store.Brief(false); err == nil {
			fmt.Fprint(env.Out, b)
		}
		return nil
	case "stop":
		return stopNudge(env, dir, store)
	}
	return fmt.Errorf("unknown hook %q (want start or stop)", event)
}

// stopNudge blocks a Claude Code stop once when the repo has uncommitted work but no task in Doing,
// so the agent claims or adds a task instead of leaving the board stale. stop_hook_active prevents a loop.
func stopNudge(env Env, dir string, store knowledge.Store) error {
	if env.In != nil {
		var in struct {
			Active bool `json:"stop_hook_active"`
		}
		if b, _ := io.ReadAll(env.In); json.Unmarshal(b, &in) == nil && in.Active {
			return nil
		}
	}
	if store.HasDoingTask() {
		return nil
	}
	dirty := false
	for _, f := range repo.ChangedFiles(dir) {
		if f != knowledge.DirName && !strings.HasPrefix(f, knowledge.DirName+"/") {
			dirty = true
			break
		}
	}
	if !dirty {
		return nil
	}
	out, _ := json.Marshal(map[string]string{
		"decision": "block",
		"reason":   "lookout: this repo has uncommitted changes but no task in Doing. If this work belongs to a task, run `lookout task start <id> @<agent>` (or `lookout task add \"<title>\" @<agent>` then start it), and `lookout task done <id>` if it is finished. If not, say so in one line and stop.",
	})
	fmt.Fprintln(env.Out, string(out))
	return nil
}
