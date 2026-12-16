package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestServerHostAndOrigin(t *testing.T) {
	dir := t.TempDir()
	s := &server{
		root:    dir,
		port:    4321,
		live:    newLive(defaultLiveConfig(dir, dir)),
		clients: map[chan []byte]bool{},
	}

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

func TestPageOfflineAndTermsHidden(t *testing.T) {
	dir := t.TempDir()
	s := &server{
		root:    dir,
		port:    4321,
		live:    newLive(defaultLiveConfig(dir, dir)),
		clients: map[chan []byte]bool{},
	}

	getPage := func() string {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Host = "127.0.0.1:4321"
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET / = %d", rec.Code)
		}
		return rec.Body.String()
	}

	// Without termd token: no Terminals tab, no term.js, no CDN requests.
	body := getPage()
	for _, banned := range []string{`href="#terms"`, "v-terms", "term.js", "cdn.jsdelivr.net"} {
		if strings.Contains(body, banned) {
			t.Errorf("unconfigured page unexpectedly contains %q", banned)
		}
	}

	// With termd token: Terminals tab, view, and term.js are included.
	s.termdURL = "http://127.0.0.1:4322"
	s.termdToken = "secret"
	body = getPage()
	for _, want := range []string{`href="#terms"`, "v-terms", "term.js"} {
		if !strings.Contains(body, want) {
			t.Errorf("configured page missing %q", want)
		}
	}

	// Static HTML: no CDN requests and no Terminals tab.
	static := renderHTML(dir, nil, nil, time.Now(), PageOptions{})
	for _, banned := range []string{"cdn.jsdelivr.net", `href="#terms"`} {
		if strings.Contains(static, banned) {
			t.Errorf("static HTML unexpectedly contains %q", banned)
		}
	}
}

func TestDefaultRoot(t *testing.T) {
	t.Setenv("LOOKOUT_ROOT", "")
	t.Setenv("DASH_ROOT", "")
	if got := defaultRoot(); got != "" {
		t.Fatalf("empty env: got %q", got)
	}

	t.Setenv("DASH_ROOT", "/legacy")
	if got := defaultRoot(); got != "/legacy" {
		t.Fatalf("fallback env: got %q, want /legacy", got)
	}

	t.Setenv("LOOKOUT_ROOT", "/modern")
	if got := defaultRoot(); got != "/modern" {
		t.Fatalf("LOOKOUT_ROOT: got %q, want /modern", got)
	}
}

func TestInteractiveAPIs(t *testing.T) {
	root := t.TempDir()
	projDir := filepath.Join(root, "alpha")
	if err := os.Mkdir(projDir, 0o755); err != nil {
		t.Fatal(err)
	}
	s := &server{
		root:    root,
		user:    "tester",
		port:    4321,
		live:    newLive(defaultLiveConfig(root, root)),
		clients: map[chan []byte]bool{},
	}
	s.rescan()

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
	s := &server{
		root:    root,
		port:    4321,
		live:    newLive(defaultLiveConfig(root, root)),
		clients: map[chan []byte]bool{},
	}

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
