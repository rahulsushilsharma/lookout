package main

import (
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

func sh(dir string, name string, args ...string) string {
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

var ghPrefix = regexp.MustCompile(`^.*github\.com[:/]`)

func cleanRemote(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if strings.Contains(raw, "://") {
		if u, err := url.Parse(raw); err == nil {
			u.User = nil
			raw = u.String()
		}
	} else if at := strings.IndexByte(raw, '@'); at >= 0 && strings.IndexByte(raw[at+1:], ':') >= 0 {
		if userColon := strings.IndexByte(raw[:at], ':'); userColon >= 0 {
			raw = raw[:userColon] + raw[at:]
		}
	}
	return strings.TrimSuffix(ghPrefix.ReplaceAllString(raw, ""), ".git")
}

// gitChangedFiles returns paths from `git status --porcelain`.
// Calls exec.Command directly because sh() trims leading spaces, corrupting column 1 (e.g. " M file").
func gitChangedFiles(dir string) []string {
	cmd := exec.Command("git", "status", "--porcelain")
	cmd.Dir = dir
	out, err := cmd.Output()
	if err != nil {
		return nil
	}
	raw := strings.TrimRight(string(out), "\r\n")
	if raw == "" {
		return nil
	}
	var files []string
	for _, line := range strings.Split(raw, "\n") {
		if len(line) < 4 {
			continue
		}
		f := strings.TrimSpace(line[3:])
		if _, after, ok := strings.Cut(f, " -> "); ok {
			f = after
		}
		f = strings.Trim(f, `"`)
		if f != "" {
			files = append(files, f)
		}
	}
	return files
}

func gitTrackedFiles(dir string) []string {
	return lines(sh(dir, "git", "ls-files", "--cached", "--others", "--exclude-standard"))
}

type gitState struct {
	IsRepo      bool
	Branch      string
	LastDate    string
	LastSubject string
	Commits     []string
	Changed     []string
	Ahead       string
	Remote      string
	Shortcuts   int
}

// inspectGit gathers git metadata for dir. When includeExtras is false, it skips remote
// URL scrubbing and git grep so brief generation stays fast.
func inspectGit(dir string, includeExtras bool) gitState {
	if _, err := os.Stat(filepath.Join(dir, ".git")); err != nil {
		return gitState{}
	}
	gs := gitState{
		IsRepo:  true,
		Branch:  sh(dir, "git", "branch", "--show-current"),
		Changed: gitChangedFiles(dir),
		Ahead:   sh(dir, "git", "rev-list", "--count", "@{u}..HEAD"),
	}
	for _, l := range lines(sh(dir, "git", "log", "-5", "--format=%cs%x09%s")) {
		date, subj, _ := strings.Cut(l, "\t")
		gs.Commits = append(gs.Commits, date+"  "+subj)
		if gs.LastDate == "" {
			gs.LastDate = date
			gs.LastSubject = subj
		}
	}
	if includeExtras {
		gs.Remote = cleanRemote(sh(dir, "git", "remote", "get-url", "origin"))
		if gs.Ahead == "" && (gs.Remote != "" || sh(dir, "git", "remote") != "") {
			gs.Ahead = "?"
		}
		for _, l := range lines(sh(dir, "git", "grep", "-c", "-E", "shortcut:|TODO|FIXME")) {
			n, _ := strconv.Atoi(l[strings.LastIndex(l, ":")+1:])
			gs.Shortcuts += n
		}
	}
	return gs
}

func gitBriefSummary(dir string) string {
	gs := inspectGit(dir, false)
	if !gs.IsRepo {
		return ""
	}
	branch := gs.Branch
	if branch == "" {
		branch = "detached"
	}
	var meta []string
	if dirty := len(gs.Changed); dirty > 0 {
		meta = append(meta, fmt.Sprintf("%d uncommitted", dirty))
	}
	if gs.Ahead != "" && gs.Ahead != "0" && gs.Ahead != "?" {
		meta = append(meta, gs.Ahead+" unpushed")
	}
	state := "clean"
	if len(meta) > 0 {
		state = strings.Join(meta, ", ")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "## Git\nbranch: %s (%s)\n", branch, state)
	for _, c := range gs.Commits {
		b.WriteString("- " + c + "\n")
	}
	return b.String()
}
