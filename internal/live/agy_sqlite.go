//go:build agysqlite

package live

import (
	"context"
	"database/sql"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/fsnotify/fsnotify"
	_ "modernc.org/sqlite"
)

func RegisterAgySQLFlag(fs *flag.FlagSet, dst *bool) {
	fs.BoolVar(dst, "agy-sqlite", false, "also read Antigravity's internal SQLite DBs (off: read only its JSONL transcripts)")
}

type field struct {
	path  string
	num   uint64
	bytes []byte
	isB   bool
}

// walk decodes protobuf wire format without a schema, recursing into every
// length-delimited field that also parses as a message. Lenient on garbage.
func walk(b []byte, path string) []field {
	var out []field
	i := 0
	vi := func() uint64 {
		var r uint64
		for s := uint(0); i < len(b); s += 7 {
			x := b[i]
			i++
			if s < 64 {
				r |= uint64(x&127) << s
			}
			if x < 128 {
				break
			}
		}
		return r
	}
	for i < len(b) {
		k := vi()
		p := fmt.Sprintf("%s.%d", path, k>>3)
		switch k & 7 {
		case 0:
			out = append(out, field{path: p, num: vi()})
		case 1:
			i += 8
		case 5:
			i += 4
		case 2:
			n := vi()
			if n > uint64(len(b)-i) {
				return out
			}
			s := b[i : i+int(n)]
			i += int(n)
			out = append(out, field{path: p, bytes: s, isB: true})
			out = append(out, walk(s, p)...)
		default:
			return out
		}
	}
	return out
}

type agyState struct {
	key   string
	idx   int64     // last step read; -1 none; skipped DBs are left out of the map until they change
	pend  string    // newer stat key waiting for the file to go quiet
	since time.Time // when pend was first seen
}

var homePath = regexp.MustCompile(`/(?:home|Users)/[\w/.-]+`)
var ctrl = regexp.MustCompile(`[\x00-\x08]`)

func statKey(p string) string {
	k := ""
	for _, x := range []string{p, p + "-wal"} {
		if s, err := os.Stat(x); err == nil {
			k += fmt.Sprintf("%d:%d", s.ModTime().UnixNano(), s.Size())
		}
		k += "|"
	}
	return k
}

type agySQLiteSource struct {
	agyDir, agyBrain, home string
	quiet                  time.Duration
	now                    func() time.Time
	state                  map[string]*agyState
	driftWarned            bool
}

func newAgySQLiteSource(cfg Config) sessionSource {
	return &agySQLiteSource{
		agyDir:   cfg.AgyDir,
		agyBrain: cfg.AgyBrain,
		home:     cfg.Home,
		quiet:    cfg.Quiet,
		now:      cfg.Now,
		state:    map[string]*agyState{},
	}
}

func (a *agySQLiteSource) poll(l *Live, b *pollBatch) {
	entries, err := os.ReadDir(a.agyDir)
	if err != nil {
		return
	}
	now := a.now()
	for _, e := range entries {
		f := e.Name()
		if !strings.HasSuffix(f, ".db") {
			continue
		}
		p := filepath.Join(a.agyDir, f)
		id := strings.TrimSuffix(f, ".db")
		// prefer agy's own JSONL transcript: named fields, no DB lock, no protobuf field numbers
		if tp := filepath.Join(a.agyBrain, id, ".system_generated/logs/transcript.jsonl"); fileExists(tp) {
			if ls := l.readNew(tp); len(ls) > 0 {
				s := l.applyAgyTranscript(b, id, ls)
				if s.Project == "?" {
					a.projectFromDB(l, s, p)
				}
			}
			continue
		}
		key := statKey(p)
		st := a.state[f]
		if st != nil && st.key == key {
			continue
		}
		if st != nil && st.pend != key {
			st.pend, st.since = key, now
			continue
		}
		if st != nil && now.Sub(st.since) < a.quiet {
			continue
		}
		if st == nil { // first sight: skip DBs idle for a day
			info, err := os.Stat(p)
			if err != nil {
				continue
			}
			if now.Sub(info.ModTime()) > 24*time.Hour {
				a.state[f] = &agyState{key: key, idx: -1}
				continue
			}
		}
		idx, err := a.readAgy(l, b, p, id, st)
		if err != nil {
			// keep state so a broken or busy DB is retried only when it changes, not every poll
			log.Printf("agy %s: %v", f, err)
			idx = -1
			if st != nil {
				idx = st.idx
			}
		}
		a.state[f] = &agyState{key: key, idx: idx}
	}
}

