package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	//go:embed assets/live.js
	liveJS []byte
	//go:embed assets/term.js
	termJS []byte
	//go:embed assets/scene.js
	sceneJS []byte
	//go:embed assets/three.min.js
	threeJS []byte // bun run three
)

// agentsView is the live agents screen; termsView is included only when termd is configured.
const agentsView = `<section class="view mx-auto w-full max-w-6xl p-4 lg:p-8" id="v-agents" aria-label="Agents" hidden><div id="sessions"><div class="skeleton mb-2.5 h-[82px] rounded-2xl"></div><div class="skeleton mb-2.5 h-[82px] rounded-2xl"></div><div class="skeleton mb-2.5 h-[82px] rounded-2xl"></div></div></section>`

// sceneView is the 3D overview; assets/scene.js fills it on first open.
const sceneView = `<section class="view mx-auto flex h-[calc(100dvh-3.5rem)] w-full max-w-6xl flex-col gap-2 p-4 lg:p-8" id="v-scene" aria-label="Scene" hidden><div id="scene-root" class="flex min-h-0 flex-1 flex-col gap-2"><p class="text-base-content/75"><span data-count></span> · Drag to orbit, scroll to zoom, click a project to focus it. Amber: uncommitted changes. Blue: unpushed commits. Crystal: has .lookout/. Blocks: open tasks (neutral), doing (blue, red if stale), done this week (green); the crystal pulses on a new log line. Orbs: live agent sessions, bright while working, bigger with more context; click one for Agents.</p><p class="min-h-5 font-semibold" data-focus aria-live="polite"></p><div data-stage class="min-h-0 flex-1 overflow-hidden rounded-box border border-base-content/10 bg-base-200"><div class="skeleton h-full w-full"></div></div></div></section>`

func termsView() string {
	return `<section class="view mx-auto w-full max-w-6xl p-4 lg:p-8" id="v-terms" aria-label="Terminals" hidden>
<div class="card card-border mb-4 flex-row flex-wrap items-center justify-between gap-2.5 bg-base-100 px-4 py-3" id="term-launch" hidden>
<label class="flex items-center gap-2 text-[12.5px] font-semibold text-base-content/70"><span>Project</span><select class="select select-sm w-auto" id="term-proj" aria-label="Project for new terminal"></select></label>
<div class="flex flex-wrap gap-1.5">
<button type="button" class="btn btn-sm" data-tc="shell">` + icon("terminal", "") + `<span>Terminal</span></button>
<button type="button" class="btn btn-sm" data-tc="claude">` + icon("sparkles", "") + `<span>Claude</span></button>
<button type="button" class="btn btn-sm" data-tc="agy">` + icon("robot", "") + `<span>Agy</span></button>
</div></div>
<div class="flex flex-col items-center gap-1.5 px-5 py-14 text-center text-base-content/70 [&>i]:text-3xl [&_h3]:text-lg [&_h3]:font-bold [&_h3]:text-base-content [&_p]:max-w-[44ch]" id="tdown" hidden>` + icon("plugs", "") + `<h3>Terminal tabs are off</h3><p>They need the optional <code>termd</code> daemon running on <code>-termd</code>.</p></div>
<div class="flex flex-col items-center gap-1.5 px-5 py-14 text-center text-base-content/70 [&>i]:text-3xl [&_h3]:text-lg [&_h3]:font-bold [&_h3]:text-base-content [&_p]:max-w-[44ch]" id="tnone">` + icon("terminal", "") + `<h3>No terminals open</h3><p>Pick a project above or open any project inspector to start a terminal, claude, or agy tab.</p></div>
<div id="tp" class="card card-border grid h-[calc(100dvh-220px)] min-h-[340px] grid-rows-[auto_1fr] overflow-hidden bg-base-100" hidden role="region" aria-label="Terminals"><div class="flex items-center justify-between gap-2 border-b border-base-content/10 bg-base-200 px-2 py-1.5"><div id="tabs" class="tabs tabs-box tabs-sm min-w-0 flex-1 flex-nowrap overflow-x-auto bg-transparent p-0" role="tablist"></div><div class="flex shrink-0 items-center gap-1" id="tp-controls"></div></div><div id="tx" class="min-h-0 py-2 pl-3 [&>div]:h-full"></div></div></section>`
}

const xterm = `<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css" integrity="sha384-8Xk9wy/gzEDUKrXtrmCFa2bBuK3BpjpDuL/p0SeKQX19Khl/M+lHOgD/CyYf7efP" crossorigin="anonymous">
<script src="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js" integrity="sha384-M169f14mRZOXm3hD/v2Ti0ThIT/RnAQagXA9nlE15yHAtrW19gdePJh/HaTzUOe/" crossorigin="anonymous"></script>
<script src="https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js" integrity="sha384-iF+jqbuti4XlB64clWgFWYEscb+UnSRv3VgVikGYZu+otNFnSHr7y7NcKfBnGizn" crossorigin="anonymous"></script>`

