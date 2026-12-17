package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/live"
	"github.com/rahulsushilsharma/lookout/web"
)

func TestServerHostAndOrigin(t *testing.T) {
	dir := t.TempDir()
	s := New(dir, "", "", "", 4321, live.New(live.DefaultConfig(dir, dir)))

	cases := []struct {
		name   string
		host   string
		origin string
		want   int
	}{
		{"loopback ip", "127.0.0.1:4321", "", http.StatusOK},
		{"localhost", "localhost:4321", "http://localhost:4321", http.StatusOK},
		{"ipv6 loopback", "[::1]:4321", "http://[::1]:4321", http.StatusOK},
		{"evil host", "evil.com:4321", "", http.StatusForbidden},
		{"wrong port", "127.0.0.1:9999", "", http.StatusForbidden},
		{"evil origin", "127.0.0.1:4321", "https://evil.com", http.StatusForbidden},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/sessions", nil)
			req.Host = tc.host
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			rec := httptest.NewRecorder()
			s.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("got %d, want %d", rec.Code, tc.want)
			}
		})
	}
}

func TestIsSafeTermdURL(t *testing.T) {
	cases := map[string]bool{
		"http://127.0.0.1:4322":   true,
		"http://localhost:4322":   true,
		"http://[::1]:4322":       true,
		"https://example.com":     true,
		"http://192.168.1.5:4322": false,
		"http://evil.com:4322":    false,
		"ftp://127.0.0.1:4322":    false,
	}
	for in, want := range cases {
		if got := isSafeTermdURL(in); got != want {
			t.Errorf("isSafeTermdURL(%q) = %v, want %v", in, got, want)
		}
	}
}

func TestPageAndConfig(t *testing.T) {
	dir := t.TempDir()
	s := New(dir, "", "", "", 4321, live.New(live.DefaultConfig(dir, dir)))

	get := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Host = "127.0.0.1:4321"
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		return rec
	}

	// The page is static: no inline boot data, no secrets, no CDN requests.
	page := get("/")
	if page.Code != http.StatusOK || !strings.Contains(page.Body.String(), `src="/app.js"`) {
		t.Fatalf("GET / = %d", page.Code)
	}
	for _, banned := range []string{"cdn.jsdelivr.net", `id="boot"`, "TD="} {
		if strings.Contains(page.Body.String(), banned) {
			t.Errorf("page unexpectedly contains %q", banned)
		}
	}

	config := func() (cfg struct {
		Root  string            `json:"root"`
		Termd map[string]string `json:"termd"`
	}) {
		rec := get("/api/config")
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &cfg) != nil {
			t.Fatalf("GET /api/config = %d %s", rec.Code, rec.Body.String())
		}
		return cfg
	}

	// URL without a token is not exposed: the UI treats an empty token as "terminals off".
	s.termdURL = "http://127.0.0.1:4322"
	if c := config(); c.Root != dir || c.Termd["tok"] != "" || c.Termd["url"] != "" {
		t.Errorf("unconfigured config = %+v", c)
	}
	s.termdToken = "secret"
	if c := config(); c.Termd["tok"] != "secret" || c.Termd["url"] != s.termdURL {
		t.Errorf("configured config = %+v", c)
	}

	// Static files keep the Host guard.
	req := httptest.NewRequest(http.MethodGet, "/app.js", nil)
	req.Host = "evil.com"
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Errorf("GET /app.js with bad Host = %d, want 403", rec.Code)
	}
}