func (a *agySQLiteSource) readAgy(l *Live, b *pollBatch, p, id string, st *agyState) (int64, error) {
	db, err := openAgy(p)
	if err != nil {
		return 0, err
	}
	defer db.Close()
	s := l.sess("agy", id)
	a.project(l, s, db)
	idx := int64(-1)
	var rows *sql.Rows
	if st != nil && st.idx >= 0 {
		idx = st.idx
		rows, err = db.Query("select idx, step_type, metadata, step_payload from steps where idx > ? order by idx", idx)
	} else { // first read: only the last 30 steps
		rows, err = db.Query("select * from (select idx, step_type, metadata, step_payload from steps order by idx desc limit 30) order by idx")
	}
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	seen, decoded := 0, 0
	defer func() {
		if seen >= 10 && decoded == 0 && !a.driftWarned {
			a.driftWarned = true
			log.Printf("agy: no steps decoded in %s; Antigravity format may have changed", id)
		}
	}()
	for rows.Next() {
		var i, typ int64
		var meta, payload []byte
		if err := rows.Scan(&i, &typ, &meta, &payload); err != nil {
			return 0, err
		}
		idx = max(idx, i)
		var t int64
		for _, x := range walk(meta, "") {
			if x.path == ".1.1" && !x.isB {
				t = int64(x.num) * 1000
				break
			}
		}
		if len(payload) == 0 {
			continue
		}
		seen++
		// undocumented layout (.5.4.2 tool name, .5.4.3 args, type 14 user input); re-check after Antigravity updates
		name, args, longest := "", "", ""
		for _, x := range walk(payload, "") {
			if !x.isB {
				continue
			}
			switch {
			case x.path == ".5.4.2":
				name = string(x.bytes)
			case x.path == ".5.4.3":
				args = string(x.bytes)
			case typ == 14:
				if v := strings.ToValidUTF8(string(x.bytes), ""); utf8.RuneCountInString(v) > utf8.RuneCountInString(longest) && !ctrl.MatchString(v) {
					longest = v
				}
			}
		}
		if name != "" || longest != "" {
			decoded++
		}
		if name != "" {
			var a map[string]any
			_ = json.Unmarshal([]byte(args), &a) // best effort: tools still show without args
			l.agyTool(s, t, name, a)
		} else if typ == 14 && longest != "" {
			s.Prompt = clip(longest, 160)
		}
		l.touch(b, s, t)
	}
	return idx, rows.Err()
}

// openAgy opens an agy DB read-only. Short busy_timeout: a locked DB must not stall polling.
func openAgy(p string) (*sql.DB, error) {
	return sql.Open("sqlite", "file:"+p+"?mode=ro&_pragma=busy_timeout(500)")
}

// project sets s.Project once, from the shortest existing home path in the DB's metadata.
func (a *agySQLiteSource) project(l *Live, s *Session, db *sql.DB) {
	if s.Project != "?" {
		return
	}
	var meta []byte
	if db.QueryRow("select data from trajectory_metadata_blob").Scan(&meta) != nil {
		return
	}
	var dirs []string
	for _, d := range homePath.FindAllString(string(meta), -1) {
		if fi, err := os.Stat(d); err == nil && fi.IsDir() && d != a.home {
			dirs = append(dirs, d)
		}
	}
	if len(dirs) > 0 {
		sort.Slice(dirs, func(i, j int) bool { return len(dirs[i]) < len(dirs[j]) })
		s.Project = l.projectOf(dirs[0])
	}
}

func (a *agySQLiteSource) projectFromDB(l *Live, s *Session, dbPath string) {
	if db, err := openAgy(dbPath); err == nil {
		a.project(l, s, db)
		db.Close()
	}
}

// watch emits a signal after writes to a.agyDir settle, or returns nil when watching fails.
func (a *agySQLiteSource) watch(ctx context.Context) <-chan struct{} {
	w, err := fsnotify.NewWatcher()
	if err != nil {
		return nil
	}
	if err := w.Add(a.agyDir); err != nil {
		w.Close()
		return nil
	}
	ch := make(chan struct{}, 1)
	go func() {
		defer w.Close()
		defer close(ch)
		settle := time.NewTimer(time.Hour)
		if !settle.Stop() {
			select {
			case <-settle.C:
			default:
			}
		}
		defer settle.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case _, ok := <-w.Events:
				if !ok {
					return
				}
				if !settle.Stop() {
					select {
					case <-settle.C:
					default:
					}
				}
				settle.Reset(a.quiet + 50*time.Millisecond)
			case _, ok := <-w.Errors:
				if !ok {
					return
				}
			case <-settle.C:
				select {
				case ch <- struct{}{}:
				default:
				}
			}
		}
	}()
	return ch
}
