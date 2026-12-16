package project

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/knowledge"
)

// Payload is the JSON/boot snapshot of all projects and loose files under root.
type Payload struct {
	Root      string    `json:"root"`
	Projects  []Project `json:"projects"`
	Loose     []string  `json:"loose"`
	ScannedAt int64     `json:"scannedAt"`
}

// Workspace manages the root-scoped project catalog and safe project resolution.
type Workspace struct {
	root string
	now  func() time.Time

	mu       sync.Mutex
	projects []Project
	loose    []string
}

func NewWorkspace(root string, now func() time.Time) *Workspace {
	if now == nil {
		now = time.Now
	}
	return &Workspace{root: root, now: now}
}

func (w *Workspace) projectDir(name string) (string, error) {
	if name == "" || strings.HasPrefix(name, ".") || filepath.Base(name) != name || strings.ContainsAny(name, `/\`) {
		return "", fmt.Errorf("invalid project name %q", name)
	}
	dir := filepath.Join(w.root, name)
	st, err := os.Stat(dir)
	if err != nil || !st.IsDir() {
		return "", fmt.Errorf("project %q not found", name)
	}
	resolvedRoot, err := filepath.EvalSymlinks(w.root)
	if err != nil {
		return "", err
	}
	resolvedDir, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return "", err
	}
	if !strings.HasPrefix(resolvedDir, resolvedRoot+string(filepath.Separator)) {
		return "", fmt.Errorf("invalid project path %q", name)
	}
	return resolvedDir, nil
}

// Open validates name against the workspace root and returns its knowledge Store.
func (w *Workspace) Open(name string) (knowledge.Store, error) {
	dir, err := w.projectDir(name)
	if err != nil {
		return knowledge.Store{}, err
	}
	return knowledge.Open(dir), nil
}

func (w *Workspace) snapshotLocked() Payload {
	ps := make([]Project, len(w.projects))
	copy(ps, w.projects)
	loose := make([]string, len(w.loose))
	copy(loose, w.loose)
	return Payload{
		Root:      w.root,
		Projects:  ps,
		Loose:     loose,
		ScannedAt: w.now().UnixMilli(),
	}
}

// Snapshot returns a copy of the current project catalog for JSON/HTML rendering.
func (w *Workspace) Snapshot() Payload {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.snapshotLocked()
}

// Rescan scans the workspace root and returns the updated snapshot.
func (w *Workspace) Rescan() Payload {
	ps, loose := ScanRoot(w.root, w.now())
	w.mu.Lock()
	defer w.mu.Unlock()
	w.projects, w.loose = ps, loose
	return w.snapshotLocked()
}

// Refresh rescans only the named projects (skipping invalid or escaped paths).
func (w *Workspace) Refresh(names []string) (Payload, bool) {
	if len(names) == 0 {
		return Payload{}, false
	}
	now := w.now()
	fresh := map[string]Project{}
	for _, n := range names {
		dir, err := w.projectDir(n)
		if err != nil {
			continue
		}
		fresh[n] = ScanProject(dir, n, now)
	}
	if len(fresh) == 0 {
		return Payload{}, false
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	for i, p := range w.projects {
		if f, ok := fresh[p.Name]; ok {
			w.projects[i] = f
			delete(fresh, p.Name)
		}
	}
	for _, f := range fresh {
		w.projects = append(w.projects, f)
	}
	sortProjects(w.projects)
	return w.snapshotLocked(), true
}

// RefreshProject rescans one project and returns its updated Project alongside the full snapshot.
func (w *Workspace) RefreshProject(name string) (Project, Payload) {
	payload, ok := w.Refresh([]string{name})
	if !ok {
		payload = w.Snapshot()
	}
	for _, p := range payload.Projects {
		if p.Name == name {
			return p, payload
		}
	}
	return Project{}, payload
}
