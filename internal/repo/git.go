package repo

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

func lines(s string) []string {
	out := []string{}
	for _, l := range strings.Split(s, "\n") {
		if l != "" {
			out = append(out, l)
		}
	}
	return out
}

var ghPrefix = regexp.MustCompile(`^.*github\.com[:/]`)

// CleanRemote strips credentials from a git remote URL and shortens GitHub URLs to owner/repo.
func CleanRemote(raw string) string {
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

// CommonDir returns the .git folder that all branches and worktrees of the repo at dir share, or ""
// when dir is not the top of a repo. It reads git's pointer files itself: the dashboard asks often.
func CommonDir(dir string) string {
	git := filepath.Join(dir, ".git")
	st, err := os.Stat(git)
	if err != nil {
		return ""
	}
	if !st.IsDir() { // worktree or submodule: a file that says "gitdir: <path>"
		b, err := os.ReadFile(git)
		target, ok := strings.CutPrefix(strings.TrimSpace(string(b)), "gitdir: ")
		if err != nil || !ok {
			return ""
		}
		git = resolveFrom(dir, target)
	}
	if b, err := os.ReadFile(filepath.Join(git, "commondir")); err == nil { // only worktrees have it
		git = resolveFrom(git, strings.TrimSpace(string(b)))
	}
	if _, err := os.Stat(filepath.Join(git, "HEAD")); err != nil {
		return "" // broken pointer or an empty .git: not a repo
	}
	return git
}

func resolveFrom(base, p string) string {
	if filepath.IsAbs(p) {
		return filepath.Clean(p)
	}
	return filepath.Join(base, p)
}

// ChangedFiles returns paths from `git status --porcelain`.
// Calls exec.Command directly because sh() trims leading spaces, corrupting column 1 (e.g. " M file").
func ChangedFiles(dir string) []string {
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

// TrackedFiles returns git-tracked and non-ignored untracked file paths in dir.
func TrackedFiles(dir string) []string {
	return lines(sh(dir, "git", "ls-files", "--cached", "--others", "--exclude-standard"))
}

// GitState holds git repository metadata for a project folder.
type GitState struct {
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

// InspectGit gathers git metadata for dir. When includeExtras is false, it skips remote
// URL scrubbing and git grep so brief generation stays fast.
func InspectGit(dir string, includeExtras bool) GitState {
	if _, err := os.Stat(filepath.Join(dir, ".git")); err != nil {
		return GitState{}
	}
	gs := GitState{
		IsRepo:  true,
		Branch:  sh(dir, "git", "branch", "--show-current"),
		Changed: ChangedFiles(dir),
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
		gs.Remote = CleanRemote(sh(dir, "git", "remote", "get-url", "origin"))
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

// BriefSummary formats the markdown git summary section for a project brief.
func BriefSummary(dir string) string {
	gs := InspectGit(dir, false)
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
		b.WriteString("- ")
		b.WriteString(c)
		b.WriteString("\n")
	}
	return b.String()
}
