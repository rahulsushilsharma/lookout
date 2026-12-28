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
	"github.com/rahulsushilsharma/lookout/internal/live"
	"github.com/rahulsushilsharma/lookout/internal/repo"
)

const claudeLine = "Project memory and tasks: see `.lookout/`, run `lookout brief`."

const hookSnippet = `Claude Code hooks (add to .claude/settings.json yourself; if added globally to ~/.claude/settings.json, set -root ~/projects or $LOOKOUT_ROOT so untrusted repos outside it are ignored):
  "hooks": {
    "SessionStart": [{"hooks": [{"type": "command", "command": "lookout hook start"}]}],
    "Stop": [{"hooks": [{"type": "command", "command": "lookout hook stop"}]}]
  }
Both stay silent in folders without .lookout/.
Other agents (Codex, Antigravity, OpenCode, pi): see integrations/ in the lookout repo.`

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
// root, or else the nearest parent of cwd that has .lookout/ or a shared task list.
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
		if knowledge.Open(dir).Exists() {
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
	case "log":
		agent := env.fallbackAgent()
		if len(args) > 0 && len(args[0]) > 1 && args[0][0] == '@' {
			agent, args = args[0][1:], args[1:]
		}
		dir, err := projectDir(env.Root, env.Cwd, "")
		if err != nil {
			return err
		}
		if !knowledge.Open(dir).Exists() {
			return fmt.Errorf("%s has no %s/: run `lookout init`", dir, knowledge.DirName)
		}
		return knowledge.Open(dir).Log(agent, 0, strings.Join(args, " "), env.currentTime())
	case "hook":
		return hook(env, args)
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
		switch {
		case f.From != "":
			fmt.Fprintf(out, "moved  %s\n    to %s\n", f.From, f.Path)
		case f.Created:
			fmt.Fprintf(out, "wrote  %s\n", f.Path)
			if filepath.Base(f.Path) == "direction.md" {
				defer fmt.Fprintln(out, "\nnext: start an agent here; it will draft direction.md and ask you to approve it.")
			}
		default:
			fmt.Fprintf(out, "kept   %s\n", f.Path)
		}
	}
	// CLAUDE.md for Claude Code; AGENTS.md for Codex, Antigravity, OpenCode, pi and others.
	r := bufio.NewReader(in)
	for _, name := range []string{"CLAUDE.md", "AGENTS.md"} {
		cm := filepath.Join(dir, name)
		old, _ := os.ReadFile(cm)
		if strings.Contains(string(old), claudeLine) {
			continue
		}
		fmt.Fprintf(out, "\nAdd this line to %s?\n  %s\n[y/N] ", cm, claudeLine)
		ans, _ := r.ReadString('\n')
		if !strings.EqualFold(strings.TrimSpace(ans), "y") {
			continue
		}
		sep := ""
		if len(old) > 0 && !strings.HasSuffix(string(old), "\n") {
			sep = "\n"
		}
		if err := os.WriteFile(cm, append(old, []byte(sep+claudeLine+"\n")...), 0o644); err != nil {
			return err
		}
		fmt.Fprintln(out, "added.")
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

// hookInput holds the stdin fields lookout reads. Claude Code and Codex send snake_case,
// Antigravity sends camelCase; cwd is the agent's working directory in all three.
type hookInput struct {
	Cwd          string `json:"cwd"`
	ClaudeActive bool   `json:"stop_hook_active"`
	AgyActive    bool   `json:"continuationActive"`
	AgyEvent     string `json:"hookEventName"`
	Transcript   string `json:"transcript_path"` // Claude Code and Codex
}

// readHookInput skips a terminal stdin so a manual `lookout hook start` does not block.
func readHookInput(r io.Reader) (hookInput, bool) {
	var in hookInput
	if r == nil {
		return in, false
	}
	if f, ok := r.(*os.File); ok {
		if st, err := f.Stat(); err != nil || st.Mode()&os.ModeCharDevice != 0 {
			return in, false
		}
	}
	b, _ := io.ReadAll(r)
	return in, json.Unmarshal(b, &in) == nil
}

const stopReason = "lookout: this repo has uncommitted changes and this session has not claimed a task. If this work belongs to a task, run `lookout task start <id> @<agent>` (or `lookout task add \"<title>\" @<agent>` then start it), and `lookout task done <id>` if it is finished. If not, say so in one line and stop."

// hook runs from agent hooks: `lookout hook start|stop [-for claude|codex|agy|text]`.
// Without -for it detects Antigravity from its camelCase stdin, else uses the Claude Code format.
// It is silent and succeeds where there is no .lookout/ or when dir is outside trustedRoot,
// so it can be set globally.
func hook(env Env, args []string) error {
	event, format := firstArg(args), ""
	for i, a := range args {
		if (a == "-for" || a == "--for") && i+1 < len(args) {
			format = args[i+1]
		}
	}
	switch format {
	case "", "claude", "codex", "agy", "text":
	default:
		return fmt.Errorf("unknown hook format %q (want claude, codex, agy or text)", format)
	}
	if event != "start" && event != "stop" {
		return fmt.Errorf("unknown hook %q (want start or stop)", event)
	}
	in, _ := readHookInput(env.In)
	if format == "" {
		format = "claude"
		if in.AgyEvent != "" {
			format = "agy"
		}
	}
	cwd := env.Cwd
	if in.Cwd != "" {
		cwd = in.Cwd // agy runs hooks from the hooks.json folder, not the repo
	}
	dir, err := projectDir("", cwd, "")
	if err != nil || !withinRoot(dir, env.TrustedRoot) {
		return nil
	}
	store := knowledge.Open(dir)
	if !store.Exists() {
		return nil
	}
	if event == "start" {
		b, err := store.Brief(false)
		if err != nil {
			return nil
		}
		if format == "agy" {
			return writeJSON(env.Out, map[string]any{"injectSteps": []any{map[string]any{"systemMessage": map[string]string{"systemMessage": b}}}})
		}
		fmt.Fprint(env.Out, b) // Claude Code and Codex add plain stdout to context
		return nil
	}
	if in.ClaudeActive || in.AgyActive || !needsNudge(dir, store, in.Transcript) {
		return nil
	}
	switch format {
	case "agy":
		return writeJSON(env.Out, map[string]string{"decision": "continue", "reason": stopReason})
	case "text":
		fmt.Fprintln(env.Out, stopReason)
		return nil
	}
	return writeJSON(env.Out, map[string]string{"decision": "block", "reason": stopReason})
}

func writeJSON(w io.Writer, v any) error {
	b, err := json.Marshal(v)
	if err == nil {
		fmt.Fprintln(w, string(b))
	}
	return err
}

// needsNudge is true when this session changed files outside .lookout/ but claimed no task.
// Without a transcript we can read, it asks the weaker question: is anything in Doing at all?
func needsNudge(dir string, store knowledge.Store, transcript string) bool {
	task, start, ok := live.ReadClaim(transcript)
	if ok && store.Claimed(task) || !ok && store.HasDoingTask() {
		return false
	}
	for _, f := range repo.ChangedFiles(dir) {
		if f == knowledge.DirName || strings.HasPrefix(f, knowledge.DirName+"/") {
			continue
		}
		// Older changes are someone else's. A deleted file has no time, so it never counts here.
		if !ok || repo.LastMtime(filepath.Join(dir, f)) >= start {
			return true
		}
	}
	return false
}
