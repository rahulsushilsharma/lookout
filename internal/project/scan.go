package project

import (
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/knowledge"
	"github.com/rahulsushilsharma/lookout/internal/repo"
)

// Project is one project folder under the root.
type Project struct {
	Name      string          `json:"name"`
	Desc      string          `json:"desc"`
	Stack     []string        `json:"stack"`
	Mtime     int64           `json:"mtime"` // ms
	Git       bool            `json:"git"`
	Branch    string          `json:"branch"`
	Last      string          `json:"last"`
	LastDate  string          `json:"lastDate"`
	Commits   []string        `json:"commits"`
	Today     int             `json:"today"` // commits since local midnight
	Dirty     int             `json:"dirty"`
	Ahead     string          `json:"ahead"`
	Remote    string          `json:"remote"`
	Shortcuts int             `json:"shortcuts"`
	Bucket    string          `json:"bucket"`
	Look      *knowledge.Look `json:"look"` // nil without .lookout/
}

var Order = []string{"Active", "Recent", "Dormant", "Archive"}

const dayMs = 86400000

func dateMs(d string) int64 {
	t, err := time.Parse("2006-01-02", d)
	if err != nil {
		return 0
	}
	return t.UnixMilli()
}

// ScanProject scans one project folder.
func ScanProject(dir, name string, now time.Time) Project {
	gs := repo.InspectGit(dir, true)
	mtime := repo.LastMtime(dir)
	newest := max(mtime, dateMs(gs.LastDate))
	age := float64(now.UnixMilli()-newest) / dayMs
	bucket := "Archive"
	switch {
	case !gs.IsRepo && age > 180:
	case age <= 7:
		bucket = "Active"
	case age <= 30:
		bucket = "Recent"
	case age <= 365:
		bucket = "Dormant"
	}
	return Project{
		Name: name, Desc: repo.Describe(dir), Stack: repo.DetectStack(dir), Mtime: mtime, Git: gs.IsRepo, Bucket: bucket,
		Branch: gs.Branch, Last: gs.LastSubject, LastDate: gs.LastDate,
		Commits: gs.Commits, Today: gs.Today, Dirty: len(gs.Changed),
		Ahead:     gs.Ahead,
		Remote:    gs.Remote,
		Shortcuts: gs.Shortcuts,
		Look:      knowledge.Open(dir).Read(now),
	}
}

// ScanRoot lists and sorts project folders under root.
func ScanRoot(root string, now time.Time) (projects []Project, loose []string) {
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
		projects = append(projects, ScanProject(dir, name, now))
	}
	sortProjects(projects)
	return projects, loose
}

func bucketIdx(b string) int { return slices.Index(Order, b) }

func sortProjects(ps []Project) {
	newest := func(p Project) int64 { return max(p.Mtime, dateMs(p.LastDate)) }
	sort.SliceStable(ps, func(i, j int) bool {
		if a, b := bucketIdx(ps[i].Bucket), bucketIdx(ps[j].Bucket); a != b {
			return a < b
		}
		return newest(ps[i]) > newest(ps[j])
	})
}
