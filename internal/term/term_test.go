//go:build unix

package term

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func testServer(t *testing.T, root, home string) (*server, *httptest.Server) {
	t.Helper()
	t.Setenv("SHELL", "/bin/sh")
	s, err := newServer(root, home, 4321)
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.handler())
	t.Cleanup(func() {
		ts.Close()
		for _, tb := range s.list() {
			tb.kill()
		}
		waitFor(t, func() bool { // let pumps finish saving before TempDir is removed
			for _, i := range s.infos() {
				if i.Exited == nil {
					return false
				}
			}
			return true
		})
		s.save()
	})
	return s, ts
}

func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	for range 500 {
		if ok() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("timed out")
}

func do(t *testing.T, method, url, body string, hdr map[string]string) (int, string) {
	t.Helper()
	req, _ := http.NewRequest(method, url, strings.NewReader(body))
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var b strings.Builder
	buf := make([]byte, 4096)
	for {
		n, err := res.Body.Read(buf)
		b.Write(buf[:n])
		if err != nil {
			return res.StatusCode, b.String()
		}
	}
}

func TestValidProject(t *testing.T) {
	r := t.TempDir()
	os.Mkdir(filepath.Join(r, "app"), 0o755)
	os.WriteFile(filepath.Join(r, "file"), nil, 0o644)
	for p, want := range map[string]bool{"app": true, "": false, ".": false, "..": false, "app/..": false, "../x": false, "missing": false, "file": false} {
		if got := validProject(r, p); got != want {
			t.Errorf("validProject(%q) = %v, want %v", p, got, want)
		}
	}
}

func TestRingAppend(t *testing.T) {
	r := ringAppend(nil, []byte("abcdef"), 4)
	if r = ringAppend(r, []byte("gh"), 4); string(r) != "efgh" {
		t.Fatalf("ring = %q", r)
	}
}

func TestListenAddr(t *testing.T) {
	for in, ok := range map[string]bool{
		"http://127.0.0.1:4322": true, "http://localhost:9": true, "http://[::1]:9": true,
		"http://0.0.0.0:4322": false, "http://example.com:80": false, "https://127.0.0.1:4322": false, "http://127.0.0.1": false, "": false,
	} {
		if _, err := listenAddr(in); (err == nil) != ok {
			t.Errorf("listenAddr(%q) err = %v, want ok=%v", in, err, ok)
		}
	}
}

func TestCommand(t *testing.T) {
	for _, c := range []struct {
		kind, id string
		restore  bool
		want     string
	}{
		{"claude", "x", true, "claude --resume x || claude --session-id x; exec $SHELL -l"},
		{"claude", "x", false, "claude --session-id x; exec $SHELL -l"},
		{"agy", "x", true, "agy --conversation x; exec $SHELL -l"},
		{"agy", "", true, "agy; exec $SHELL -l"},
		{"shell", "", true, "exec $SHELL -l"},
	} {
		i := tabInfo{Kind: c.kind, AgentID: c.id}
		if got := i.command(c.restore); got != c.want {
			t.Errorf("%+v: got %q", c, got)
		}
	}
	i := tabInfo{Kind: "claude"}
	i.command(false)
	if len(i.AgentID) != 36 {
		t.Errorf("claude tab got no session id: %q", i.AgentID)
	}
}

func TestGuard(t *testing.T) {
	s, ts := testServer(t, t.TempDir(), t.TempDir())
	for _, c := range []struct {
		name, method, tok, origin string
		want                      int
	}{
		{"no token", "GET", "", "", 403},
		{"wrong token", "GET", "nope", "", 403},
		{"token", "GET", s.token, "", 200},
		{"dashboard origin", "GET", s.token, "http://127.0.0.1:4321", 200},
		{"other port", "GET", s.token, "http://127.0.0.1:9999", 403},
		{"other site", "GET", s.token, "https://evil.example", 403},
		{"preflight", "OPTIONS", "", "http://localhost:4321", 204},
		{"preflight other site", "OPTIONS", "", "https://evil.example", 403},
	} {
		h := map[string]string{"X-Token": c.tok}
		if c.origin != "" {
			h["Origin"] = c.origin
		}
		if got, _ := do(t, c.method, ts.URL+"/tabs", "", h); got != c.want {
			t.Errorf("%s: got %d, want %d", c.name, got, c.want)
		}
	}
	if st, err := os.Stat(filepath.Join(s.stateDir, "token")); err != nil || st.Mode().Perm() != 0o600 {
		t.Errorf("token file: %v %v", st, err)
	}
}

