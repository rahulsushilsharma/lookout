package repo

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

var pruneDirs = map[string]bool{
	"node_modules": true,
	".git":         true,
	"build":        true,
	".gradle":      true,
	".venv":        true,
}

var (
	paraSplit = regexp.MustCompile(`\n\s*\n`)
	spaces    = regexp.MustCompile(`\s+`)
)

func clip(s string, n int) string {
	s = strings.TrimSpace(spaces.ReplaceAllString(s, " "))
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// LastMtime returns the newest regular-file modification time (in ms) under dir,
// skipping common dependency and build directories.
func LastMtime(dir string) int64 {
	var max int64
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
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

// Describe extracts a short project description from README/CLAUDE.md or package.json.
func Describe(dir string) string {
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

// DetectStack infers language/tooling tags from marker files in dir.
func DetectStack(dir string) []string {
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

// Symbol patterns per extension: top-level declarations only, matched line by line.
var symRe = map[string]*regexp.Regexp{}

func init() {
	js := regexp.MustCompile(`^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?\s+(\w+)|class\s+(\w+)|const\s+(\w+)\s*=)`)
	jvm := regexp.MustCompile(`^(?:(?:public|private|internal|data|sealed|abstract|open|enum|final|static)\s+)*(?:fun|class|object|interface)\s+(\w+)`)
	for ext, re := range map[string]*regexp.Regexp{
		".go": regexp.MustCompile(`^(?:func (?:\([^)]*\)\s*)?(\w+)|type (\w+))`),
		".js": js, ".mjs": js, ".ts": js, ".tsx": js, ".jsx": js,
		".py": regexp.MustCompile(`^(?:async\s+)?(?:def|class)\s+(\w+)`),
		".kt": jvm, ".java": jvm,
		".rs": regexp.MustCompile(`^(?:pub(?:\([^)]*\))?\s+)?(?:fn|struct|enum|trait)\s+(\w+)`),
	} {
		symRe[ext] = re
	}
}

const (
	mapMaxFiles = 40 // code files listed with symbols
	mapMaxSyms  = 8  // symbols per file
)

// StructureMap describes a project from its files, never stored: stack, top-level dirs,
// entry points and main symbols per code file. Git-tracked files when it is a repo.
func StructureMap(dir string) string {
	files := TrackedFiles(dir)
	if len(files) == 0 {
		_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
			if err != nil || len(files) > 5000 {
				return filepath.SkipDir
			}
			if d.IsDir() && (pruneDirs[d.Name()] || (p != dir && strings.HasPrefix(d.Name(), "."))) {
				return filepath.SkipDir
			}
			if !d.IsDir() {
				rel, _ := filepath.Rel(dir, p)
				files = append(files, filepath.ToSlash(rel))
			}
			return nil
		})
	}
	if len(files) == 0 {
		return ""
	}
	dirs := map[string]int{}
	var code []string
	for _, f := range files {
		if i := strings.IndexByte(f, '/'); i > 0 && f[0] != '.' {
			dirs[f[:i]]++
		}
		ext := filepath.Ext(f)
		if symRe[ext] != nil && !isTest(f) && !strings.HasPrefix(f, ".") {
			code = append(code, f)
		}
	}
	var b strings.Builder
	b.WriteString("## Structure\n")
	if s := DetectStack(dir); len(s) > 0 {
		b.WriteString("stack: ")
		b.WriteString(strings.Join(s, ", "))
		b.WriteString("\n")
	}
	fmt.Fprintf(&b, "files: %d, %d code\n", len(files), len(code))
	if len(dirs) > 0 {
		names := make([]string, 0, len(dirs))
		for d := range dirs {
			names = append(names, d)
		}
		sort.Strings(names)
		parts := make([]string, len(names))
		for i, d := range names {
			parts[i] = fmt.Sprintf("%s/ (%d)", d, dirs[d])
		}
		b.WriteString("dirs: ")
		b.WriteString(strings.Join(parts, ", "))
		b.WriteString("\n")
	}
	// entry points first, then shallow files, so a cut drops deep files
	sort.SliceStable(code, func(i, j int) bool {
		ei, ej := isEntry(code[i]), isEntry(code[j])
		if ei != ej {
			return ei
		}
		return strings.Count(code[i], "/") < strings.Count(code[j], "/")
	})
	for i, f := range code {
		if i == mapMaxFiles {
			fmt.Fprintf(&b, "(+%d more code files)\n", len(code)-i)
			break
		}
		mark := ""
		if isEntry(f) {
			mark = " (entry)"
		}
		syms := symbols(filepath.Join(dir, f), symRe[filepath.Ext(f)])
		if len(syms) == 0 {
			fmt.Fprintf(&b, "- %s%s\n", f, mark)
		} else {
			fmt.Fprintf(&b, "- %s%s: %s\n", f, mark, strings.Join(syms, ", "))
		}
	}
	return b.String()
}

func isTest(f string) bool {
	base := filepath.Base(f)
	return strings.Contains(base, "_test.") || strings.Contains(base, ".test.") || strings.Contains(base, ".spec.") || strings.HasPrefix(base, "test_")
}

func isEntry(f string) bool {
	name := strings.TrimSuffix(filepath.Base(f), filepath.Ext(f))
	return name == "main" || name == "index" || name == "app" || name == "App" || name == "server" || name == "MainActivity"
}

func symbols(path string, re *regexp.Regexp) []string {
	fh, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer fh.Close()
	var out []string
	sc := bufio.NewScanner(fh)
	sc.Buffer(make([]byte, 64*1024), 1024*1024) // minified files have long lines
	for sc.Scan() && len(out) < mapMaxSyms {
		m := re.FindStringSubmatch(sc.Text())
		for _, g := range m[min(1, len(m)):] {
			if g != "" {
				out = append(out, g)
				break
			}
		}
	}
	return out
}
