//go:build unix

package term

import (
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/hinshun/vt10x"
)

// What an agent's screen says it is doing. Only this word leaves the process, never screen text: it can hold secrets.
const (
	stateApproval = "approval" // asks to run or edit something
	stateQuestion = "question" // asks the user to pick an answer
	stateTrust    = "trust"    // asks whether to trust the folder
	stateWorking  = "working"
	stateIdle     = "idle"
)

const missLimit = 10 // samples without a match before a known state is dropped

// screen renders a tab's output so the agent's footer can be read. The tab's mu guards it.
type screen struct {
	vt     vt10x.Terminal
	carry  []byte // an escape sequence or rune split across reads
	dirty  bool
	cur    string // what the last rendered screen says
	last   string // the previous sample that matched
	misses int
}

func newScreen(cols, rows int) *screen {
	return &screen{vt: vt10x.New(vt10x.WithSize(cols, rows))}
}

var (
	// Sequences vt10x gets wrong: it takes the keyboard-mode ones agents send (CSI > 1 u) for "restore cursor",
	// and loops n times on CSI n I and CSI n Z, so a huge n would hang the whole service.
	badForVT10x = regexp.MustCompile(`\x1b\[(?:[<>=?][^\x1b@-~]*u|[^\x1b@-~]*[IZ])`)
	splitEscape = regexp.MustCompile(`\x1b(\[[^\x1b@-~]{0,256})?$`) // vt10x gives up on longer ones too
)

func (s *screen) write(d []byte) {
	d = append(s.carry, d...)
	cut := len(d)
	if loc := splitEscape.FindIndex(d); loc != nil {
		cut = loc[0]
	} else {
		for n := 1; n < utf8.UTFMax && n <= len(d); n++ {
			if tail := d[len(d)-n:]; utf8.RuneStart(tail[0]) {
				if !utf8.FullRune(tail) {
					cut = len(d) - n
				}
				break
			}
		}
	}
	s.carry = append([]byte(nil), d[cut:]...)
	_, _ = s.vt.Write(badForVT10x.ReplaceAll(d[:cut], nil)) // never fails on a byte slice
	s.dirty = true
}

// sample returns the agent's state, or ok=false to keep the last one. A state must show in two samples, because
// half-drawn frames can look like another state; no match keeps the old state for a while for the same reason.
func (s *screen) sample() (state string, ok bool) {
	if s.dirty {
		s.cur, s.dirty = classify(s.vt.String()), false
	}
	if s.cur == "" {
		s.misses++
		if s.misses < missLimit {
			return "", false
		}
		s.last = ""
		return "", true
	}
	s.misses = 0
	if s.cur != s.last {
		s.last = s.cur
		return "", false
	}
	return s.cur, true
}

var (
	menuRow      = regexp.MustCompile(`(?m)^\s*[❯>] (\d\. )?\S`)
	numberedRow  = regexp.MustCompile(`(?m)^\s*[❯>] \d\. \S`)
	yesRow       = regexp.MustCompile(`(?m)^\s*([❯>] )?1\. Yes\b`)
	trustText    = regexp.MustCompile(`(?i)trust (this folder|the contents)`)
	confirmKey   = regexp.MustCompile(`(?i)enter (to )?confirm`)
	selectKey    = regexp.MustCompile(`(?i)enter (to )?select`)
	amendKey     = regexp.MustCompile(`(?i)tab (to )?amend`)
	cancelKey    = regexp.MustCompile(`(?i)esc to cancel`)
	interruptKey = regexp.MustCompile(`(?i)esc to (cancel|interrupt)`)
	idleKey      = regexp.MustCompile(`\? for shortcuts|shift\+tab to cycle`)
)

// classify reads the key hints claude and agy draw at the bottom of the screen; "" means no match.
// Menus come first: approval screens also say "esc to cancel", which otherwise means working.
func classify(text string) string {
	var lines []string
	for _, l := range strings.Split(text, "\n") {
		if l = strings.TrimRight(l, " \r"); l != "" {
			lines = append(lines, l)
		}
	}
	tail := func(n int) string { return strings.Join(lines[max(0, len(lines)-n):], "\n") }
	body, foot := tail(14), tail(3)
	if menuRow.MatchString(body) {
		switch {
		case trustText.MatchString(body) && confirmKey.MatchString(foot):
			return stateTrust
		case selectKey.MatchString(foot):
			return stateQuestion
		case amendKey.MatchString(foot),
			// Approvals without the amend hint: a numbered menu that starts with Yes.
			numberedRow.MatchString(body) && yesRow.MatchString(body) && cancelKey.MatchString(foot):
			return stateApproval
		}
	}
	switch {
	case interruptKey.MatchString(foot):
		return stateWorking
	case idleKey.MatchString(foot):
		return stateIdle
	}
	return ""
}
