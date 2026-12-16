package main

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// P is one project folder under the root.
type P struct {
	Name      string   `json:"name"`
	Desc      string   `json:"desc"`
	Stack     []string `json:"stack"`
	Mtime     int64    `json:"mtime"` // ms
	Git       bool     `json:"git"`
	Branch    string   `json:"branch"`
	Last      string   `json:"last"`
	LastDate  string   `json:"lastDate"`
	Commits   []string `json:"commits"`
	Dirty     int      `json:"dirty"`
	Ahead     string   `json:"ahead"`
	Remote    string   `json:"remote"`
	Shortcuts int      `json:"shortcuts"`
	Bucket    string   `json:"bucket"`
	Look      *Look    `json:"look"` // nil without .lookout/
}

var ORDER = []string{"Active", "Recent", "Dormant", "Archive"}

const day = 86400000

var pruneDirs = map[string]bool{"node_modules": true, ".git": true, "build": true, ".gradle": true, ".venv": true}

func sh(dir string, name string, args ...string) string {
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func lastMtime(dir string) int64 {
	var max int64
	filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if p != dir && pruneDirs[d.Name()] {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		if info, err := d.Info(); err == nil {
			if t := info.ModTime().UnixMilli(); t > max {
				max = t
			}
		}
		return nil
	})
	return max
}

var paraSplit = regexp.MustCompile(`\n\s*\n`)
var spaces = regexp.MustCompile(`\s+`)

func describe(dir string) string {
	for _, f := range []string{"README.md", "readme.md", "README", "CLAUDE.md"} {
		b, err := os.ReadFile(filepath.Join(dir, f))
		if err != nil {
			continue
		}
		for _, s := range paraSplit.Split(string(b), -1) {
			s = strings.TrimSpace(s)
			if s == "" || strings.HasPrefix(s, "#") || strings.HasPrefix(s, "<") || strings.HasPrefix(s, "![") || strings.HasPrefix(s, "```") || strings.HasPrefix(s, "[!") {
				continue
			}
			return clip(s, 240)
		}
	}
	var pkg struct{ Description string }
	if b, err := os.ReadFile(filepath.Join(dir, "package.json")); err == nil && json.Unmarshal(b, &pkg) == nil {
		return pkg.Description
	}
	return ""
}

func stack(dir string) []string {
	has := func(f string) bool { _, err := os.Stat(filepath.Join(dir, f)); return err == nil }
	s := []string{}
	if has("package.json") {
		if has("bun.lock") || has("bun.lockb") {
			s = append(s, "bun")
		} else {
			s = append(s, "node")
		}
	}
	if has("go.mod") {
		s = append(s, "go")
	}
	if has("build.gradle.kts") || has("build.gradle") || has("app/build.gradle.kts") {
		s = append(s, "android")
	}
	if has("pyproject.toml") || has("requirements.txt") {
		s = append(s, "python")
	}
	if m, _ := filepath.Glob(filepath.Join(dir, "wrangler.*")); len(m) > 0 {
		s = append(s, "cloudflare")
	}
	if has("firebase.json") {
		s = append(s, "firebase")
	}
	if has("Cargo.toml") {
		s = append(s, "rust")
	}
	if has("CMakeLists.txt") {
		s = append(s, "c++")
	}
	if has("index.html") && len(s) == 0 {
		s = append(s, "static")
	}
	return s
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

func dateMs(d string) int64 {
	t, err := time.Parse("2006-01-02", d)
	if err != nil {
		return 0
	}
	return t.UnixMilli()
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

// scanProject scans one project folder.
func scanProject(dir, name string, now time.Time) P {
	_, err := os.Stat(filepath.Join(dir, ".git"))
	git := err == nil
	g := func(a ...string) string {
		if !git {
			return ""
		}
		return sh(dir, "git", a...)
	}
	mtime := lastMtime(dir)
	lastDate := g("log", "-1", "--format=%cs")
	newest := max(mtime, dateMs(lastDate))
	age := float64(now.UnixMilli()-newest) / day
	bucket := "Archive"
	switch {
	case !git && age > 180:
	case age <= 7:
		bucket = "Active"
	case age <= 30:
		bucket = "Recent"
	case age <= 365:
		bucket = "Dormant"
	}
	ahead := g("rev-list", "--count", "@{u}..HEAD")
	if ahead == "" && g("remote") != "" {
		ahead = "?"
	}
	shortcuts := 0
	for _, l := range lines(g("grep", "-c", "-E", "shortcut:|TODO|FIXME")) {
		n, _ := strconv.Atoi(l[strings.LastIndex(l, ":")+1:])
		shortcuts += n
	}
	dirty := 0
	if git {
		dirty = len(gitChangedFiles(dir))
	}
	return P{
		Name: name, Desc: describe(dir), Stack: stack(dir), Mtime: mtime, Git: git, Bucket: bucket,
		Branch: g("branch", "--show-current"), Last: g("log", "-1", "--format=%s"), LastDate: lastDate,
		Commits: lines(g("log", "-5", "--format=%cs  %s")), Dirty: dirty,
		Ahead:     ahead,
		Remote:    cleanRemote(g("remote", "get-url", "origin")),
		Shortcuts: shortcuts,
		Look:      openLookout(dir).Read(now),
	}
}

// scanRoot lists and sorts project folders under root.
func scanRoot(root string, now time.Time) (projects []P, loose []string) {
	entries, _ := os.ReadDir(root)
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		dir := filepath.Join(root, name)
		if st, err := os.Stat(dir); err != nil || !st.IsDir() {
			loose = append(loose, name)
			continue
		}
		projects = append(projects, scanProject(dir, name, now))
	}
	sortProjects(projects)
	return projects, loose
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

func gitBriefSummary(dir string) string {
	if _, err := os.Stat(filepath.Join(dir, ".git")); err != nil {
		return ""
	}
	branch := sh(dir, "git", "branch", "--show-current")
	if branch == "" {
		branch = "detached"
	}
	var meta []string
	if dirty := len(gitChangedFiles(dir)); dirty > 0 {
		meta = append(meta, fmt.Sprintf("%d uncommitted", dirty))
	}
	if ahead := sh(dir, "git", "rev-list", "--count", "@{u}..HEAD"); ahead != "" && ahead != "0" {
		meta = append(meta, ahead+" unpushed")
	}
	state := "clean"
	if len(meta) > 0 {
		state = strings.Join(meta, ", ")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "## Git\nbranch: %s (%s)\n", branch, state)
	for _, c := range lines(sh(dir, "git", "log", "-5", "--format=%cs  %s")) {
		b.WriteString("- " + c + "\n")
	}
	return b.String()
}

func bucketIdx(b string) int { return bucketOf(ORDER, b) }

func sortProjects(ps []P) {
	newest := func(p P) int64 { return max(p.Mtime, dateMs(p.LastDate)) }
	sort.SliceStable(ps, func(i, j int) bool {
		if a, b := bucketIdx(ps[i].Bucket), bucketIdx(ps[j].Bucket); a != b {
			return a < b
		}
		return newest(ps[i]) > newest(ps[j])
	})
}
