package knowledge

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/repo"
)

const (
	DirName     = ".lookout"
	memoryBlurb = "Decisions, gotchas and conventions not obvious from the code."
	BriefCap    = 8000 // keeps the brief near 2k tokens (~4 chars per token)
)

var ErrLogTextRequired = errors.New("log text is required")

var starterFiles = []struct{ name, body string }{
	{"direction.md", "# Direction\n\n## Goal\n(one or two lines: what this project is for)\n\n## Current focus\n(what matters now)\n\n## Out of scope\n(what not to do)\n"},
	{"tasks.md", "# Tasks\n\n## Open\n\n## Doing\n\n## Done\n"},
	{"memory.md", "# Memory\n\n" + memoryBlurb + "\n"},
	{"log.md", "# Log\n\n"},
}

// Task is one checkbox line in tasks.md. The section it sits under gives its state.
type Task struct {
	ID     int      `json:"id"` // 0 when a hand-written line has no T<n> yet
	Title  string   `json:"title"`
	Owner  string   `json:"owner,omitempty"`  // without "@"
	Labels []string `json:"labels,omitempty"` // without "#"
	Date   string   `json:"date,omitempty"`   // YYYY-MM-DD, set on Done tasks
	Done   bool     `json:"done,omitempty"`   // checkbox ticked
	Extra  []string `json:"extra,omitempty"`  // non-task lines after it (notes, sub-bullets), kept verbatim
}

// Section is one "## Name" block of tasks.md, in file order.
type Section struct {
	Name  string // as written, e.g. "Open"
	Tasks []Task
	Lead  []string // non-task lines before the first task, kept verbatim
}

// TaskFile is a parsed tasks.md. Lines before the first "##" heading go in Head.
type TaskFile struct {
	Head     []string
	Sections []Section
}

