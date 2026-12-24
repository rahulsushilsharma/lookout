//go:build unix

// Package term keeps terminal tabs (shell, claude, agy) alive for the dashboard, as a separate process.
// Tabs outlive the browser and the dashboard; their list and scrollback are saved so a restart restores them.
// It runs the official, unmodified CLIs on a PTY and never touches their credentials.
package term

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/coder/websocket"
	"github.com/creack/pty"
)

const (
	ringSize           = 256 << 10
	startCols          = 100 // until a browser attaches and sends its size
	startRows          = 30
	maxCells           = 1000 // per side of the rendered screen; the client picks the size, so bound the memory
	sampleInterval     = 500 * time.Millisecond
	scrollSaveInterval = 5 * time.Second
)

type server struct {
	root, stateDir, agyDir, token string
	origins                       []string // the dashboard's host:port values

	mu      sync.Mutex // guards tabs; may be held while taking a tab's mu, never the reverse
	tabs    []*tab     // in creation order
	saveMu  sync.Mutex
	skipped []tabInfo // saved tabs not under root; written back so a wrong -root cannot erase them
}

type tabInfo struct {
	ID      string `json:"id"`
	Project string `json:"project"`
	Kind    string `json:"kind"`
	AgentID string `json:"agentId,omitempty"`
	Created int64  `json:"created"`
	Exited  *int   `json:"exited,omitempty"`
	State   string `json:"state,omitempty"` // see screen.go; empty when unknown
	Since   int64  `json:"since,omitempty"` // when State began, in ms
}

type tab struct {
	id string // same as info.ID, readable without mu

	mu      sync.Mutex
	info    tabInfo
	ring    []byte
	f       *os.File
	cmd     *exec.Cmd
	screen  *screen                  // nil when nothing is running
	clients map[chan []byte]struct{} // nil once the tab is closed
}

func newTab(info tabInfo) *tab {
	return &tab{id: info.ID, info: info, clients: map[chan []byte]struct{}{}}
}

func (t *tab) snapshot() tabInfo {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.info
}

func newServer(root, home string, dashPort int) (*server, error) {
	s := &server{
		root:     root,
		stateDir: filepath.Join(home, ".local/state/termd"), // the name predates "lookout term"; kept so saved tabs carry over
		agyDir:   filepath.Join(home, ".gemini/antigravity-cli/conversations"),
		origins:  []string{fmt.Sprintf("127.0.0.1:%d", dashPort), fmt.Sprintf("localhost:%d", dashPort)},
	}
	if err := os.MkdirAll(filepath.Join(s.stateDir, "scroll"), 0o700); err != nil {
		return nil, err
	}
	var err error
	s.token, err = loadToken(filepath.Join(s.stateDir, "token"))
	return s, err
}

func newID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic(err) // no randomness means no safe token
	}
	return hex.EncodeToString(b)
}

func uuid() string {
	b, _ := hex.DecodeString(newID())
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func loadToken(p string) (string, error) {
	b, err := os.ReadFile(p)
	if tok := strings.TrimSpace(string(b)); err == nil && len(tok) >= 32 {
		return tok, nil
	}
	tok := newID() + newID()
	return tok, writeAtomic(p, []byte(tok))
}

// validProject accepts only a real directory directly under root.
func validProject(root, p string) bool {
	if p == "" || p == "." || p == ".." || strings.ContainsAny(p, "/\\\x00") {
		return false
	}
	st, err := os.Stat(filepath.Join(root, p))
	return err == nil && st.IsDir()
}

// ringAppend keeps the last limit bytes.
func ringAppend(r, d []byte, limit int) []byte {
	r = append(r, d...)
	if len(r) > limit {
		r = append([]byte(nil), r[len(r)-limit:]...)
	}
	return r
}

// onScreen runs f on the rendered screen; the caller holds t.mu. A crash in the terminal emulator only turns
// detection off for this tab: this process owns every agent, so it must not die.
func (t *tab) onScreen(f func(*screen)) {
	if t.screen == nil {
		return
	}
	defer func() {
		if r := recover(); r != nil {
			log.Printf("tab %s: screen detection off: %v", t.id, r)
			t.screen = nil
			t.setState("")
		}
	}()
	f(t.screen)
}

func (t *tab) setState(state string) {
	if state == t.info.State {
		return
	}
	t.info.State, t.info.Since = state, time.Now().UnixMilli()
	if state == "" {
		t.info.Since = 0
	}
}

func (s *server) sampleScreens() {
	for _, t := range s.list() {
		t.mu.Lock()
		t.onScreen(func(sc *screen) {
			if state, ok := sc.sample(); ok {
				t.setState(state)
			}
		})
		t.mu.Unlock()
	}
}

func (t *tab) resize(cols, rows uint16) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.f == nil || pty.Setsize(t.f, &pty.Winsize{Cols: cols, Rows: rows}) != nil {
		return // not running
	}
	t.onScreen(func(sc *screen) {
		sc.vt.Resize(min(int(cols), maxCells), min(int(rows), maxCells))
		sc.dirty = true
	})
}

