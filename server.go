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
	//go:embed assets/live.css
	liveCSS string
	//go:embed assets/live.js
	liveJS []byte
	//go:embed assets/term.js
	termJS []byte
)

// agentsView is the live agents screen; termsView is included only when termd is configured.
const agentsView = `<section class="view" id="v-agents" aria-labelledby="vt" hidden><div id="sessions"><div class="sk"></div><div class="sk"></div><div class="sk"></div></div></section>`

func termsView() string {
	return `<section class="view" id="v-terms" aria-labelledby="vt" hidden>
<div class="empty" id="tdown" hidden>` + icon("plugs", "") + `<h3>Terminal tabs are off</h3><p>They need the optional <code>termd</code> daemon running on <code>-termd</code>.</p></div>
<div class="empty" id="tnone">` + icon("terminal", "") + `<h3>No terminals open</h3><p>Open a project and start a terminal, claude or agy tab.</p></div>
<div id="tp" hidden role="region" aria-label="Terminals"><div id="tabs" role="tablist"></div><div id="tx"></div></div></section>`
}

const xterm = `<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css" integrity="sha384-8Xk9wy/gzEDUKrXtrmCFa2bBuK3BpjpDuL/p0SeKQX19Khl/M+lHOgD/CyYf7efP" crossorigin="anonymous">
<script src="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js" integrity="sha384-M169f14mRZOXm3hD/v2Ti0ThIT/RnAQagXA9nlE15yHAtrW19gdePJh/HaTzUOe/" crossorigin="anonymous"></script>
<script src="https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js" integrity="sha384-iF+jqbuti4XlB64clWgFWYEscb+UnSRv3VgVikGYZu+otNFnSHr7y7NcKfBnGizn" crossorigin="anonymous"></script>`

const manifest = `{"name":"lookout","short_name":"lookout","start_url":"/","display":"standalone","background_color":"#f5f5f7","theme_color":"#f5f5f7"}`

type server struct {
	root, termdURL, termdToken string
	port                       int
	live                       *Live

	mu      sync.Mutex
	data    []P
	loose   []string
	clients map[chan []byte]bool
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

func (s *server) body() Body {
	s.mu.Lock()
	defer s.mu.Unlock()
	return renderBody(s.data, s.loose)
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
				s.send("cards", s.body())
			}
		case <-slow.C:
			s.rescan()
			s.send("cards", s.body())
		}
	}
}

func (s *server) page() string {
	v := agentsView
	script := `<script src="/live.js"></script>`
	showTerms := s.termdToken != ""
	if showTerms {
		v += "\n" + termsView()
		tok, _ := json.Marshal(map[string]string{"url": s.termdURL, "tok": s.termdToken}) // json escapes < > &
		script += xterm + `<script>const TD=` + string(tok) + `</script><script src="/term.js"></script>`
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return renderHTML(s.root, s.data, s.loose, time.Now(), PageOptions{ExtraCSS: liveCSS, Views: v, Script: script, ShowTerms: showTerms})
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
	case "/manifest.webmanifest":
		w.Header().Set("content-type", "application/manifest+json")
		fmt.Fprint(w, manifest)
	case "/api/sessions":
		w.Header().Set("content-type", "application/json")
		json.NewEncoder(w).Encode(s.live.Recent())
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
	s := &server{root: root, termdURL: termdURL, termdToken: termdToken, port: port, live: newLive(cfg), clients: map[chan []byte]bool{}}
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