var (
	taskRe = regexp.MustCompile(`^\s*[-*]\s+\[([ xX])\]\s*(.*)$`)
	idRe   = regexp.MustCompile(`^T(\d+)$`)
	dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

// ParseTasks reads tasks.md text. It accepts hand edits: missing IDs, any token order,
// "*" bullets, extra sections and free text. Nothing is dropped.
func ParseTasks(src string) TaskFile {
	var f TaskFile
	for _, line := range strings.Split(strings.TrimRight(src, "\n"), "\n") {
		if name, ok := strings.CutPrefix(line, "## "); ok {
			for len(f.Sections) == 0 && len(f.Head) > 0 && f.Head[len(f.Head)-1] == "" {
				f.Head = f.Head[:len(f.Head)-1]
			}
			f.Sections = append(f.Sections, Section{Name: strings.TrimSpace(name)})
			continue
		}
		if len(f.Sections) == 0 {
			if line != "" || len(f.Head) > 0 {
				f.Head = append(f.Head, line)
			}
			continue
		}
		s := &f.Sections[len(f.Sections)-1]
		if m := taskRe.FindStringSubmatch(line); m != nil && !strings.HasPrefix(line, " ") && !strings.HasPrefix(line, "\t") {
			t := parseTaskBody(m[2])
			t.Done = m[1] != " "
			s.Tasks = append(s.Tasks, t)
			continue
		}
		if line == "" {
			continue // blank lines are layout; Format puts them back
		}
		if n := len(s.Tasks); n > 0 {
			s.Tasks[n-1].Extra = append(s.Tasks[n-1].Extra, line)
		} else {
			s.Lead = append(s.Lead, line)
		}
	}
	return f
}

func parseTaskBody(body string) Task {
	var t Task
	var words []string
	for i, w := range strings.Fields(body) {
		switch {
		case i == 0 && idRe.MatchString(w):
			t.ID, _ = strconv.Atoi(w[1:])
		case len(w) > 1 && w[0] == '@' && t.Owner == "":
			t.Owner = w[1:]
		case len(w) > 1 && w[0] == '#':
			t.Labels = append(t.Labels, w[1:])
		case dateRe.MatchString(w) && t.Date == "":
			t.Date = w
		default:
			words = append(words, w)
		}
	}
	t.Title = strings.Join(words, " ")
	return t
}

// Format writes the file back in canonical form.
func (f TaskFile) Format() string {
	var b strings.Builder
	for _, l := range f.Head {
		b.WriteString(l)
		b.WriteString("\n")
	}
	for i, s := range f.Sections {
		if i > 0 || len(f.Head) > 0 {
			b.WriteString("\n")
		}
		b.WriteString("## ")
		b.WriteString(s.Name)
		b.WriteString("\n")
		for _, l := range s.Lead {
			b.WriteString(l)
			b.WriteString("\n")
		}
		for _, t := range s.Tasks {
			b.WriteString(t.Line())
			b.WriteString("\n")
			for _, l := range t.Extra {
				b.WriteString(l)
				b.WriteString("\n")
			}
		}
	}
	return b.String()
}

// Body formats the task text without the "- [ ] " checkbox prefix.
func (t Task) Body() string {
	var parts []string
	if t.ID > 0 {
		parts = append(parts, "T"+strconv.Itoa(t.ID))
	}
	if t.Title != "" {
		parts = append(parts, t.Title)
	}
	if t.Owner != "" {
		parts = append(parts, "@"+t.Owner)
	}
	for _, l := range t.Labels {
		parts = append(parts, "#"+l)
	}
	if t.Date != "" {
		parts = append(parts, t.Date)
	}
	return strings.Join(parts, " ")
}

// Line formats the task as a canonical markdown checkbox line.
func (t Task) Line() string {
	box := "- [ ] "
	if t.Done {
		box = "- [x] "
	}
	b := t.Body()
	if b == "" {
		return strings.TrimSpace(box)
	}
	return box + b
}

// Section returns the section with this name (case ignored), or nil.
func (f *TaskFile) Section(name string) *Section {
	for i := range f.Sections {
		if strings.EqualFold(f.Sections[i].Name, name) {
			return &f.Sections[i]
		}
	}
	return nil
}

// section returns the named section, adding it if the file lacks it.
func (f *TaskFile) section(name string) *Section {
	if s := f.Section(name); s != nil {
		return s
	}
	f.Sections = append(f.Sections, Section{Name: name})
	return &f.Sections[len(f.Sections)-1]
}

// take removes task id from whatever section holds it.
func (f *TaskFile) take(id int) (Task, bool) {
	for i := range f.Sections {
		ts := f.Sections[i].Tasks
		for j, t := range ts {
			if t.ID == id {
				f.Sections[i].Tasks = append(ts[:j:j], ts[j+1:]...) //nolint:gocritic // ts[:j:j] copies, so the parsed slice is not mutated
				return t, true
			}
		}
	}
	return Task{}, false
}

// MaxID is the highest task ID in any section; the next new task gets MaxID()+1.
func (f TaskFile) MaxID() int {
	n := 0
	for _, s := range f.Sections {
		for _, t := range s.Tasks {
			n = max(n, t.ID)
		}
	}
	return n
}

// LogEntry is one line of log.md: "2026-12-08 14:02 @claude T9 text".
type LogEntry struct {
	Date  string `json:"date"`
	Time  string `json:"time,omitempty"`
	Agent string `json:"agent,omitempty"`
	Task  int    `json:"task,omitempty"` // 0 if the line names no task
	Text  string `json:"text"`
}

var logRe = regexp.MustCompile(`^(?:[-*]\s+)?(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}:\d{2}))?\s+(?:@(\S+)\s+)?(?:T(\d+)\s+)?(.*)$`)

// ParseLog returns entries in file order. Lines that don't start with a date are skipped.
func ParseLog(src string) []LogEntry {
	var out []LogEntry
	for _, line := range strings.Split(src, "\n") {
		m := logRe.FindStringSubmatch(strings.TrimSpace(line))
		if m == nil {
			continue
		}
		id, _ := strconv.Atoi(m[4])
		out = append(out, LogEntry{Date: m[1], Time: m[2], Agent: m[3], Task: id, Text: m[5]})
	}
	return out
}

func (e LogEntry) line() string {
	parts := []string{e.Date}
	for _, p := range []string{e.Time, at(e.Agent)} {
		if p != "" {
			parts = append(parts, p)
		}
	}
	if e.Task > 0 {
		parts = append(parts, "T"+strconv.Itoa(e.Task))
	}
	return strings.Join(append(parts, e.Text), " ")
}

func at(s string) string {
	if s == "" {
		return ""
	}
	return "@" + s
}

// Look is a project's knowledge as the dashboard shows it. Nil when the folder has none.
type Look struct {
	Direction string     `json:"direction"` // first real line of direction.md
	DirText   string     `json:"dirText"`   // whole direction.md
	Open      []Task     `json:"open"`
	Doing     []Task     `json:"doing"`
	Done      []Task     `json:"done"`
	Done7     int        `json:"done7"` // Done tasks dated in the last 7 days
	Memory    string     `json:"memory"`
	Log       []LogEntry `json:"log"` // last 10
	Map       string     `json:"map"` // StructureMap, generated on each scan
}

// InitFile describes one starter file checked, created or moved by Store.Init.
type InitFile struct {
	Path    string
	Created bool
	From    string // old path, when Init moved the file
}

// Store manages one project's knowledge files, enforcing file locks and log invariants.
// direction.md and memory.md live in .lookout/, versioned with the code. tasks.md and log.md live in
// the repo's shared .git/lookout/, so every branch and worktree sees one task list.
type Store struct {
	dir string
}

// Open returns a Store for the project at dir.
func Open(dir string) Store { return Store{dir: dir} }

// path returns where a knowledge file is now. Repos that have not run `lookout init` since the move
// keep tasks.md and log.md in .lookout/ until they do.
func (s Store) path(name string) string {
	if p := s.sharedPath(name); p != "" {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return filepath.Join(s.dir, DirName, name)
}

// sharedPath is where tasks.md and log.md belong in a git repo, "" for other files and outside git.
func (s Store) sharedPath(name string) string {
	if name != "tasks.md" && name != "log.md" {
		return ""
	}
	if git := repo.CommonDir(s.dir); git != "" {
		return filepath.Join(git, "lookout", name)
	}
	return ""
}

// Exists is also true in a worktree or old branch without .lookout/ whose repo has a shared task list.
func (s Store) Exists() bool {
	if st, err := os.Stat(filepath.Join(s.dir, DirName)); err == nil && st.IsDir() {
		return true
	}
	p := s.sharedPath("tasks.md")
	if p == "" {
		return false
	}
	_, err := os.Stat(p)
	return err == nil
}

func (s Store) HasDoingTask() bool {
	tf := ParseTasks(s.readFile("tasks.md"))
	sec := tf.Section("Doing")
	return sec != nil && len(sec.Tasks) > 0
}

// Claimed reports whether task id is in Doing or Done, so a session that claimed it did its part.
func (s Store) Claimed(id int) bool {
	tf := ParseTasks(s.readFile("tasks.md"))
	for _, name := range []string{"Doing", "Done"} {
		if sec := tf.Section(name); sec != nil {
			for _, t := range sec.Tasks {
				if id > 0 && t.ID == id {
					return true
				}
			}
		}
	}
	return false
}

func (s Store) readFile(name string) string {
	b, _ := os.ReadFile(s.path(name))
	return strings.TrimSpace(string(b))
}

// Init creates missing files and moves tasks.md and log.md out of .lookout/ into the shared folder.
// It never overwrites: once the shared file exists, a copy that an old branch brings back is left alone and unused.
func (s Store) Init() ([]InitFile, error) {
	if err := os.MkdirAll(filepath.Join(s.dir, DirName), 0o755); err != nil {
		return nil, err
	}
	res := make([]InitFile, 0, len(starterFiles))
	for _, f := range starterFiles {
		local := filepath.Join(s.dir, DirName, f.name)
		p, body, from := local, []byte(f.body), ""
		if shared := s.sharedPath(f.name); shared != "" {
			if err := os.MkdirAll(filepath.Dir(shared), 0o755); err != nil {
				return nil, err
			}
			p = shared
			if old, err := os.ReadFile(local); err == nil {
				body, from = old, local
			} else if !os.IsNotExist(err) {
				return nil, err // unreadable, not missing: a starter file would hide it
			}
		}
		created, err := writeNew(p, body)
		if err != nil {
			return nil, err
		}
		if !created {
			from = ""
		}
		if from != "" {
			if err := os.Remove(from); err != nil {
				return nil, err
			}
		}
		res = append(res, InitFile{Path: p, Created: created, From: from})
	}
	return res, nil
}

// writeNew writes body to p unless p exists.
func writeNew(p string, body []byte) (bool, error) {
	fh, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if os.IsExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	_, err = fh.Write(body)
	if cerr := fh.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(p) // a half-written file would be taken for the real list
		return false, err
	}
	return true, nil
}

func (s Store) Read(now time.Time) *Look {
	if !s.Exists() {
		return nil
	}
	l := &Look{DirText: s.readFile("direction.md"), Memory: s.readFile("memory.md")}
	for _, line := range strings.Split(l.DirText, "\n") {
		if t := strings.TrimSpace(line); t != "" && !strings.HasPrefix(t, "#") && !strings.HasPrefix(t, "(") {
			l.Direction = t // "(" skips init's fill-in prompts
			break
		}
	}
	tf := ParseTasks(s.readFile("tasks.md"))
	if sec := tf.Section("Open"); sec != nil {
		l.Open = sec.Tasks
	}
	if sec := tf.Section("Doing"); sec != nil {
		l.Doing = sec.Tasks
	}
	week := now.AddDate(0, 0, -7).Format("2006-01-02")
	if sec := tf.Section("Done"); sec != nil {
		l.Done = sec.Tasks
		for _, t := range sec.Tasks {
			if t.Date >= week {
				l.Done7++
			}
		}
	}
	logEntries := ParseLog(s.readFile("log.md"))
	l.Log = logEntries[max(0, len(logEntries)-10):]
	l.Map = repo.StructureMap(s.dir)
	return l
}

func (s Store) Brief(full bool) (string, error) {
	if !s.Exists() {
		return "", fmt.Errorf("%s has no %s/: run `lookout init`", s.dir, DirName)
	}
	// rank: which part gets trimmed first when over the cap (0 = never trimmed)
	type part struct {
		text string
		rank int
	}
	var parts []part
	add := func(text string, rank int) {
		if text != "" {
			parts = append(parts, part{text, rank})
		}
	}
	add(fmt.Sprintf("# Lookout brief: %s\n", filepath.Base(s.dir)), 0)
	add(briefWorkflow, 0)
	if d := s.readFile("direction.md"); unfilled(d) {
		add("# Direction\nNot set yet. Do this first, before any other task:\n1. Read README, docs and the code layout.\n2. Draft Goal (1-2 lines), Current focus, Out of scope.\n3. Show the draft to the human and ask them to approve or edit it.\n4. Only after approval, write it to `.lookout/direction.md`, replacing the `(...)` lines.\n", 0)
	} else {
		add(d+"\n", 5)
	}
	tf := ParseTasks(s.readFile("tasks.md"))
	for _, name := range []string{"Doing", "Open"} {
		if sec := tf.Section(name); sec != nil && len(sec.Tasks) > 0 {
			var b strings.Builder
			fmt.Fprintf(&b, "## Tasks: %s\n", name)
			for _, t := range sec.Tasks {
				b.WriteString(t.Line())
				b.WriteString("\n")
			}
			add(b.String(), map[string]int{"Doing": 0, "Open": 4}[name])
		}
	}
	if m := s.readFile("memory.md"); !unfilled(m) {
		add(m+"\n", 1)
	}
	if l := ParseLog(s.readFile("log.md")); len(l) > 0 {
		var b strings.Builder
		b.WriteString("## Recent log\n")
		for i := len(l) - 1; i >= max(0, len(l)-10); i-- { // newest first, so trimming drops the oldest
			b.WriteString(l[i].line())
			b.WriteString("\n")
		}
		add(b.String(), 3)
	}
	add(repo.StructureMap(s.dir), 2)
	add(repo.BriefSummary(s.dir), 0)

	total := 0
	for _, p := range parts {
		total += len(p.text)
	}
	if !full {
		const note = "[trimmed: run `lookout brief --full`]\n"
		for rank := 1; rank <= 5 && total > BriefCap; rank++ {
			for i := range parts {
				p := &parts[i]
				if p.rank != rank || total <= BriefCap {
					continue
				}
				keep := max(0, len(p.text)-(total-BriefCap)-len(note))
				cut := strings.LastIndex(p.text[:keep], "\n") + 1 // whole lines only
				total -= len(p.text) - cut - len(note)
				p.text = p.text[:cut] + note
			}
		}
	}
	var b strings.Builder
	for _, p := range parts {
		b.WriteString(p.text)
		b.WriteString("\n")
	}
	return b.String(), nil
}

func newLogEntry(now time.Time, agent string, task int, text string) LogEntry {
	return LogEntry{
		Date:  now.Format("2006-01-02"),
		Time:  now.Format("15:04"),
		Agent: agent,
		Task:  task,
		Text:  text,
	}
}

func (s Store) Log(actor string, task int, text string, now time.Time) error {
	text = strings.TrimSpace(text)
	if text == "" {
		return ErrLogTextRequired
	}
	return s.AppendLog(newLogEntry(now, actor, task, text))
}

func (s Store) AppendLog(e LogEntry) error {
	fh, err := os.OpenFile(s.path("log.md"), os.O_RDWR|os.O_CREATE, 0o644)
	if err != nil {
		return err
	}
	defer fh.Close()
	if err := lockFile(fh); err != nil {
		return err
	}
	needNL := false
	if st, err := fh.Stat(); err == nil && st.Size() > 0 {
		if _, err := fh.Seek(-1, io.SeekEnd); err == nil {
			var last [1]byte
			if n, _ := fh.Read(last[:]); n == 1 && last[0] != '\n' {
				needNL = true
			}
		}
	}
	if _, err := fh.Seek(0, io.SeekEnd); err != nil {
		return err
	}
	prefix := ""
	if needNL {
		prefix = "\n"
	}
	if _, err := fh.WriteString(prefix + e.line() + "\n"); err != nil {
		return err
	}
	return fh.Close() // surface a failed flush of the appended line; the deferred Close is then a no-op
}

func (s Store) mutateTasks(fn func(*TaskFile) (Task, *LogEntry, error)) (Task, error) {
	fh, err := os.OpenFile(s.path("tasks.md"), os.O_RDWR, 0)
	if err != nil {
		return Task{}, fmt.Errorf("%v: run `lookout init`", err)
	}
	if err := lockFile(fh); err != nil {
		fh.Close()
		return Task{}, err
	}
	src, err := io.ReadAll(fh)
	if err != nil {
		fh.Close()
		return Task{}, err
	}
	f := ParseTasks(string(src))
	t, logged, err := fn(&f)
	if err != nil {
		fh.Close()
		return Task{}, err
	}
	if err := writeLocked(fh, f.Format()); err != nil {
		fh.Close()
		return Task{}, err
	}
	if err := fh.Close(); err != nil {
		return Task{}, err
	}
	if logged != nil {
		if err := s.AppendLog(*logged); err != nil {
			return Task{}, err
		}
	}
	return t, nil
}

func (s Store) AddTask(raw string) (Task, error) {
	return s.mutateTasks(func(f *TaskFile) (Task, *LogEntry, error) {
		t := parseTaskBody(raw)
		if t.Title == "" {
			return Task{}, nil, errors.New("task needs a title")
		}
		t.ID, t.Done, t.Date = f.MaxID()+1, false, ""
		sec := f.section("Open")
		sec.Tasks = append(sec.Tasks, t)
		return t, nil, nil
	})
}

func (s Store) StartTask(id int, owner, fallbackAgent string, now time.Time) (Task, error) {
	return s.mutateTasks(func(f *TaskFile) (Task, *LogEntry, error) {
		t, ok := f.take(id)
		if !ok {
			return Task{}, nil, fmt.Errorf("no task T%d", id)
		}
		if owner = strings.TrimPrefix(strings.TrimSpace(owner), "@"); owner != "" {
			t.Owner = owner
		}
		t.Done, t.Date = false, ""
		sec := f.section("Doing")
		sec.Tasks = append(sec.Tasks, t)
		logged := newLogEntry(now, ownerOr(t.Owner, fallbackAgent), id, "started: "+t.Title)
		return t, &logged, nil
	})
}

func (s Store) CompleteTask(id int, fallbackAgent string, now time.Time) (Task, error) {
	return s.mutateTasks(func(f *TaskFile) (Task, *LogEntry, error) {
		t, ok := f.take(id)
		if !ok {
			return Task{}, nil, fmt.Errorf("no task T%d", id)
		}
		t.Done, t.Date = true, now.Format("2006-01-02")
		sec := f.section("Done")
		sec.Tasks = append(sec.Tasks, t)
		logged := newLogEntry(now, ownerOr(t.Owner, fallbackAgent), id, "done: "+t.Title)
		return t, &logged, nil
	})
}

// ReopenTask logs actor, not the owner: a human clicking Reopen in the dashboard must not read as the agent undoing its own work.
func (s Store) ReopenTask(id int, actor string, now time.Time) (Task, error) {
	return s.mutateTasks(func(f *TaskFile) (Task, *LogEntry, error) {
		t, ok := f.take(id)
		if !ok {
			return Task{}, nil, fmt.Errorf("no task T%d", id)
		}
		t.Done, t.Date = false, ""
		sec := f.section("Open")
		sec.Tasks = append(sec.Tasks, t)
		logged := newLogEntry(now, ownerOr(actor, t.Owner), id, "reopened: "+t.Title)
		return t, &logged, nil
	})
}

// SaveDoc writes direction.md or memory.md in place under flock.
func (s Store) SaveDoc(name, content string) error {
	if name != "direction.md" && name != "memory.md" {
		return fmt.Errorf("unsupported doc %q", name)
	}
	if err := os.MkdirAll(filepath.Join(s.dir, DirName), 0o755); err != nil {
		return err
	}
	fh, err := os.OpenFile(s.path(name), os.O_RDWR|os.O_CREATE, 0o644)
	if err != nil {
		return err
	}
	defer fh.Close()
	if err := lockFile(fh); err != nil {
		return err
	}
	if content != "" && !strings.HasSuffix(content, "\n") {
		content += "\n"
	}
	return writeLocked(fh, content)
}

// briefWorkflow rides in every brief because the hook delivers the brief, while the skill with these rules may never load.
const briefWorkflow = "Workflow: claim before working, also when you resume a Doing task: `lookout task start <id> @<agent>` (or `lookout task add \"<title>\" @<agent>` first). Finish with `lookout task done <id>`. Log lines do not change task status.\n"

func ownerOr(owner, fallback string) string {
	if owner != "" {
		return owner
	}
	return fallback
}

// writeLocked rewrites the locked file in place; renaming a new file would drop the lock.
func writeLocked(fh *os.File, s string) error {
	if _, err := fh.Seek(0, 0); err != nil {
		return err
	}
	if err := fh.Truncate(0); err != nil {
		return err
	}
	_, err := fh.WriteString(s)
	return err
}

// unfilled reports a file that still holds only init's starter text (headings, "(...)" prompts,
// the memory blurb), so the brief doesn't spend tokens on it.
func unfilled(s string) bool {
	for _, l := range strings.Split(s, "\n") {
		t := strings.TrimSpace(l)
		if t != "" && !strings.HasPrefix(t, "#") && !strings.HasPrefix(t, "(") && t != memoryBlurb {
			return false
		}
	}
	return true
}
