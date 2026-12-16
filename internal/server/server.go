package server

import (
	"context"
	"encoding/json"
	"errors"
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

	"github.com/rahulsushilsharma/lookout/internal/knowledge"
	"github.com/rahulsushilsharma/lookout/internal/live"
	"github.com/rahulsushilsharma/lookout/internal/project"
	"github.com/rahulsushilsharma/lookout/internal/ui"
)

const manifest = `{"name":"lookout","short_name":"lookout","start_url":"/","display":"standalone","background_color":"#f5f5f7","theme_color":"#f5f5f7"}`

type Server struct {
	termdURL, termdToken, user string
	port                       int
	ws                         *project.Workspace
	live                       *live.Live

	mu      sync.Mutex
	clients map[chan []byte]bool
}

func New(root, termdURL, termdToken, user string, port int, l *live.Live) *Server {
	return &Server{
		termdURL:   termdURL,
		termdToken: termdToken,
		user:       user,
		port:       port,
		ws:         project.NewWorkspace(root, nil),
		live:       l,
		clients:    map[chan []byte]bool{},
	}
}

func (s *Server) send(ev string, d any) {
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

func (s *Server) loop(ctx context.Context) {
	fast, mid, slow := time.NewTicker(1500*time.Millisecond), time.NewTicker(10*time.Second), time.NewTicker(5*time.Minute)
	defer fast.Stop()
	defer mid.Stop()
	defer slow.Stop()

	agyEvents := s.live.Watch(ctx)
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
			if payload, ok := s.ws.Refresh(names); ok {
				s.send("projects", payload)
			}
		case <-slow.C:
			s.send("projects", s.ws.Rescan())
		}
	}
}

