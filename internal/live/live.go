package live

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Reads agent logs already on disk (Claude Code JSONL, agy transcript JSONL). Costs zero agent tokens.

const (
	maxActions = 15
	dayMs      = int64(24 * time.Hour / time.Millisecond)
)

var spaces = regexp.MustCompile(`\s+`)

func lines(s string) []string {
	out := []string{}
	for _, l := range strings.Split(s, "\n") {
		if l != "" {
			out = append(out, l)
		}
	}
	return out
}

type Action struct {
	T int64  `json:"t"`
	A string `json:"a"`
}

type Session struct {
	Agent   string   `json:"agent"`
	ID      string   `json:"id"`
	Project string   `json:"project"`
	Prompt  string   `json:"prompt"`
	Last    int64    `json:"last"`
	Actions []Action `json:"actions"`
	Files   []string `json:"files"`
	Model   string   `json:"model,omitempty"`
	Tokens  Tokens   `json:"tokens"`
	Ctx     int64    `json:"ctx,omitempty"` // context size: prompt tokens of the latest main-thread turn
	Subs    []Sub    `json:"subs,omitempty"`
	Task    int      `json:"task,omitempty"` // last task this session claimed with `lookout task start`
	lastMsg string   // Claude repeats usage on every line of one message; count it once
	first   int64
}

// Sub is one subagent a Claude session started, read from subagents/<id>.jsonl and its .meta.json.
type Sub struct {
	ID      string `json:"id"`
	Type    string `json:"type,omitempty"`
	Desc    string `json:"desc,omitempty"`
	Model   string `json:"model,omitempty"`
	Done    bool   `json:"done"`
	Start   int64  `json:"start"`
	Last    int64  `json:"last"`
	Act     string `json:"act,omitempty"`
	Tokens  Tokens `json:"tokens"`
	lastMsg string
	meta    bool // meta read at least once
}

// Tokens sums model usage over a session, as reported in the agent's own log.
type Tokens struct {
	In         int64 `json:"in"`         // uncached input
	CacheRead  int64 `json:"cacheRead"`  // input served from prompt cache
	CacheWrite int64 `json:"cacheWrite"` // input written to prompt cache (Claude only)
	Out        int64 `json:"out"`
}

type Config struct {
	Root, Home string
	ClaudeDir  string
	AgyBrain   string
	Now        func() time.Time
}

func DefaultConfig(root, home string) Config {
	return Config{
		Root:      root,
		Home:      home,
		ClaudeDir: filepath.Join(home, ".claude/projects"),
		AgyBrain:  filepath.Join(home, ".gemini/antigravity-cli/brain"),
		Now:       time.Now,
	}
}

type sessionSource interface {
	poll(l *Live, b *pollBatch)
}

// Live holds session state. Poll runs under pollMu and publishes snapshots under snapMu so
// HTTP reads via Recent never stall on disk I/O.
type Live struct {
	root    string
	now     func() time.Time
	sources []sessionSource

	pollMu   sync.Mutex
	sessions map[string]*Session
	tailer   fileTailer

	snapMu    sync.RWMutex
	published map[string]Session
}

type pollBatch struct {
	changed       map[string]bool
	dirtyProjects map[string]bool
}