const manifest = `{"name":"lookout","short_name":"lookout","start_url":"/","display":"standalone","background_color":"#f5f5f7","theme_color":"#f5f5f7"}`

type server struct {
	root, termdURL, termdToken, user string
	port                             int
	live                             *Live

	mu      sync.Mutex
	data    []P
	loose   []string
	clients map[chan []byte]bool
}

type projectsPayload struct {
	Root      string   `json:"root"`
	Projects  []P      `json:"projects"`
	Loose     []string `json:"loose"`
	ScannedAt int64    `json:"scannedAt"`
}

func (s *server) send(ev string, d any) {
	b, _ := json.Marshal(d)
	m := []byte("event: " + ev + "\ndata: " + string(b) + "\n\n")
	s.mu.Lock()
	defer s.mu.Unlock()
	for c := range s.clients {
		select {
		case c <- m:
		default: // slow client: drop this message, it gets the next one
		}
	}
}

func (s *server) rescan() {
	ps, loose := scanRoot(s.root, time.Now())
	s.mu.Lock()
	s.data, s.loose = ps, loose
	s.mu.Unlock()
}

func (s *server) projectsPayload() projectsPayload {
	s.mu.Lock()
	defer s.mu.Unlock()
	ps := make([]P, len(s.data))
	copy(ps, s.data)
	loose := make([]string, len(s.loose))
	copy(loose, s.loose)
	return projectsPayload{
		Root:      s.root,
		Projects:  ps,
		Loose:     loose,
		ScannedAt: time.Now().UnixMilli(),
	}
}