func (s *Server) page() string {
	snap := s.ws.Snapshot()
	return ui.RenderHTML(snap.Root, snap.Projects, snap.Loose, time.Now(), ui.PageOptions{
		Live:       true,
		TermdURL:   s.termdURL,
		TermdToken: s.termdToken,
	})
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

func (s *Server) actor() string {
	if s.user != "" {
		return s.user
	}
	return "human"
}

func handleProjectPost[Req any](
	s *Server,
	w http.ResponseWriter,
	r *http.Request,
	projectOf func(Req) string,
	fn func(knowledge.Store, Req) (map[string]any, int, error),
) {
	if !requireWritePost(w, r) {
		return
	}
	var req Req
	if !readJSONBody(w, r, &req) {
		return
	}
	name := projectOf(req)
	store, err := s.ws.Open(name)
	if err != nil {
		writeJSONErr(w, http.StatusBadRequest, err.Error())
		return
	}
	extra, errStatus, err := fn(store, req)
	if err != nil {
		if errStatus == 0 {
			errStatus = http.StatusBadRequest
		}
		writeJSONErr(w, errStatus, err.Error())
		return
	}
	p, payload := s.ws.RefreshProject(name)
	s.send("projects", payload)
	resp := map[string]any{"project": p, "payload": payload}
	for k, v := range extra {
		resp[k] = v
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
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
			w.Write(ui.LiveJS)
		} else {
			w.Write(ui.TermJS)
		}
	case "/scene.js", "/three.min.js":
		w.Header().Set("content-type", "text/javascript")
		if r.URL.Path == "/scene.js" {
			w.Write(ui.SceneJS)
		} else {
			w.Write(ui.ThreeJS)
		}
	case "/manifest.webmanifest":
		w.Header().Set("content-type", "application/manifest+json")
		fmt.Fprint(w, manifest)
	case "/api/sessions":
		writeJSON(w, http.StatusOK, s.live.Recent())
	case "/api/projects":
		writeJSON(w, http.StatusOK, s.ws.Snapshot())
	case "/api/brief":
		store, err := s.ws.Open(r.URL.Query().Get("project"))
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, err.Error())
			return
		}
		full := r.URL.Query().Get("full") == "1"
		b, err := store.Brief(full)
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
		payload := s.ws.Rescan()
		s.send("projects", payload)
		writeJSON(w, http.StatusOK, payload)
	case "/api/init":
		type initReq struct {
			Project string `json:"project"`
		}
		handleProjectPost(s, w, r, func(q initReq) string { return q.Project }, func(store knowledge.Store, _ initReq) (map[string]any, int, error) {
			_, err := store.Init()
			return nil, http.StatusInternalServerError, err
		})
	case "/api/tasks/add":
		type addReq struct {
			Project string `json:"project"`
			Raw     string `json:"raw"`
		}
		handleProjectPost(s, w, r, func(q addReq) string { return q.Project }, func(store knowledge.Store, q addReq) (map[string]any, int, error) {
			t, err := store.AddTask(q.Raw)
			return map[string]any{"task": t}, http.StatusBadRequest, err
		})
	case "/api/tasks/start":
		type startReq struct {
			Project string `json:"project"`
			ID      int    `json:"id"`
			Owner   string `json:"owner"`
		}
		handleProjectPost(s, w, r, func(q startReq) string { return q.Project }, func(store knowledge.Store, q startReq) (map[string]any, int, error) {
			t, err := store.StartTask(q.ID, q.Owner, s.actor(), time.Now())
			return map[string]any{"task": t}, http.StatusBadRequest, err
		})
	case "/api/tasks/done":
		type taskIDReq struct {
			Project string `json:"project"`
			ID      int    `json:"id"`
		}
		handleProjectPost(s, w, r, func(q taskIDReq) string { return q.Project }, func(store knowledge.Store, q taskIDReq) (map[string]any, int, error) {
			t, err := store.CompleteTask(q.ID, s.actor(), time.Now())
			return map[string]any{"task": t}, http.StatusBadRequest, err
		})
	case "/api/tasks/reopen":
		type taskIDReq struct {
			Project string `json:"project"`
			ID      int    `json:"id"`
		}
		handleProjectPost(s, w, r, func(q taskIDReq) string { return q.Project }, func(store knowledge.Store, q taskIDReq) (map[string]any, int, error) {
			t, err := store.ReopenTask(q.ID, s.actor(), time.Now())
			return map[string]any{"task": t}, http.StatusBadRequest, err
		})
	case "/api/doc":
		type docReq struct {
			Project string `json:"project"`
			File    string `json:"file"`
			Content string `json:"content"`
		}
		handleProjectPost(s, w, r, func(q docReq) string { return q.Project }, func(store knowledge.Store, q docReq) (map[string]any, int, error) {
			return nil, http.StatusBadRequest, store.SaveDoc(q.File, q.Content)
		})
	case "/api/log":
		type logReq struct {
			Project string `json:"project"`
			Task    int    `json:"task"`
			Text    string `json:"text"`
		}
		handleProjectPost(s, w, r, func(q logReq) string { return q.Project }, func(store knowledge.Store, q logReq) (map[string]any, int, error) {
			err := store.Log(s.actor(), q.Task, q.Text, time.Now())
			if errors.Is(err, knowledge.ErrLogTextRequired) {
				return nil, http.StatusBadRequest, err
			}
			return nil, http.StatusInternalServerError, err
		})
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

func Serve(root, home string, port int, termdURL string, agySQL bool) error {
	var termdToken string
	if termdURL != "" {
		if isSafeTermdURL(termdURL) {
			tok, _ := os.ReadFile(filepath.Join(home, ".local/state/termd/token"))
			termdToken = strings.TrimSpace(string(tok))
		} else {
			log.Printf("warning: ignoring -termd token for non-loopback http URL %q", termdURL)
		}
	}
	cfg := live.DefaultConfig(root, home)
	cfg.AgySQL = agySQL
	s := New(root, termdURL, termdToken, os.Getenv("USER"), port, live.New(cfg))
	s.ws.Rescan()
	s.live.Poll()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go s.loop(ctx)
	// logs hold private content: never listen beyond localhost
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	log.Printf("live dashboard: http://%s", addr)
	return http.ListenAndServe(addr, s)
}
