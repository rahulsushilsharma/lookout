package main

import (
	"bufio"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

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

// structureMap describes a project from its files, never stored: stack, top-level dirs,
// entry points and main symbols per code file. Git-tracked files when it is a repo.
func structureMap(dir string) string {
	files := lines(sh(dir, "git", "ls-files", "--cached", "--others", "--exclude-standard"))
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
	if s := stack(dir); len(s) > 0 {
		b.WriteString("stack: " + strings.Join(s, ", ") + "\n")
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
		b.WriteString("dirs: " + strings.Join(parts, ", ") + "\n")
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