func (s *server) projectDirSafe(name string) (string, error) {
	if name == "" || strings.HasPrefix(name, ".") || filepath.Base(name) != name || strings.ContainsAny(name, `/\`) {
		return "", fmt.Errorf("invalid project name %q", name)
	}
	dir := filepath.Join(s.root, name)
	st, err := os.Stat(dir)
	if err != nil || !st.IsDir() {
		return "", fmt.Errorf("project %q not found", name)
	}
	resolvedRoot, err := filepath.EvalSymlinks(s.root)
	if err != nil {
		return "", err
	}
	resolvedDir, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return "", err
	}
	if !strings.HasPrefix(resolvedDir, resolvedRoot+string(filepath.Separator)) {
		return "", fmt.Errorf("invalid project path %q", name)
	}
	return resolvedDir, nil
}

func (s *server) afterProjectMutation(name string) (P, projectsPayload) {
	s.refresh([]string{name})
	payload := s.projectsPayload()
	s.send("projects", payload)
	for _, p := range payload.Projects {
		if p.Name == name {
			return p, payload
		}
	}
	return P{}, payload
}

// refresh rescans only the projects agents touched.
func (s *server) refresh(names []string) bool {
	if len(names) == 0 {
		return false
	}
	now := time.Now()
	fresh := map[string]P{}
	for _, n := range names {
		if n == "" || strings.HasPrefix(n, ".") || filepath.Base(n) != n {
			continue
		}
		dir := filepath.Join(s.root, n)
		if st, err := os.Stat(dir); err == nil && st.IsDir() {
			fresh[n] = scanProject(dir, n, now)
		}
	}
	if len(fresh) == 0 {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, p := range s.data {
		if f, ok := fresh[p.Name]; ok {
			s.data[i] = f
			delete(fresh, p.Name)
		}
	}
	for _, f := range fresh {
		s.data = append(s.data, f)
	}
	sortProjects(s.data)
	return true
}

func (s *server) loop(ctx context.Context) {
	fast, mid, slow := time.NewTicker(1500*time.Millisecond), time.NewTicker(10*time.Second), time.NewTicker(5*time.Minute)
	defer fast.Stop()
	defer mid.Stop()
	defer slow.Stop()

	agyEvents := s.live.WatchAgy(ctx)
	dirty := map[string]bool{}
	pollAndBroadcast := func() {
		changed, dirtyProjs := s.live.Poll()
		for _, p := range dirtyProjs {
			dirty[p] = true
		}
		if len(changed) > 0 {
			s.send("sessions", changed)
		}
	}

	for {
		select {
		case <-ctx.Done():
			return
		case _, ok := <-agyEvents:
			if !ok {
				agyEvents = nil
				continue
			}
			pollAndBroadcast()
		case <-fast.C:
			pollAndBroadcast()
		case <-mid.C:
			if len(dirty) == 0 {
				continue
			}
			names := make([]string, 0, len(dirty))
			for n := range dirty {
				names = append(names, n)
			}
			clear(dirty)
			if s.refresh(names) {
				s.send("projects", s.projectsPayload())
			}
		case <-slow.C:
			s.rescan()
			s.send("projects", s.projectsPayload())
		}
	}
}

func (s *server) page() string {
	v := agentsView + "\n" + sceneView
	script := `<script src="/live.js"></script><script src="/scene.js"></script>`
	showTerms := s.termdToken != ""
	if showTerms {
		v += "\n" + termsView()
		tok, _ := json.Marshal(map[string]string{"url": s.termdURL, "tok": s.termdToken}) // json escapes < > &
		script += xterm + `<script>const TD=` + string(tok) + `</script><script src="/term.js"></script>`
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return renderHTML(s.root, s.data, s.loose, time.Now(), PageOptions{Views: v, Script: script, ShowTerms: showTerms})
}

func isLoopbackHostname(h string) bool {
	h = strings.TrimSuffix(strings.TrimPrefix(strings.ToLower(h), "["), "]")
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

func isLocalHost(host string, port int) bool {
	if host == "" {
		return false
	}
	h, p, err := net.SplitHostPort(host)
	if err != nil {
		// No port or bare IPv6 literal.
		h, p = host, ""
	}
	if !isLoopbackHostname(h) {
		return false
	}
	if port > 0 && p != "" && p != strconv.Itoa(port) {
		return false
	}
	return true
}

func isSafeTermdURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return false
	}
	h := u.Hostname()
	if h == "" {
		return false
	}
	return u.Scheme == "https" || isLoopbackHostname(h)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeJSONErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func requireWritePost(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodPost {
		writeJSONErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return false
	}
	if r.Header.Get("X-Lookout") != "1" {
		writeJSONErr(w, http.StatusForbidden, "missing X-Lookout header")
		return false
	}
	ct := strings.ToLower(r.Header.Get("Content-Type"))
	if !strings.HasPrefix(ct, "application/json") {
		writeJSONErr(w, http.StatusUnsupportedMediaType, "expected application/json")
		return false
	}
	return true
}

func readJSONBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 256<<10)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		writeJSONErr(w, http.StatusBadRequest, "invalid json: "+err.Error())
		return false
	}
	return true
}

func (s *server) actor() string {
	if s.user != "" {
		return s.user
	}
	return "human"
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !isLocalHost(r.Host, s.port) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		u, err := url.Parse(origin)
		if err != nil || !isLocalHost(u.Host, s.port) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
	}
	switch r.URL.Path {
	case "/":
		w.Header().Set("content-type", "text/html; charset=utf-8")
		fmt.Fprint(w, s.page())
	case "/live.js", "/term.js":
		w.Header().Set("content-type", "text/javascript")
		if r.URL.Path == "/live.js" {
			w.Write(liveJS)
		} else {
			w.Write(termJS)
		}
	case "/scene.js", "/three.min.js":
		w.Header().Set("content-type", "text/javascript")
		if r.URL.Path == "/scene.js" {
			w.Write(sceneJS)
		} else {
			w.Write(threeJS)
		}
	case "/manifest.webmanifest":
		w.Header().Set("content-type", "application/manifest+json")
		fmt.Fprint(w, manifest)
	case "/api/sessions":
		writeJSON(w, http.StatusOK, s.live.Recent())
	case "/api/projects":
		writeJSON(w, http.StatusOK, s.projectsPayload())
	case "/api/brief":
		name := r.URL.Query().Get("project")
		dir, err := s.projectDirSafe(name)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		full := r.URL.Query().Get("full") == "1"
		b, err := openLookout(dir).Brief(full)
		if err != nil {
			writeJSONErr(w, http.StatusNotFound, err.Error())
			return
		}
		w.Header().Set("content-type", "text/plain; charset=utf-8")
		fmt.Fprint(w, b)
	case "/api/rescan":
		if !requireWritePost(w, r) {
			return
		}
		s.rescan()
		payload := s.projectsPayload()
		s.send("projects", payload)
		writeJSON(w, http.StatusOK, payload)
	case "/api/init":
		if !requireWritePost(w, r) {
			return
		}
		var req struct {
			Project string `json:"project"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		dir, err := s.projectDirSafe(req.Project)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		if _, err := openLookout(dir).Init(); err != nil {
			writeJSONErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		p, payload := s.afterProjectMutation(req.Project)
		writeJSON(w, http.StatusOK, map[string]any{"project": p, "payload": payload})
	case "/api/tasks/add":
		if !requireWritePost(w, r) {
			return
		}
		var req struct {
			Project string `json:"project"`
			Raw     string `json:"raw"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		dir, err := s.projectDirSafe(req.Project)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		t, err := openLookout(dir).AddTask(req.Raw)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		p, payload := s.afterProjectMutation(req.Project)
		writeJSON(w, http.StatusOK, map[string]any{"task": t, "project": p, "payload": payload})
	case "/api/tasks/start":
		if !requireWritePost(w, r) {
			return
		}
		var req struct {
			Project string `json:"project"`
			ID      int    `json:"id"`
			Owner   string `json:"owner"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		dir, err := s.projectDirSafe(req.Project)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		t, err := openLookout(dir).StartTask(req.ID, strings.TrimPrefix(strings.TrimSpace(req.Owner), "@"), s.actor(), time.Now())
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		p, payload := s.afterProjectMutation(req.Project)
		writeJSON(w, http.StatusOK, map[string]any{"task": t, "project": p, "payload": payload})
	case "/api/tasks/done":
		if !requireWritePost(w, r) {
			return
		}
		var req struct {
			Project string `json:"project"`
			ID      int    `json:"id"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		dir, err := s.projectDirSafe(req.Project)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		t, err := openLookout(dir).CompleteTask(req.ID, s.actor(), time.Now())
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		p, payload := s.afterProjectMutation(req.Project)
		writeJSON(w, http.StatusOK, map[string]any{"task": t, "project": p, "payload": payload})
	case "/api/tasks/reopen":
		if !requireWritePost(w, r) {
			return
		}
		var req struct {
			Project string `json:"project"`
			ID      int    `json:"id"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		dir, err := s.projectDirSafe(req.Project)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		t, err := openLookout(dir).ReopenTask(req.ID, s.actor(), time.Now())
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		p, payload := s.afterProjectMutation(req.Project)
		writeJSON(w, http.StatusOK, map[string]any{"task": t, "project": p, "payload": payload})
	case "/api/doc":
		if !requireWritePost(w, r) {
			return
		}
		var req struct {
			Project string `json:"project"`
			File    string `json:"file"`
			Content string `json:"content"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		dir, err := s.projectDirSafe(req.Project)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		if err := openLookout(dir).SaveDoc(req.File, req.Content); err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		p, payload := s.afterProjectMutation(req.Project)
		writeJSON(w, http.StatusOK, map[string]any{"project": p, "payload": payload})
	case "/api/log":
		if !requireWritePost(w, r) {
			return
		}
		var req struct {
			Project string `json:"project"`
			Task    int    `json:"task"`
			Text    string `json:"text"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		dir, err := s.projectDirSafe(req.Project)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		text := strings.TrimSpace(req.Text)
		if text == "" {
			writeJSONErr(w, http.StatusBadRequest, "log text is required")
			return
		}
		now := time.Now()
		entry := LogEntry{
			Date:  now.Format("2006-01-02"),
			Time:  now.Format("15:04"),
			Agent: s.actor(),
			Task:  req.Task,
			Text:  text,
		}
		if err := openLookout(dir).AppendLog(entry, false); err != nil {
			writeJSONErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		p, payload := s.afterProjectMutation(req.Project)
		writeJSON(w, http.StatusOK, map[string]any{"project": p, "payload": payload})
	case "/events":
		fl, ok := w.(http.Flusher)
		if !ok {
			http.Error(w, "streaming unsupported", 500)
			return
		}
		w.Header().Set("content-type", "text/event-stream")
		w.Header().Set("cache-control", "no-cache")
		c := make(chan []byte, 16)
		s.mu.Lock()
		s.clients[c] = true
		s.mu.Unlock()
		defer func() { s.mu.Lock(); delete(s.clients, c); s.mu.Unlock() }()
		b, _ := json.Marshal(s.live.Recent())
		fmt.Fprintf(w, "event: sessions\ndata: %s\n\n", b)
		fl.Flush()
		for {
			select {
			case m := <-c:
				w.Write(m)
				fl.Flush()
			case <-r.Context().Done():
				return
			}
		}
	default:
		http.NotFound(w, r)
	}
}

func serve(root, home string, port int, termdURL string, agySQL bool) error {
	var termdToken string
	if termdURL != "" {
		if isSafeTermdURL(termdURL) {
			tok, _ := os.ReadFile(filepath.Join(home, ".local/state/termd/token"))
			termdToken = strings.TrimSpace(string(tok))
		} else {
			log.Printf("warning: ignoring -termd token for non-loopback http URL %q", termdURL)
		}
	}
	cfg := defaultLiveConfig(root, home)
	cfg.AgySQL = agySQL
	s := &server{root: root, termdURL: termdURL, termdToken: termdToken, user: os.Getenv("USER"), port: port, live: newLive(cfg), clients: map[chan []byte]bool{}}
	s.rescan()
	s.live.Poll()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go s.loop(ctx)
	// logs hold private content: never listen beyond localhost
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	log.Printf("live dashboard: http://%s", addr)
	return http.ListenAndServe(addr, s)
}