func (t *tab) emit(d []byte) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.onScreen(func(sc *screen) { sc.write(d) })
	t.ring = ringAppend(t.ring, d, ringSize)
	for c := range t.clients {
		select {
		case c <- d:
		default: // slow client: drop it, it reconnects and replays the ring
			close(c)
			delete(t.clients, c)
		}
	}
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

func (s *server) agyDBs() map[string]bool {
	m := map[string]bool{}
	es, _ := os.ReadDir(s.agyDir)
	for _, e := range es {
		if id, ok := strings.CutSuffix(e.Name(), ".db"); ok {
			m[id] = true
		}
	}
	return m
}

func (s *server) start(t *tab, restore bool) error {
	sh := os.Getenv("SHELL")
	if sh == "" {
		sh = "/bin/bash"
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.clients == nil {
		return errors.New("tab closed")
	}
	if t.cmd != nil && t.info.Exited == nil {
		return nil // already running
	}
	var before map[string]bool
	if t.info.Kind == "agy" && t.info.AgentID == "" {
		before = s.agyDBs()
	}
	cmd := exec.Command(sh, "-lc", t.info.command(restore))
	cmd.Dir = filepath.Join(s.root, t.info.Project)
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "SHELL="+sh)
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: startCols, Rows: startRows})
	if err != nil {
		return err
	}
	t.f, t.cmd, t.info.Exited, t.screen = f, cmd, nil, newScreen(startCols, startRows)
	if before != nil {
		go s.watchAgy(t, before)
	}
	go s.pump(t, f, cmd)
	return nil
}

// pump copies the PTY's output to the tab until the process ends.
func (s *server) pump(t *tab, f *os.File, cmd *exec.Cmd) {
	buf := make([]byte, 32<<10)
	for {
		n, err := f.Read(buf)
		if n > 0 {
			t.emit(append([]byte(nil), buf[:n]...))
		}
		if err != nil {
			break
		}
	}
	_ = cmd.Wait() // the exit code below carries the result
	f.Close()
	code := cmd.ProcessState.ExitCode()
	t.emit([]byte(fmt.Sprintf("\r\n\x1b[2m[exited: %d]\x1b[0m\r\n", code)))
	t.mu.Lock()
	t.info.Exited, t.screen = &code, nil
	t.setState("")
	t.mu.Unlock()
	s.save()
}

// watchAgy records the conversation id agy creates (the new .db file name) so a restart can resume it.
// shortcut: two agy tabs started within the same window may swap ids; upgrade if agy gains a --conversation-id-on-create flag.
func (s *server) watchAgy(t *tab, before map[string]bool) {
	for range 90 {
		time.Sleep(2 * time.Second)
		for id := range s.agyDBs() {
			if !before[id] && s.claimAgy(t, id) {
				s.save()
				return
			}
		}
	}
}

// claimAgy gives t the conversation unless another tab has it: two tabs must never resume the same one.
func (s *server) claimAgy(t *tab, id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, o := range s.tabs {
		if o.snapshot().AgentID == id {
			return false
		}
	}
	t.mu.Lock()
	t.info.AgentID = id
	t.mu.Unlock()
	return true
}

