//go:build unix

package term

import (
	"strings"
	"testing"
	"time"
)

// Footers captured from Claude Code 2.1.357 and Antigravity CLI 1.6.2 on 2026-12-23.
var shots = []struct{ name, want, text string }{
	{"claude trust", stateTrust, `
 Trust this folder?
 /tmp/live/claude
 Files here can run code without asking. Learn more
 ❯ No, exit
   Yes, I trust this folder
 enter to confirm · esc to cancel`},
	{"claude approval", stateApproval, `
 Bash command
 touch approval-test.txt
 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and always allow access to /tmp/live/claude from this project
   3. Yes, and switch to auto mode · auto mode handles these prompts for you
   4. No
 tab to amend · ctrl+x r to report unwanted prompt · esc to cancel`},
	{"claude question", stateQuestion, `
  Ask · Drink
  Tea or coffee?
  ❯ 1. Tea
       Tea
    2. Coffee
       Coffee
    3. Type something else
  ↑/↓ to navigate · enter to select · esc to cancel`},
	{"claude working", stateWorking, `
✢ Actioning… (1s · thinking)
────────────────
❯
────────────────
  ⏸ manual mode on · esc to interrupt`},
	{"claude idle", stateIdle, `
────────────────
❯ Try "edit <filepath> to…"
────────────────
  ⏸ manual mode on · ? for shortcuts · ← for agents`},
	{"claude typing", "", `
────────────────
❯ Use your shell tool
────────────────
  ⏸ manual mode on`},
	{"agy trust", stateTrust, `
Do you trust the contents of this project?
Antigravity CLI requires permission to read, edit, and execute files here.
> Yes, I trust this folder
  No, exit
  ↑/↓ Navigate · enter Confirm
                                   accept-edits · Orchestrator (Neon)`},
	{"agy approval", stateApproval, `
Requesting permission for:
   touch approval-test.txt
Run this command?
> 1. Yes, run command
  2. Yes, and always allow in this conversation for commands that start with 'touch'
  4. No, cancel
  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command
esc to cancel         accept-edits · Orchestrator · Gemini Neon · high · ⚑ 1 needs you`},
	{"agy file access", stateApproval, `
Read: /tmp/app/.git/info/exclude
Allow access to this file?
> 1. Yes, allow access
  2. No, deny access
  ↑/↓ Navigate
esc to cancel                    Orchestrator · Gemini 4 Neon · high`},
	{"agy question", stateQuestion, `
Question 1/1: Tea or coffee?
> 1. Tea
  2. Coffee
  3. Write-in...
  ↑/↓ Navigate · enter Select · esc Skip
esc to cancel         accept-edits · Orchestrator · Gemini Neon · high · ⚑ 1 needs you`},
	{"agy working", stateWorking, `
> Now use your question tool to ask me: Tea or coffee?
⣽ Running command...
────────────────
>
────────────────
esc to cancel                    accept-edits · Orchestrator · Gemini Neon · high`},
	{"agy idle", stateIdle, `
────────────────
> Accept-edits mode: file edits auto-approved (shift+tab to cycle)
────────────────
? for shortcuts                  accept-edits · Orchestrator · Gemini Neon · high`},
	{"shell", "", "dev% echo 'esc to cancel'\nesc to cancel\ndev% ls\na b c\ndev% pwd\n/tmp\ndev%"},
	{"empty", "", ""},
}

func TestClassify(t *testing.T) {
	for _, s := range shots {
		if got := classify(s.text); got != s.want {
			t.Errorf("%s: got %q, want %q", s.name, got, s.want)
		}
	}
}

// Every split point must give the same screen, including inside escapes and multi-byte characters.
func TestScreenSplitWrites(t *testing.T) {
	in := "\x1b[>1u\x1b[2J\x1b[1;1H❯ 1. Yes\x1b[4;1H\x1b[<u\x1b[31mtab to amend · esc\x1b[0m \x1b[?2026l└ end"
	whole := newScreen(40, 6)
	whole.write([]byte(in))
	want := whole.vt.String()
	if lines := strings.Split(want, "\n"); !strings.HasPrefix(lines[0], "❯ 1. Yes") || !strings.HasPrefix(lines[3], "tab to amend · esc └ end") {
		t.Fatalf("screen = %q", want)
	}
	for i := range in {
		for _, cut := range []int{i, i + 1} {
			s := newScreen(40, 6)
			s.write([]byte(in[:cut]))
			s.write([]byte(in[cut:]))
			if got := s.vt.String(); got != want {
				t.Fatalf("split at %d: %q", cut, got)
			}
		}
	}
}

func TestHugeTabCountDoesNotHang(t *testing.T) {
	done := make(chan struct{})
	go func() {
		s := newScreen(20, 4)
		for _, d := range []string{"\x1b[999999999999999999I", "\x1b[9999999999", "99999999Z", "ok"} {
			s.write([]byte(d))
		}
		if !strings.HasPrefix(s.vt.String(), "ok") {
			t.Errorf("screen = %q", s.vt.String())
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("hung")
	}
}

func show(s *screen, text string) {
	s.write([]byte("\x1b[2J\x1b[H" + strings.ReplaceAll(text, "\n", "\r\n")))
}

func TestSampleNeedsTwoAndSurvivesRedraws(t *testing.T) {
	s := newScreen(120, 30)
	show(s, shots[1].text)
	if _, ok := s.sample(); ok {
		t.Fatal("one sample was enough")
	}
	show(s, "half-drawn")
	if _, ok := s.sample(); ok {
		t.Fatal("a half-drawn frame changed the state")
	}
	show(s, shots[1].text)
	if got, ok := s.sample(); !ok || got != stateApproval {
		t.Fatalf("got %q %v", got, ok)
	}
	show(s, "dev% ") // the agent quit to its shell
	for i := 1; i < missLimit; i++ {
		if _, ok := s.sample(); ok {
			t.Fatalf("state dropped after %d misses", i)
		}
	}
	if got, ok := s.sample(); !ok || got != "" {
		t.Fatalf("got %q %v, want the state dropped", got, ok)
	}
}

func TestEmulatorCrashOnlyStopsDetection(t *testing.T) {
	tb := newTab(tabInfo{ID: "a"})
	tb.screen = newScreen(10, 5)
	tb.setState(stateWorking)
	tb.mu.Lock()
	tb.onScreen(func(*screen) { panic("boom") })
	tb.mu.Unlock()
	if tb.screen != nil || tb.info.State != "" {
		t.Fatalf("screen=%v state=%q", tb.screen, tb.info.State)
	}
	tb.emit([]byte("still alive"))
	if string(tb.ring) != "still alive" {
		t.Fatalf("ring = %q", tb.ring)
	}
}

func FuzzScreen(f *testing.F) {
	for _, s := range shots {
		f.Add([]byte(s.text))
	}
	f.Add([]byte("\x1b[>1u\x1b[1;1H\x1b[5;3r\x1b[9S\x1b[99L\x1b[2P\x1b[I\x1b]0;x\a\x1b(0q"))
	f.Fuzz(func(_ *testing.T, d []byte) {
		tb := newTab(tabInfo{})
		tb.screen = newScreen(20, 6)
		tb.emit(d)
		tb.emit(d)
	})
}