func TestTabLifecycle(t *testing.T) {
	root, home := t.TempDir(), t.TempDir()
	os.Mkdir(filepath.Join(root, "app"), 0o755)
	s, ts := testServer(t, root, home)
	auth := map[string]string{"X-Token": s.token}

	if code, _ := do(t, "POST", ts.URL+"/tabs", `{"project":"../x","kind":"shell"}`, auth); code != 403 {
		t.Fatalf("bad project: %d", code)
	}
	if code, _ := do(t, "POST", ts.URL+"/tabs", `{"project":"app","kind":"rm"}`, auth); code != 403 {
		t.Fatalf("bad kind: %d", code)
	}
	code, body := do(t, "POST", ts.URL+"/tabs", `{"project":"app","kind":"shell"}`, auth)
	var info tabInfo
	if err := json.Unmarshal([]byte(body), &info); code != 200 || err != nil || info.Project != "app" {
		t.Fatalf("create: %d %q", code, body)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, ts.URL+"/tabs/"+info.ID+"/ws?t="+s.token, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.CloseNow()
	c.Write(ctx, websocket.MessageBinary, []byte("\x01[123,45]"))
	c.Write(ctx, websocket.MessageBinary, []byte("stty size; pwd\r"))
	var got strings.Builder
	for !strings.Contains(got.String(), "45 123") || !strings.Contains(got.String(), "/app") {
		_, m, err := c.Read(ctx)
		if err != nil {
			t.Fatalf("%v; got %q", err, got.String())
		}
		got.Write(m)
	}

	// What the program draws becomes the tab's state, and leaving it clears the state.
	c.Write(ctx, websocket.MessageBinary, []byte("clear; printf '> 1. Yes, run command\\n  4. No\\n tab Amend\\nesc to cancel'; read x\r"))
	waitFor(t, func() bool { s.sampleScreens(); return s.infos()[0].State == stateApproval })
	if s.infos()[0].Since == 0 {
		t.Error("state has no start time")
	}
	c.Write(ctx, websocket.MessageBinary, []byte("\rclear\r"))
	waitFor(t, func() bool { s.sampleScreens(); i := s.infos()[0]; return i.State == "" && i.Since == 0 })

	// An exited tab stays listed and can be restarted.
	c.Write(ctx, websocket.MessageBinary, []byte("exit 3\r"))
	waitFor(t, func() bool { e := s.infos()[0].Exited; return e != nil && *e == 3 })
	if code, _ := do(t, "POST", ts.URL+"/tabs/"+info.ID+"/restart", "", auth); code != 204 || s.infos()[0].Exited != nil {
		t.Fatalf("restart: %d %+v", code, s.infos()[0])
	}

	if code, _ := do(t, "DELETE", ts.URL+"/tabs/"+info.ID, "", auth); code != 204 || len(s.infos()) != 0 {
		t.Fatalf("delete: %d", code)
	}
	if code, _ := do(t, "DELETE", ts.URL+"/tabs/"+info.ID, "", auth); code != 404 {
		t.Fatalf("second delete: %d", code)
	}
}

func TestRestore(t *testing.T) {
	root, home := t.TempDir(), t.TempDir()
	os.Mkdir(filepath.Join(root, "app"), 0o755)
	s, _ := testServer(t, root, home)
	tabs := filepath.Join(s.stateDir, "tabs.json")
	// The format the standalone termd wrote.
	os.WriteFile(tabs, []byte(`[{"id":"a","project":"app","kind":"shell","created":1,"exited":0,"state":"approval","since":5},{"id":"b","project":"gone","kind":"claude","agentId":"keep-me","created":2}]`), 0o600)
	os.WriteFile(s.scrollPath("a"), []byte("old output"), 0o600)
	if err := s.restore(); err != nil {
		t.Fatal(err)
	}
	s.save()
	if got := s.infos(); len(got) != 1 || got[0].ID != "a" || got[0].Exited != nil || got[0].State != "" {
		t.Fatalf("restored = %+v", got)
	}
	tb := s.list()[0]
	tb.mu.Lock()
	ring := string(tb.ring)
	tb.mu.Unlock()
	if !strings.HasPrefix(ring, "old output") {
		t.Errorf("scrollback = %q", ring)
	}
	if b, _ := os.ReadFile(tabs); !strings.Contains(string(b), "keep-me") {
		t.Errorf("a tab outside root was erased: %s", b)
	}
}

func TestRestoreKeepsUnreadableList(t *testing.T) {
	s, _ := testServer(t, t.TempDir(), t.TempDir())
	os.WriteFile(filepath.Join(s.stateDir, "tabs.json"), []byte("{broken"), 0o600)
	if err := s.restore(); err == nil {
		t.Fatal("want an error, not an empty start that overwrites the list")
	}
}

func TestClaimAgyOnce(t *testing.T) {
	s := &server{tabs: []*tab{newTab(tabInfo{ID: "a"}), newTab(tabInfo{ID: "b"})}}
	if !s.claimAgy(s.tabs[0], "conv") || s.claimAgy(s.tabs[1], "conv") {
		t.Fatal("two tabs claimed one conversation")
	}
}

func TestLockState(t *testing.T) {
	dir := t.TempDir()
	f, err := lockState(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := lockState(dir); err == nil {
		t.Fatal("second lock succeeded")
	}
	f.Close()
}

func TestUnitQuoting(t *testing.T) {
	u := unit("/opt/my apps/lookout", "/home/a/50% $x", "http://127.0.0.1:4322", 4321, "/bin:/a b", "/bin/sh")
	for _, want := range []string{`ExecStart="/opt/my apps/lookout" -root "/home/a/50%% $$x" -termd "http://127.0.0.1:4322" -port 4321 term`, `Environment="PATH=/bin:/a b"`} {
		if !strings.Contains(u, want) {
			t.Errorf("missing %s in:\n%s", want, u)
		}
	}
}

// A fake launchctl records its calls, so this runs on any Unix.
func TestInstallLaunchd(t *testing.T) {
	home, bin := t.TempDir(), t.TempDir()
	calls := filepath.Join(bin, "calls")
	fake := "#!/bin/sh\necho \"$1\" >> '" + calls + "'\n[ \"$1\" != print ] || [ -e '" + bin + "/loaded' ]\n"
	if err := os.WriteFile(filepath.Join(bin, "launchctl"), []byte(fake), 0o755); err != nil {
		t.Fatal(err)
	}
	path := bin + ":/bin:/usr/bin:/a & b"
	t.Setenv("PATH", path)
	t.Setenv("LANG", "en_US.UTF-8")
	root := `/Users/a/<my> & "own" $x %h`
	install := func(want string) string {
		t.Helper()
		os.Remove(calls)
		note, err := installLaunchd("/opt/my apps/lookout", root, home, "http://127.0.0.1:4322", 4321)
		if err != nil {
			t.Fatal(err)
		}
		got, _ := os.ReadFile(calls)
		if string(got) != want {
			t.Errorf("launchctl calls = %q, want %q", got, want)
		}
		return note
	}

	install("print\nenable\nbootstrap\n")
	b, err := os.ReadFile(filepath.Join(home, "Library/LaunchAgents/lookout.term.plist"))
	if err != nil {
		t.Fatal(err)
	}
	var p struct {
		Args []string `xml:"dict>array>string"`
		Env  []string `xml:"dict>dict>string"`
	}
	if err := xml.Unmarshal(b, &p); err != nil {
		t.Fatal(err)
	}
	if want := []string{"/opt/my apps/lookout", "-root", root, "-termd", "http://127.0.0.1:4322", "-port", "4321", "term"}; !slices.Equal(p.Args, want) {
		t.Errorf("args = %q, want %q", p.Args, want)
	}
	if !slices.Contains(p.Env, path) || !slices.Contains(p.Env, "en_US.UTF-8") {
		t.Errorf("env = %q, want PATH and LANG", p.Env)
	}

	// A loaded agent may hold running tabs: update the file, never reload it.
	if err := os.WriteFile(filepath.Join(bin, "loaded"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if note := install("print\n"); !strings.Contains(note, "launchctl bootout") {
		t.Errorf("note does not say how to restart: %s", note)
	}
}