func (t *tab) kill() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.cmd != nil && t.info.Exited == nil {
		_ = syscall.Kill(-t.cmd.Process.Pid, syscall.SIGHUP)
		_ = t.cmd.Process.Kill()
	}
	if t.f != nil {
		t.f.Close()
	}
	for c := range t.clients {
		close(c)
	}
	t.clients = nil
}

// ---- persistence ----

func (s *server) list() []*tab {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.tabs)
}

func (s *server) infos() []tabInfo {
	out := []tabInfo{}
	for _, t := range s.list() {
		out = append(out, t.snapshot())
	}
	return out
}

func (s *server) save() {
	s.saveMu.Lock()
	defer s.saveMu.Unlock()
	b, _ := json.MarshalIndent(append(s.infos(), s.skipped...), "", " ")
	if err := writeAtomic(filepath.Join(s.stateDir, "tabs.json"), b); err != nil {
		log.Print("save: ", err)
	}
}

func writeAtomic(p string, b []byte) error {
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

func (s *server) scrollPath(id string) string {
	return filepath.Join(s.stateDir, "scroll", id+".log")
}

func (s *server) flushScroll() {
	for _, t := range s.list() {
		t.mu.Lock()
		r := append([]byte(nil), t.ring...)
		t.mu.Unlock()
		if err := writeAtomic(s.scrollPath(t.id), r); err != nil {
			log.Print("scrollback: ", err)
		}
	}
}

// restore reopens saved tabs. An unreadable list is an error: starting empty would overwrite it.
func (s *server) restore() error {
	b, err := os.ReadFile(filepath.Join(s.stateDir, "tabs.json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var saved []tabInfo
	if err := json.Unmarshal(b, &saved); err != nil {
		return fmt.Errorf("%s: %w", filepath.Join(s.stateDir, "tabs.json"), err)
	}
	for _, info := range saved {
		if !validProject(s.root, info.Project) {
			log.Printf("skipping tab %s: no project %q under %s", info.ID, info.Project, s.root)
			s.skipped = append(s.skipped, info)
			continue
		}
		info.State, info.Since = "", 0 // describes the process that ended
		t := newTab(info)
		if old, err := os.ReadFile(s.scrollPath(t.id)); err == nil {
			t.ring = ringAppend(nil, old, ringSize)
		}
		t.ring = ringAppend(t.ring, []byte("\r\n\x1b[2m── restored after restart ──\x1b[0m\r\n"), ringSize)
		s.mu.Lock()
		s.tabs = append(s.tabs, t)
		s.mu.Unlock()
		if err := s.start(t, true); err != nil {
			log.Printf("restore %s: %v", t.id, err)
		}
	}
	return nil
}

// ---- HTTP ----

func (s *server) guard(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// No Origin means a non-browser client; it still needs the token.
		if o := r.Header.Get("Origin"); o != "" {
			host, ok := strings.CutPrefix(o, "http://")
			if !ok || !slices.Contains(s.origins, host) {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", o)
			w.Header().Set("Access-Control-Allow-Headers", "X-Token, Content-Type")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE")
			w.Header().Set("Vary", "Origin")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		tok := r.Header.Get("X-Token")
		if tok == "" {
			tok = r.URL.Query().Get("t") // browsers cannot set headers on a WebSocket
		}
		if subtle.ConstantTimeCompare([]byte(tok), []byte(s.token)) != 1 {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		h(w, r)
	}
}

// withTab resolves {id} or answers 404.
func (s *server) withTab(h func(http.ResponseWriter, *http.Request, *tab)) http.HandlerFunc {
	return s.guard(func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		for _, t := range s.list() {
			if t.id == id {
				h(w, r, t)
				return
			}
		}
		http.NotFound(w, r)
	})
}

func (s *server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /tabs", s.guard(func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, s.infos()) }))
	mux.HandleFunc("POST /tabs", s.guard(s.createTab))
	mux.HandleFunc("DELETE /tabs/{id}", s.withTab(s.deleteTab))
	mux.HandleFunc("POST /tabs/{id}/restart", s.withTab(s.restartTab))
	mux.HandleFunc("GET /tabs/{id}/ws", s.withTab(s.attachTab))
	mux.HandleFunc("OPTIONS /", s.guard(nil)) // guard answers every OPTIONS itself
	return mux
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func (s *server) createTab(w http.ResponseWriter, r *http.Request) {
	var in struct{ Project, Kind string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in) != nil || !validProject(s.root, in.Project) ||
		(in.Kind != "shell" && in.Kind != "claude" && in.Kind != "agy") {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	t := newTab(tabInfo{ID: newID(), Project: in.Project, Kind: in.Kind, Created: time.Now().UnixMilli()})
	if err := s.start(t, false); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.mu.Lock()
	s.tabs = append(s.tabs, t)
	s.mu.Unlock()
	s.save()
	writeJSON(w, t.snapshot())
}

func (s *server) deleteTab(w http.ResponseWriter, _ *http.Request, t *tab) {
	t.kill()
	s.mu.Lock()
	s.tabs = slices.DeleteFunc(s.tabs, func(o *tab) bool { return o == t })
	s.mu.Unlock()
	os.Remove(s.scrollPath(t.id))
	s.save()
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) restartTab(w http.ResponseWriter, _ *http.Request, t *tab) {
	if err := s.start(t, true); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.save()
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) attachTab(w http.ResponseWriter, r *http.Request, t *tab) {
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: s.origins})
	if err != nil {
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(1 << 20)
	ch := make(chan []byte, 1024)
	t.mu.Lock()
	if t.clients == nil {
		t.mu.Unlock()
		c.Close(websocket.StatusGoingAway, "tab closed")
		return
	}
	replay := append([]byte(nil), t.ring...)
	t.clients[ch] = struct{}{}
	t.mu.Unlock()
	ctx, cancel := context.WithCancel(r.Context())
	defer func() {
		cancel()
		t.mu.Lock()
		if _, ok := t.clients[ch]; ok {
			delete(t.clients, ch)
			close(ch)
		}
		t.mu.Unlock()
	}()
	go func() { // writer
		defer cancel()
		if len(replay) > 0 && c.Write(ctx, websocket.MessageBinary, replay) != nil {
			return
		}
		for d := range ch {
			if c.Write(ctx, websocket.MessageBinary, d) != nil {
				return
			}
		}
	}()
	for { // reader: keystrokes, or \x01[cols,rows] to resize
		_, m, err := c.Read(ctx)
		if err != nil {
			return
		}
		t.mu.Lock()
		f := t.f
		t.mu.Unlock()
		if f == nil {
			continue // the process never started; restart can still bring it up
		}
		if len(m) > 0 && m[0] == 1 {
			var sz [2]uint16
			if json.Unmarshal(m[1:], &sz) == nil && sz[0] > 0 && sz[1] > 0 {
				t.resize(sz[0], sz[1])
			}
			continue
		}
		_, _ = f.Write(m) // fails only after exit
	}
}

// ---- run ----

// listenAddr allows loopback only: this is a shell over HTTP.
func listenAddr(rawURL string) (string, error) {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme != "http" || u.Port() == "" || !slices.Contains([]string{"127.0.0.1", "localhost", "::1"}, u.Hostname()) {
		return "", fmt.Errorf("-termd must be http on localhost with a port, like http://127.0.0.1:4322 (got %q)", rawURL)
	}
	return u.Host, nil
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

// Serve runs the terminal service at rawURL until it fails or is stopped.
func Serve(root, home, rawURL string, dashPort int) error {
	addr, err := listenAddr(rawURL)
	if err != nil {
		return err
	}
	// Take the port and the lock before restoring, or a second copy would resume every live conversation twice.
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	defer ln.Close()
	s, err := newServer(root, home, dashPort)
	if err != nil {
		return err
	}
	lock, err := lockState(s.stateDir)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := s.restore(); err != nil {
		return err
	}
	s.save()

	go func() {
		for range time.Tick(scrollSaveInterval) {
			s.flushScroll()
		}
	}()
	go func() {
		for range time.Tick(sampleInterval) {
			s.sampleScreens()
		}
	}()
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGTERM, syscall.SIGINT)
	go func() {
		<-sig
		s.flushScroll()
		s.save()
		os.Exit(0)
	}()
	log.Printf("terminal tabs: http://%s", addr)
	return http.Serve(ln, s.handler())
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