func New(cfg Config) *Live {
	if cfg.ClaudeDir == "" {
		cfg.ClaudeDir = filepath.Join(cfg.Home, ".claude/projects")
	}
	if cfg.AgyBrain == "" {
		cfg.AgyBrain = filepath.Join(cfg.Home, ".gemini/antigravity-cli/brain")
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	sources := []sessionSource{
		&claudeSource{dir: cfg.ClaudeDir},
		&agyTranscriptSource{brainDir: cfg.AgyBrain},
	}
	return &Live{
		root:      cfg.Root,
		now:       cfg.Now,
		sources:   sources,
		sessions:  map[string]*Session{},
		tailer:    fileTailer{files: map[string]*tail{}, now: cfg.Now},
		published: map[string]Session{},
	}
}

func newSession(agent, id string) *Session {
	return &Session{Agent: agent, ID: id, Project: "?", Actions: []Action{}, Files: []string{}}
}

func (l *Live) projectOf(cwd string) string {
	if strings.HasPrefix(cwd, l.root+"/") {
		return strings.SplitN(cwd[len(l.root)+1:], "/", 2)[0]
	}
	if cwd == l.root {
		return "(projects root)"
	}
	return filepath.Base(cwd)
}

// clip collapses whitespace and cuts to n runes.
func clip(s string, n int) string {
	s = strings.TrimSpace(spaces.ReplaceAllString(s, " "))
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

func (l *Live) sess(agent, id string) *Session {
	s := l.sessions[id]
	if s == nil {
		s = newSession(agent, id)
		l.sessions[id] = s
	}
	return s
}

func act(s *Session, t int64, a string) {
	s.Actions = append(s.Actions, Action{t, a})
	if len(s.Actions) > maxActions {
		s.Actions = s.Actions[1:]
	}
}

func (l *Live) touch(b *pollBatch, s *Session, t int64) {
	if t > s.Last {
		s.Last = t
	}
	if t > 0 && (s.first == 0 || t < s.first) {
		s.first = t
	}
	if b == nil {
		return
	}
	b.changed[s.ID] = true
	if s.Project != "?" {
		b.dirtyProjects[s.Project] = true
	}
}

func (l *Live) addFile(s *Session, f any) {
	p, ok := f.(string)
	if !ok || p == "" {
		return
	}
	p = strings.TrimPrefix(p, l.root+"/")
	out := []string{p}
	for _, x := range s.Files {
		if x != p && len(out) < 10 {
			out = append(out, x)
		}
	}
	s.Files = out
}

// ---- Claude Code JSONL ----

func str(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func toolText(name string, in map[string]any) string {
	for _, k := range []string{"description", "file_path", "pattern", "command", "prompt", "url", "query", "skill"} {
		if v, ok := in[k]; ok && v != nil {
			return name + ": " + clip(fmt.Sprint(v), 110)
		}
	}
	return name + ": "
}

var editTools = regexp.MustCompile(`^(Edit|Write|NotebookEdit)$`)

var taskStart = regexp.MustCompile(`\blookout\s+task\s+start\s+T?(\d+)\b`)

// claim links a session to the task it starts, so the dashboard can tell which tasks are being worked on.
func claim(s *Session, cmd any) {
	if m := taskStart.FindStringSubmatch(str(cmd)); m != nil {
		if n, err := strconv.Atoi(m[1]); err == nil {
			s.Task = n
		}
	}
}

// ReadClaim reads one Claude Code transcript: the last task the session claimed (0 if none) and when
// the session began, in ms. ok is false when the file is missing or in another agent's format.
func ReadClaim(path string) (task int, start int64, ok bool) {
	b, err := os.ReadFile(path)
	if err != nil {
		return 0, 0, false
	}
	l, s := New(Config{}), newSession("claude", "")
	for _, line := range lines(string(b)) {
		l.claudeLine(nil, s, line)
	}
	return s.Task, s.first, s.first > 0
}

func (l *Live) claudeLine(b *pollBatch, s *Session, line string) {
	var e struct {
		Type          string          `json:"type"`
		Timestamp     string          `json:"timestamp"`
		Cwd           string          `json:"cwd"`
		IsMeta        bool            `json:"isMeta"`
		ToolUseResult json.RawMessage `json:"toolUseResult"`
		Message       struct {
			ID      string          `json:"id"`
			Model   string          `json:"model"`
			Content json.RawMessage `json:"content"`
			Usage   *struct {
				In         int64 `json:"input_tokens"`
				Out        int64 `json:"output_tokens"`
				CacheRead  int64 `json:"cache_read_input_tokens"`
				CacheWrite int64 `json:"cache_creation_input_tokens"`
			} `json:"usage"`
		} `json:"message"`
	}
	if json.Unmarshal([]byte(line), &e) != nil || (e.Type != "assistant" && e.Type != "user") {
		return
	}
	var t int64
	if ts, err := time.Parse(time.RFC3339Nano, e.Timestamp); err == nil {
		t = ts.UnixMilli()
	}
	if e.Cwd != "" {
		s.Project = l.projectOf(e.Cwd)
	}
	var text string
	var parts []map[string]any
	if json.Unmarshal(e.Message.Content, &text) != nil {
		_ = json.Unmarshal(e.Message.Content, &parts) // neither shape: no text to show
	}
	if e.Type == "user" {
		if text == "" {
			for _, x := range parts {
				if x["type"] == "text" {
					text = str(x["text"])
					break
				}
			}
		}
		noResult := len(e.ToolUseResult) == 0 || string(e.ToolUseResult) == "null"
		if text != "" && !strings.HasPrefix(text, "<") && !e.IsMeta && noResult {
			s.Prompt = clip(text, 160)
		}
	} else {
		if m := e.Message; m.Usage != nil && (m.ID == "" || m.ID != s.lastMsg) {
			s.lastMsg = m.ID
			s.Tokens.In += m.Usage.In
			s.Tokens.Out += m.Usage.Out
			s.Tokens.CacheRead += m.Usage.CacheRead
			s.Tokens.CacheWrite += m.Usage.CacheWrite
			s.Ctx = m.Usage.In + m.Usage.CacheRead + m.Usage.CacheWrite
		}
		if e.Message.Model != "" && !strings.HasPrefix(e.Message.Model, "<") {
			s.Model = e.Message.Model
		}
		for _, x := range parts {
			switch x["type"] {
			case "tool_use":
				in, _ := x["input"].(map[string]any)
				name := str(x["name"])
				act(s, t, toolText(name, in))
				claim(s, in["command"])
				if editTools.MatchString(name) && in != nil {
					l.addFile(s, in["file_path"])
				}
			case "text":
				if tx := str(x["text"]); strings.TrimSpace(tx) != "" {
					act(s, t, "💬 "+clip(tx, 110))
				}
			}
		}
	}
	l.touch(b, s, t)
}

// tail tracks how far a JSONL file has been read.
type tail struct {
	off       int64
	partial   string
	skipFirst bool
}

type fileTailer struct {
	files map[string]*tail
	now   func() time.Time
}

// readNew returns complete lines added to file since the last call.
func (ft *fileTailer) readNew(file string) []string {
	st, err := os.Stat(file)
	if err != nil {
		return nil
	}
	size := st.Size()
	tl := ft.files[file]
	if tl == nil {
		// first sight: files touched in the last 24h are read whole, so token totals cover the session; older ones from the end
		tl = &tail{off: size}
		if ft.now().Sub(st.ModTime()) < 24*time.Hour {
			tl.off = 0
		}
		tl.skipFirst = tl.off > 0 && tl.off < size
		ft.files[file] = tl
	}
	if size < tl.off { // truncated
		tl.off, tl.partial = 0, ""
	}
	if size == tl.off {
		return nil
	}
	f, err := os.Open(file)
	if err != nil {
		return nil
	}
	defer f.Close()
	buf := make([]byte, size-tl.off)
	n, _ := io.ReadFull(io.NewSectionReader(f, tl.off, size-tl.off), buf)
	tl.off += int64(n)
	text := tl.partial + string(buf[:n])
	if tl.skipFirst { // drop the cut first line
		tl.skipFirst = false
		if i := strings.IndexByte(text, '\n'); i >= 0 {
			text = text[i+1:]
		} else {
			text = ""
		}
	}
	ls := strings.Split(text, "\n")
	tl.partial = ls[len(ls)-1] // keep unfinished last line for next read
	return lines(strings.Join(ls[:len(ls)-1], "\n"))
}

func (l *Live) readNew(file string) []string {
	return l.tailer.readNew(file)
}

type claudeSource struct {
	dir string
}

func (c *claudeSource) poll(l *Live, b *pollBatch) {
	dirs, err := os.ReadDir(c.dir)
	if err != nil {
		return
	}
	for _, d := range dirs {
		dir := filepath.Join(c.dir, d.Name())
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			f := e.Name()
			if strings.HasSuffix(f, ".jsonl") {
				if ls := l.readNew(filepath.Join(dir, f)); len(ls) > 0 {
					s := l.sess("claude", strings.TrimSuffix(f, ".jsonl"))
					for _, x := range ls {
						l.claudeLine(b, s, x)
					}
				}
			} else if e.IsDir() {
				l.pollSubagents(b, filepath.Join(dir, f, "subagents"), f)
			}
		}
	}
}

// Subagent steps go to the parent session, marked with ↳, and each subagent also gets its own Sub record.
func (l *Live) pollSubagents(b *pollBatch, dir, id string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		subID, ok := strings.CutSuffix(e.Name(), ".jsonl")
		if !ok {
			continue
		}
		ls := l.readNew(filepath.Join(dir, e.Name()))
		s := l.sessions[id]
		var sub *Sub
		if s != nil {
			sub = s.findSub(subID)
		}
		if sub == nil {
			if len(ls) == 0 {
				continue
			}
			s = l.sess("claude", id)
			s.Subs = append(s.Subs, Sub{ID: subID})
			sub = &s.Subs[len(s.Subs)-1]
		}
		metaChanged := readSubMeta(filepath.Join(dir, subID+".meta.json"), sub)
		if len(ls) == 0 {
			if metaChanged {
				l.touch(b, s, s.Last)
			}
			continue
		}
		tmp := newSession("claude", id)
		tmp.Project, tmp.lastMsg = s.Project, sub.lastMsg
		for _, x := range ls {
			l.claudeLine(nil, tmp, x)
		}
		sub.lastMsg = tmp.lastMsg
		addTokens(&sub.Tokens, tmp.Tokens)
		if tmp.Model != "" {
			sub.Model = tmp.Model
		}
		if sub.Start == 0 || (tmp.first > 0 && tmp.first < sub.Start) {
			sub.Start = tmp.first
		}
		sub.Last = max(sub.Last, tmp.Last)
		if n := len(tmp.Actions); n > 0 {
			sub.Act = tmp.Actions[n-1].A
		}
		for _, a := range tmp.Actions {
			act(s, a.T, "↳ "+a.A)
		}
		for i := len(tmp.Files) - 1; i >= 0; i-- {
			l.addFile(s, tmp.Files[i])
		}
		addTokens(&s.Tokens, tmp.Tokens)
		if s.Model == "" && tmp.Model != "" {
			s.Model = tmp.Model
		}
		if s.Project == "?" {
			s.Project = tmp.Project
		}
		l.touch(b, s, tmp.Last)
	}
}

func (s *Session) findSub(id string) *Sub {
	for i := range s.Subs {
		if s.Subs[i].ID == id {
			return &s.Subs[i]
		}
	}
	return nil
}

func addTokens(dst *Tokens, t Tokens) {
	dst.In += t.In
	dst.CacheRead += t.CacheRead
	dst.CacheWrite += t.CacheWrite
	dst.Out += t.Out
}

// readSubMeta fills type, description and the finished flag from Claude Code's undocumented
// meta file; a missing or changed file leaves the record as it is. Reports whether anything changed.
func readSubMeta(path string, sub *Sub) bool {
	if sub.Done {
		return false
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return false
	}
	var m struct {
		AgentType   string `json:"agentType"`
		Description string `json:"description"`
		Model       string `json:"model"`
		Finished    bool   `json:"finished"`
	}
	if json.Unmarshal(raw, &m) != nil {
		return false
	}
	changed := !sub.meta || m.Finished
	sub.meta = true
	sub.Type, sub.Desc, sub.Done = m.AgentType, clip(m.Description, 120), m.Finished
	if sub.Model == "" {
		sub.Model = m.Model
	}
	return changed
}

func agyArgs(name string, a map[string]any) string {
	d := ""
	for _, k := range []string{"CommandLine", "TargetFile", "AbsolutePath", "Path", "SearchPath", "Query", "query", "Url", "ToolName", "Prompt", "Message", "Action"} {
		if v, ok := a[k]; ok && v != nil {
			d = fmt.Sprint(v)
			goto done
		}
	}
	if steps, ok := a["steps"].([]any); ok && len(steps) > 0 {
		pick := steps[len(steps)-1]
		for _, x := range steps {
			if m, ok := x.(map[string]any); ok && m["status"] != "done" {
				pick = x
				break
			}
		}
		if m, ok := pick.(map[string]any); ok {
			d = str(m["title"])
		}
		goto done
	}
	d = str(a["plan"])
done:
	return name + ": " + clip(d, 110)
}

var writeTool = regexp.MustCompile(`write|edit|replace`)

type agyTranscriptSource struct {
	brainDir string
}

func (a *agyTranscriptSource) poll(l *Live, b *pollBatch) {
	ids, _ := os.ReadDir(a.brainDir)
	for _, d := range ids {
		if tp := filepath.Join(a.brainDir, d.Name(), ".system_generated/logs/transcript.jsonl"); d.IsDir() && fileExists(tp) {
			if ls := l.readNew(tp); len(ls) > 0 {
				l.applyAgyTranscript(b, d.Name(), ls)
			}
		}
	}
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

func (l *Live) agyTool(s *Session, t int64, name string, a map[string]any) {
	act(s, t, agyArgs(name, a))
	claim(s, a["CommandLine"])
	if writeTool.MatchString(name) {
		for _, k := range []string{"TargetFile", "AbsolutePath", "Path"} {
			if a[k] != nil {
				l.addFile(s, a[k])
				break
			}
		}
	}
}

var userReq = regexp.MustCompile(`(?s)<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>`)

// applyAgyTranscript applies new lines of brain/<id>/.system_generated/logs/transcript.jsonl.
func (l *Live) applyAgyTranscript(b *pollBatch, id string, ls []string) *Session {
	s := l.sess("agy", id)
	for _, line := range ls {
		var st struct {
			Type      string `json:"type"`
			CreatedAt string `json:"created_at"`
			Content   string `json:"content"`
			Model     string `json:"model"`
			In        int64  `json:"input_tokens"`
			CacheRead int64  `json:"cache_read_tokens"`
			Out       int64  `json:"output_tokens"`
			ToolCalls []struct {
				Name string                     `json:"name"`
				Args map[string]json.RawMessage `json:"args"`
			} `json:"tool_calls"`
		}
		if json.Unmarshal([]byte(line), &st) != nil {
			continue
		}
		var t int64
		if ts, err := time.Parse(time.RFC3339, st.CreatedAt); err == nil {
			t = ts.UnixMilli()
		}
		for _, c := range st.ToolCalls {
			a := map[string]any{}
			for k, raw := range c.Args {
				var v any
				_ = json.Unmarshal(raw, &v)    // unparsable arg: v stays nil and is skipped
				if str, ok := v.(string); ok { // args are JSON-encoded inside strings
					var inner any
					if json.Unmarshal([]byte(str), &inner) == nil {
						v = inner
					}
				}
				a[k] = v
				if s.Project == "?" { // agy logs no cwd: take the first path under root from tool args
					if sv, ok := v.(string); ok {
						if i := strings.Index(sv, l.root+"/"); i >= 0 {
							s.Project = l.projectOf(strings.FieldsFunc(sv[i:], func(r rune) bool { return strings.ContainsRune(" \t\n\"'`;|&<>()", r) })[0])
						}
					}
				}
			}
			l.agyTool(s, t, c.Name, a)
		}
		if st.Type == "PLANNER_RESPONSE" {
			s.Tokens.In += st.In
			s.Tokens.CacheRead += st.CacheRead
			s.Tokens.Out += st.Out
			s.Ctx = st.In + st.CacheRead
			if st.Model != "" {
				s.Model = st.Model
			}
			if len(st.ToolCalls) == 0 && strings.TrimSpace(st.Content) != "" {
				act(s, t, "💬 "+clip(strings.Join(strings.Fields(st.Content), " "), 110))
			}
		}
		if st.Type == "USER_INPUT" {
			p := st.Content
			if m := userReq.FindStringSubmatch(p); m != nil {
				p = m[1]
			}
			s.Prompt = clip(strings.Join(strings.Fields(p), " "), 160)
		}
		l.touch(b, s, t)
	}
	return s
}

// Poll reads any new agent log entries and returns the changed sessions and dirty project names.
func (l *Live) Poll() (changed []Session, dirtyProjects []string) {
	b := &pollBatch{
		changed:       map[string]bool{},
		dirtyProjects: map[string]bool{},
	}

	l.pollMu.Lock()
	for _, src := range l.sources {
		src.poll(l, b)
	}

	changed = make([]Session, 0, len(b.changed))
	for id := range b.changed {
		changed = append(changed, copySession(l.sessions[id]))
	}
	dirtyProjects = make([]string, 0, len(b.dirtyProjects))
	for p := range b.dirtyProjects {
		dirtyProjects = append(dirtyProjects, p)
	}
	l.pollMu.Unlock()

	if len(changed) > 0 {
		l.snapMu.Lock()
		for _, s := range changed {
			l.published[s.ID] = s
		}
		l.snapMu.Unlock()
	}
	return changed, dirtyProjects
}

func copySession(s *Session) Session {
	c := *s
	c.Actions = append([]Action{}, s.Actions...)
	c.Files = append([]string{}, s.Files...)
	c.Subs = append([]Sub(nil), s.Subs...)
	return c
}

// Recent lists sessions active in the last 24h, newest first.
func (l *Live) Recent() []Session {
	l.snapMu.RLock()
	defer l.snapMu.RUnlock()
	out := []Session{}
	now := l.now().UnixMilli()
	for _, s := range l.published {
		if now-s.Last < dayMs && len(s.Actions) > 0 {
			out = append(out, copySession(&s))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Last > out[j].Last })
	return out
}