func TestInteractiveAPIs(t *testing.T) {
	root := t.TempDir()
	projDir := filepath.Join(root, "alpha")
	if err := os.Mkdir(projDir, 0o755); err != nil {
		t.Fatal(err)
	}
	s := New(root, "", "", "tester", 4321, live.New(live.DefaultConfig(root, root)))
	s.ws.Rescan()

	doReq := func(method, path string, body any) *httptest.ResponseRecorder {
		var r *http.Request
		if body != nil {
			b, _ := json.Marshal(body)
			r = httptest.NewRequest(method, path, bytes.NewReader(b))
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("X-Lookout", "1")
		} else {
			r = httptest.NewRequest(method, path, nil)
		}
		r.Host = "127.0.0.1:4321"
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, r)
		return rec
	}

	if rec := doReq(http.MethodGet, "/api/projects", nil); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"alpha"`) {
		t.Fatalf("GET /api/projects = %d %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPost, "/api/init", map[string]any{"project": "alpha"}); rec.Code != http.StatusOK {
		t.Fatalf("POST /api/init = %d %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPost, "/api/tasks/add", map[string]any{"project": "alpha", "raw": "ship UI @claude #ui"}); rec.Code != http.StatusOK {
		t.Fatalf("POST /api/tasks/add = %d %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPost, "/api/tasks/start", map[string]any{"project": "alpha", "id": 1}); rec.Code != http.StatusOK {
		t.Fatalf("POST /api/tasks/start = %d %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPost, "/api/tasks/done", map[string]any{"project": "alpha", "id": 1}); rec.Code != http.StatusOK {
		t.Fatalf("POST /api/tasks/done = %d %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPost, "/api/tasks/reopen", map[string]any{"project": "alpha", "id": 1}); rec.Code != http.StatusOK {
		t.Fatalf("POST /api/tasks/reopen = %d %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPost, "/api/doc", map[string]any{"project": "alpha", "file": "direction.md", "content": "# Direction\n\nAiry macOS UI"}); rec.Code != http.StatusOK {
		t.Fatalf("POST /api/doc = %d %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPost, "/api/log", map[string]any{"project": "alpha", "task": 1, "text": "checked layout"}); rec.Code != http.StatusOK {
		t.Fatalf("POST /api/log = %d %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodGet, "/api/brief?project=alpha", nil); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Airy macOS UI") {
		t.Fatalf("GET /api/brief = %d %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(http.MethodPost, "/api/rescan", map[string]any{}); rec.Code != http.StatusOK {
		t.Fatalf("POST /api/rescan = %d %s", rec.Code, rec.Body.String())
	}
}

func TestInteractiveAPISecurity(t *testing.T) {
	root := t.TempDir()
	_ = os.Mkdir(filepath.Join(root, "alpha"), 0o755)
	s := New(root, "", "", "", 4321, live.New(live.DefaultConfig(root, root)))

	// Missing X-Lookout header -> 403
	r := httptest.NewRequest(http.MethodPost, "/api/rescan", strings.NewReader(`{}`))
	r.Host = "127.0.0.1:4321"
	r.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, r)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("missing X-Lookout = %d, want 403", rec.Code)
	}

	// Wrong Content-Type -> 415
	r = httptest.NewRequest(http.MethodPost, "/api/rescan", strings.NewReader(`{}`))
	r.Host = "127.0.0.1:4321"
	r.Header.Set("Content-Type", "text/plain")
	r.Header.Set("X-Lookout", "1")
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, r)
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("wrong content-type = %d, want 415", rec.Code)
	}

	// Wrong HTTP method -> 405
	r = httptest.NewRequest(http.MethodGet, "/api/rescan", nil)
	r.Host = "127.0.0.1:4321"
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, r)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET /api/rescan = %d, want 405", rec.Code)
	}

	// Path traversal project names -> 400
	for _, bad := range []string{"../evil", ".git", "a/b", ""} {
		r = httptest.NewRequest(http.MethodPost, "/api/init", strings.NewReader(`{"project":"`+bad+`"}`))
		r.Host = "127.0.0.1:4321"
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Lookout", "1")
		rec = httptest.NewRecorder()
		s.ServeHTTP(rec, r)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("bad project %q = %d, want 400", bad, rec.Code)
		}
	}
}

func TestStaticAssetsAndNotFound(t *testing.T) {
	dir := t.TempDir()
	s := New(dir, "", "", "", 4321, live.New(live.DefaultConfig(dir, dir)))

	for _, path := range []string{"/app.js", "/live.js", "/term.js", "/scene.js", "/three.min.js"} {
		want, _ := web.FS.ReadFile(path[1:])
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Host = "127.0.0.1:4321"
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("content-type"), "text/javascript") || !bytes.Equal(rec.Body.Bytes(), want) {
			t.Fatalf("GET %s failed: code=%d ct=%q len=%d", path, rec.Code, rec.Header().Get("content-type"), rec.Body.Len())
		}
	}

	req := httptest.NewRequest(http.MethodGet, "/manifest.webmanifest", nil)
	req.Host = "127.0.0.1:4321"
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	var man map[string]string
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &man) != nil || man["name"] != "lookout" {
		t.Fatalf("manifest = %d %s", rec.Code, rec.Body.String())
	}

	req404 := httptest.NewRequest(http.MethodGet, "/does-not-exist", nil)
	req404.Host = "127.0.0.1:4321"
	rec404 := httptest.NewRecorder()
	s.ServeHTTP(rec404, req404)
	if rec404.Code != http.StatusNotFound {
		t.Fatalf("GET /does-not-exist = %d, want 404", rec404.Code)
	}
}

type noFlushWriter struct {
	header http.Header
	code   int
	body   bytes.Buffer
}

func (w *noFlushWriter) Header() http.Header         { return w.header }
func (w *noFlushWriter) Write(p []byte) (int, error) { return w.body.Write(p) }
func (w *noFlushWriter) WriteHeader(code int)        { w.code = code }

func TestSSEEventsAndBroadcast(t *testing.T) {
	dir := t.TempDir()
	s := New(dir, "", "", "", 0, live.New(live.DefaultConfig(dir, dir)))

	// Non-Flusher ResponseWriter -> 500
	nfw := &noFlushWriter{header: http.Header{}}
	rNF := httptest.NewRequest(http.MethodGet, "/events", nil)
	rNF.Host = "127.0.0.1"
	s.ServeHTTP(nfw, rNF)
	if nfw.code != http.StatusInternalServerError {
		t.Fatalf("non-flusher /events = %d, want 500", nfw.code)
	}

	// Full slow client channel must not block send().
	slow := make(chan []byte, 1)
	slow <- []byte("full")
	s.mu.Lock()
	s.clients[slow] = true
	s.mu.Unlock()
	s.send("ping", 1)
	s.mu.Lock()
	delete(s.clients, slow)
	s.mu.Unlock()

	// Real SSE stream over httptest.Server
	ts := httptest.NewServer(s)
	defer ts.Close()

	ctx, cancel := context.WithCancel(context.Background())
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ts.URL+"/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	rd := bufio.NewReader(resp.Body)
	readEvent := func() string {
		var sb strings.Builder
		for {
			line, err := rd.ReadString('\n')
			if err != nil {
				t.Fatalf("read SSE: %v", err)
			}
			sb.WriteString(line)
			if line == "\n" {
				return sb.String()
			}
		}
	}

	first := readEvent()
	if !strings.Contains(first, "event: sessions") {
		t.Fatalf("first SSE event = %q", first)
	}

	s.send("projects", map[string]string{"ok": "1"})
	second := readEvent()
	if !strings.Contains(second, "event: projects") || !strings.Contains(second, `"ok":"1"`) {
		t.Fatalf("second SSE event = %q", second)
	}

	cancel()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		s.mu.Lock()
		n := len(s.clients)
		s.mu.Unlock()
		if n == 0 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("SSE client was not unregistered after disconnect")
}

func TestLoopCancellation(t *testing.T) {
	dir := t.TempDir()
	s := New(dir, "", "", "", 4321, live.New(live.DefaultConfig(dir, dir)))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		s.loop(ctx)
		close(done)
	}()
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("loop did not stop on context cancel")
	}
}

func TestAPIErrorsAndEdgeCases(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "alpha"), 0o755); err != nil {
		t.Fatal(err)
	}
	// Empty user exercises actor() -> "human" fallback.
	s := New(root, "", "", "", 4321, live.New(live.DefaultConfig(root, root)))
	s.ws.Rescan()

	postRaw := func(path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		r.Host = "127.0.0.1:4321"
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Lookout", "1")
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, r)
		return rec
	}

	// Host/Origin edge cases
	rEmptyHost := httptest.NewRequest(http.MethodGet, "/api/projects", nil)
	rEmptyHost.Host = ""
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, rEmptyHost)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("empty host = %d, want 403", rec.Code)
	}

	rBadOrigin := httptest.NewRequest(http.MethodGet, "/api/projects", nil)
	rBadOrigin.Host = "127.0.0.1:4321"
	rBadOrigin.Header.Set("Origin", "http://[::1]:bad")
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, rBadOrigin)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("bad origin = %d, want 403", rec.Code)
	}

	if isSafeTermdURL("http://") || isSafeTermdURL("https://") {
		t.Fatal("empty-host URLs should not be safe termd URLs")
	}

	// /api/brief errors and ?full=1
	rBriefBad := httptest.NewRequest(http.MethodGet, "/api/brief?project=../bad", nil)
	rBriefBad.Host = "127.0.0.1:4321"
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, rBriefBad)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad brief project = %d, want 400", rec.Code)
	}

	rBriefUninit := httptest.NewRequest(http.MethodGet, "/api/brief?project=alpha", nil)
	rBriefUninit.Host = "127.0.0.1:4321"
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, rBriefUninit)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("uninitialized brief = %d, want 404", rec.Code)
	}

	// Malformed & oversized JSON
	if rec := postRaw("/api/tasks/add", `{bad`); rec.Code != http.StatusBadRequest {
		t.Fatalf("malformed json = %d, want 400", rec.Code)
	}
	huge := `{"project":"alpha","raw":"` + strings.Repeat("a", 260<<10) + `"}`
	if rec := postRaw("/api/tasks/add", huge); rec.Code != http.StatusBadRequest {
		t.Fatalf("oversized json = %d, want 400", rec.Code)
	}

	// Initialize alpha and test task/doc/log errors + explicit owner + actor "human".
	if rec := postRaw("/api/init", `{"project":"alpha"}`); rec.Code != http.StatusOK {
		t.Fatalf("init = %d %s", rec.Code, rec.Body.String())
	}
	if rec := postRaw("/api/tasks/add", `{"project":"alpha","raw":"   "}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("empty task = %d, want 400", rec.Code)
	}
	if rec := postRaw("/api/tasks/add", `{"project":"alpha","raw":"verify api"}`); rec.Code != http.StatusOK {
		t.Fatalf("add task = %d", rec.Code)
	}
	if rec := postRaw("/api/tasks/start", `{"project":"alpha","id":1,"owner":"@alice"}`); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"owner":"alice"`) {
		t.Fatalf("start task = %d %s", rec.Code, rec.Body.String())
	}
	if rec := postRaw("/api/tasks/start", `{"project":"alpha","id":99}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("missing start = %d, want 400", rec.Code)
	}
	if rec := postRaw("/api/tasks/done", `{"project":"alpha","id":99}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("missing done = %d, want 400", rec.Code)
	}
	if rec := postRaw("/api/tasks/reopen", `{"project":"alpha","id":99}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("missing reopen = %d, want 400", rec.Code)
	}
	if rec := postRaw("/api/doc", `{"project":"alpha","file":"tasks.md","content":"x"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad doc = %d, want 400", rec.Code)
	}
	if rec := postRaw("/api/log", `{"project":"alpha","task":1,"text":"   "}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("blank log = %d, want 400", rec.Code)
	}
	if rec := postRaw("/api/log", `{"project":"alpha","task":1,"text":"human note"}`); rec.Code != http.StatusOK {
		t.Fatalf("valid log = %d %s", rec.Code, rec.Body.String())
	}
	logBytes, _ := os.ReadFile(filepath.Join(root, "alpha", ".lookout", "log.md"))
	if !strings.Contains(string(logBytes), "@human T1 human note") {
		t.Fatalf("expected @human actor in log:\n%s", string(logBytes))
	}

	rBriefFull := httptest.NewRequest(http.MethodGet, "/api/brief?project=alpha&full=1", nil)
	rBriefFull.Host = "127.0.0.1:4321"
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, rBriefFull)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "verify api") {
		t.Fatalf("brief full = %d %s", rec.Code, rec.Body.String())
	}
}
