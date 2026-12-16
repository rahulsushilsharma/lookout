package repo

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStructureMap(t *testing.T) {
	dir := t.TempDir()
	w := func(p, s string) {
		_ = os.MkdirAll(filepath.Dir(filepath.Join(dir, p)), 0o755)
		_ = os.WriteFile(filepath.Join(dir, p), []byte(s), 0o644)
	}
	w("go.mod", "module x\n")
	w("main.go", "package main\n\nfunc main() {}\n\ntype (s *srv) x\nfunc (s *srv) Run() {}\n")
	w("web/app.ts", "export async function load() {}\nexport class Store {}\nconst x = 1\n")
	w("tool.py", "def run():\n    pass\nclass Job:\n    pass\n")
	w("main_test.go", "func TestX() {}\n")
	w("node_modules/a.js", "function hidden() {}\n")
	m := StructureMap(dir)
	for _, want := range []string{"stack: go", "web/ (1)", "- main.go (entry): main, Run", "- web/app.ts (entry): load, Store, x", "- tool.py: run, Job"} {
		if !strings.Contains(m, want) {
			t.Errorf("missing %q in:\n%s", want, m)
		}
	}
	if strings.Contains(m, "main_test") || strings.Contains(m, "hidden") {
		t.Errorf("tests or node_modules listed:\n%s", m)
	}
}
