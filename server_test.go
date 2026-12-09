package main

import (
	"net/http"
	"net/http/httptest"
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
