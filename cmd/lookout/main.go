// Command lookout shows every project folder under a root directory, with git state
// and live activity of coding agents (Claude Code, Antigravity CLI) read from their logs.
package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/cli"
	"github.com/rahulsushilsharma/lookout/internal/live"
	"github.com/rahulsushilsharma/lookout/internal/project"
	"github.com/rahulsushilsharma/lookout/internal/server"
	"github.com/rahulsushilsharma/lookout/internal/ui"
)

func defaultRoot() string {
	if r := os.Getenv("LOOKOUT_ROOT"); r != "" {
		return r
	}
	return os.Getenv("DASH_ROOT")
}

func main() {
	root := flag.String("root", defaultRoot(), "folder whose subfolders are projects (default: $LOOKOUT_ROOT, else current dir)")
	port := flag.Int("port", 4321, "port for serve (always binds 127.0.0.1)")
	out := flag.String("out", ".", "folder that status writes STATUS.md and index.html into")
	var agySQL bool
	live.RegisterAgySQLFlag(&agySQL)
	termd := flag.String("termd", "http://127.0.0.1:4322", "termd URL for optional terminal tabs")
	flag.Usage = func() {
		fmt.Fprintln(os.Stderr, "usage: lookout [flags] [serve|status]\n\n  serve   live dashboard on http://127.0.0.1:PORT (default)\n  status  write STATUS.md and a static index.html\n  init [project]           create .lookout/ (never overwrites)\n  brief [project] [--full] print the project brief (~2k tokens)\n  task add \"<title>\" [@owner] [#label] | start <id> [@owner] | done <id>\n  hook start|stop          for Claude Code hooks; silent without .lookout/\n\nflags:")
		flag.PrintDefaults()
	}
	flag.Parse()
	var trustedRoot string
	if *root != "" {
		if tr, err := filepath.Abs(*root); err == nil {
			trustedRoot = tr
		}
	} else {
		*root = "."
	}
	abs, err := filepath.Abs(*root)
	if err != nil {
		log.Fatal(err)
	}
	home, _ := os.UserHomeDir()

	switch flag.Arg(0) {
	case "", "serve":
		log.Fatal(server.Serve(abs, home, *port, *termd, agySQL))
	case "status":
		now := time.Now()
		ps, loose := project.ScanRoot(abs, now)
		must(os.WriteFile(filepath.Join(*out, "STATUS.md"), []byte(ui.RenderMarkdown(ps, loose, now)), 0o600))
		must(os.WriteFile(filepath.Join(*out, "index.html"), []byte(ui.RenderHTML(abs, ps, loose, now, ui.PageOptions{})), 0o600))
		fmt.Printf("%d projects -> %s\n", len(ps), filepath.Join(*out, "index.html"))
	case "init", "brief", "task", "hook":
		cwd, _ := os.Getwd()
		env := cli.Env{
			Root:        abs,
			TrustedRoot: trustedRoot,
			Cwd:         cwd,
			User:        os.Getenv("USER"),
			Agent:       os.Getenv("LOOKOUT_AGENT"),
			Now:         time.Now,
			In:          os.Stdin,
			Out:         os.Stdout,
		}
		if err := cli.Run(env, flag.Arg(0), flag.Args()[1:]); err != nil {
			fmt.Fprintln(os.Stderr, "lookout:", err)
			os.Exit(1)
		}
	default:
		flag.Usage()
		os.Exit(2)
	}
}

func must(err error) {
	if err != nil {
		log.Fatal(err)
	}
}
