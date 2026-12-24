// Command lookout shows every project folder under a root directory, with git state
// and live activity of coding agents (Claude Code, Antigravity CLI) read from their logs.
package main

import (
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/rahulsushilsharma/lookout/internal/cli"
	"github.com/rahulsushilsharma/lookout/internal/live"
	"github.com/rahulsushilsharma/lookout/internal/project"
	"github.com/rahulsushilsharma/lookout/internal/server"
	"github.com/rahulsushilsharma/lookout/internal/term"
	"github.com/rahulsushilsharma/lookout/internal/ui"
)

func defaultRoot() string {
	if r := os.Getenv("LOOKOUT_ROOT"); r != "" {
		return r
	}
	return os.Getenv("DASH_ROOT")
}

func run(args []string, in io.Reader, out, errOut io.Writer) int {
	fs := flag.NewFlagSet("lookout", flag.ContinueOnError)
	fs.SetOutput(errOut)
	root := fs.String("root", defaultRoot(), "folder whose subfolders are projects (default: $LOOKOUT_ROOT, else current dir)")
	port := fs.Int("port", 4321, "port for serve (always binds 127.0.0.1)")
	outDir := fs.String("out", ".", "folder that status writes STATUS.md into")
	var agySQL bool
	live.RegisterAgySQLFlag(fs, &agySQL)
	termd := fs.String("termd", "http://127.0.0.1:4322", "URL of the optional terminal service (lookout term listens here)")
	fs.Usage = func() {
		fmt.Fprintln(errOut, "usage: lookout [flags] [serve|status]\n\n  serve   live dashboard on http://127.0.0.1:PORT (default)\n  status  write STATUS.md\n  term [install]           keep terminal tabs alive for the dashboard; install = start at login (systemd)\n  init [project]           create .lookout/ (never overwrites)\n  brief [project] [--full] print the project brief (~2k tokens)\n  task add \"<title>\" [@owner] [#label] | start <id> [@owner] | done <id>\n  hook start|stop          for Claude Code hooks; silent without .lookout/\n\nflags:")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return 2
	}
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
		fmt.Fprintln(errOut, "lookout:", err)
		return 1
	}
	home, _ := os.UserHomeDir()

	switch fs.Arg(0) {
	case "", "serve":
		if err := server.Serve(abs, home, *port, *termd, agySQL); err != nil {
			fmt.Fprintln(errOut, "lookout:", err)
			return 1
		}
		return 0
	case "term":
		var err error
		switch {
		case fs.NArg() == 1:
			err = term.Serve(abs, home, *termd, *port)
		case fs.NArg() == 2 && fs.Arg(1) == "install":
			if err = term.Install(abs, home, *termd, *port); err == nil {
				fmt.Fprintln(out, "lookout term installed as the user service termd; it starts at login.\nIf termd was already running, it keeps the old version until: systemctl --user restart termd (this stops the agents in its tabs)")
			}
		default:
			fs.Usage()
			return 2
		}
		if err != nil {
			fmt.Fprintln(errOut, "lookout:", err)
			return 1
		}
		return 0
	case "status":
		now := time.Now()
		ps, loose := project.ScanRoot(abs, now)
		if err := os.WriteFile(filepath.Join(*outDir, "STATUS.md"), []byte(ui.RenderMarkdown(ps, loose, now)), 0o600); err != nil {
			fmt.Fprintln(errOut, "lookout:", err)
			return 1
		}
		fmt.Fprintf(out, "%d projects -> %s\n", len(ps), filepath.Join(*outDir, "STATUS.md"))
		return 0
	case "init", "brief", "task", "hook":
		cwd, _ := os.Getwd()
		env := cli.Env{
			Root:        abs,
			TrustedRoot: trustedRoot,
			Cwd:         cwd,
			User:        os.Getenv("USER"),
			Agent:       os.Getenv("LOOKOUT_AGENT"),
			Now:         time.Now,
			In:          in,
			Out:         out,
		}
		if err := cli.Run(env, fs.Arg(0), fs.Args()[1:]); err != nil {
			fmt.Fprintln(errOut, "lookout:", err)
			return 1
		}
		return 0
	default:
		fs.Usage()
		return 2
	}
}

func main() {
	log.SetFlags(log.LstdFlags)
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}
