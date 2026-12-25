//go:build windows

package term

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

var (
	kernel32DLL                   = windows.NewLazySystemDLL("kernel32.dll")
	procCreatePseudoConsole       = kernel32DLL.NewProc("CreatePseudoConsole")
	procUpdateProcThreadAttribute = kernel32DLL.NewProc("UpdateProcThreadAttribute")
)

type ptyProcess struct {
	ioMu     sync.RWMutex
	inWrite  *os.File
	inClosed bool
	outRead  *os.File

	hpcMu sync.Mutex
	hpc   windows.Handle

	procMu   sync.Mutex
	proc     windows.Handle
	job      windows.Handle
	exitCode int
	done     chan struct{}
}

func clampCoord(cols, rows uint16) windows.Coord {
	c := min(max(int(cols), 1), maxCells)
	r := min(max(int(rows), 1), maxCells)
	return windows.Coord{X: int16(c), Y: int16(r)}
}

func startPTY(dir string, info *tabInfo, restore bool, cols, rows uint16) (*ptyProcess, error) {
	if err := procCreatePseudoConsole.Find(); err != nil {
		return nil, errors.New("Windows ConPTY is not available (requires Windows 10 1809 or newer)")
	}

	var inRead, inWrite, outRead, outWrite windows.Handle
	if err := windows.CreatePipe(&inRead, &inWrite, nil, 0); err != nil {
		return nil, fmt.Errorf("create input pipe: %w", err)
	}
	if err := windows.CreatePipe(&outRead, &outWrite, nil, 0); err != nil {
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		return nil, fmt.Errorf("create output pipe: %w", err)
	}

	var hpc windows.Handle
	if err := windows.CreatePseudoConsole(clampCoord(cols, rows), inRead, outWrite, 0, &hpc); err != nil {
		_ = windows.CloseHandle(inRead)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		_ = windows.CloseHandle(outWrite)
		return nil, fmt.Errorf("CreatePseudoConsole: %w", err)
	}
	// Close the console-side pipe ends immediately so outRead sees EOF when ConPTY exits.
	_ = windows.CloseHandle(inRead)
	_ = windows.CloseHandle(outWrite)

	attrList, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		windows.ClosePseudoConsole(hpc)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, fmt.Errorf("NewProcThreadAttributeList: %w", err)
	}
	defer attrList.Delete()

	// Call UpdateProcThreadAttribute directly: passing the HPCON handle value avoids unsafe.Pointer(uintptr(hpc)).
	if r1, _, e1 := procUpdateProcThreadAttribute.Call(
		uintptr(unsafe.Pointer(attrList.List())),
		0,
		windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
		uintptr(hpc),
		unsafe.Sizeof(hpc),
		0,
		0,
	); r1 == 0 {
		windows.ClosePseudoConsole(hpc)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, fmt.Errorf("UpdateProcThreadAttribute: %w", e1)
	}

	shellPath, isPS := windowsShell()
	cmdLine := windowsCommand(shellPath, isPS, info, restore)
	appName16, err := windows.UTF16PtrFromString(shellPath)
	if err != nil {
		windows.ClosePseudoConsole(hpc)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, err
	}
	cmdLine16, err := windows.UTF16FromString(cmdLine)
	if err != nil {
		windows.ClosePseudoConsole(hpc)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, err
	}
	dir16, err := windows.UTF16PtrFromString(dir)
	if err != nil {
		windows.ClosePseudoConsole(hpc)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, err
	}
	envBlock := buildEnvBlock(os.Environ(), "TERM=xterm-256color")

	var si windows.StartupInfoEx
	si.Cb = uint32(unsafe.Sizeof(si))
	// Empty std handles: otherwise the shell inherits ours, and its output goes to term.log instead of the tab.
	si.Flags = windows.STARTF_USESTDHANDLES
	si.ProcThreadAttributeList = attrList.List()

	var pi windows.ProcessInformation
	err = windows.CreateProcess(
		appName16,
		&cmdLine16[0],
		nil,
		nil,
		false,
		windows.EXTENDED_STARTUPINFO_PRESENT|windows.CREATE_UNICODE_ENVIRONMENT|windows.CREATE_SUSPENDED,
		&envBlock[0],
		dir16,
		&si.StartupInfo,
		&pi,
	)
	if err != nil {
		windows.ClosePseudoConsole(hpc)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, fmt.Errorf("CreateProcess: %w", err)
	}

	var job windows.Handle
	if j, jobErr := windows.CreateJobObject(nil, nil); jobErr == nil {
		var lim windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
		lim.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
		if _, setErr := windows.SetInformationJobObject(j, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&lim)), uint32(unsafe.Sizeof(lim))); setErr == nil && windows.AssignProcessToJobObject(j, pi.Process) == nil {
			job = j
		} else {
			_ = windows.CloseHandle(j)
		}
	}

	if _, err := windows.ResumeThread(pi.Thread); err != nil {
		_ = windows.TerminateProcess(pi.Process, 1)
		_ = windows.CloseHandle(pi.Thread)
		_ = windows.CloseHandle(pi.Process)
		if job != 0 {
			_ = windows.CloseHandle(job)
		}
		windows.ClosePseudoConsole(hpc)
		_ = windows.CloseHandle(inWrite)
		_ = windows.CloseHandle(outRead)
		return nil, fmt.Errorf("ResumeThread: %w", err)
	}
	_ = windows.CloseHandle(pi.Thread)

	p := &ptyProcess{
		inWrite:  os.NewFile(uintptr(inWrite), "conpty-in"),
		outRead:  os.NewFile(uintptr(outRead), "conpty-out"),
		hpc:      hpc,
		proc:     pi.Process,
		job:      job,
		exitCode: -1,
		done:     make(chan struct{}),
	}
	go func() {
		_, _ = windows.WaitForSingleObject(p.proc, windows.INFINITE)
		var code uint32
		if windows.GetExitCodeProcess(p.proc, &code) == nil {
			p.exitCode = int(code)
		}
		// ClosePseudoConsole signals EOF on outRead; pump drains outRead concurrently so this cannot block.
		p.closeConsole()
		close(p.done)
	}()
	return p, nil
}

func (p *ptyProcess) closeConsole() {
	p.hpcMu.Lock()
	hpc := p.hpc
	p.hpc = 0
	p.hpcMu.Unlock()
	if hpc != 0 {
		windows.ClosePseudoConsole(hpc)
	}
}

func (p *ptyProcess) Read(b []byte) (int, error) {
	return p.outRead.Read(b)
}

func (p *ptyProcess) Write(b []byte) (int, error) {
	p.ioMu.RLock()
	defer p.ioMu.RUnlock()
	if p.inClosed || p.inWrite == nil {
		return 0, os.ErrClosed
	}
	return p.inWrite.Write(b)
}

func (p *ptyProcess) Resize(cols, rows uint16) error {
	p.hpcMu.Lock()
	defer p.hpcMu.Unlock()
	if p.hpc == 0 {
		return os.ErrClosed
	}
	return windows.ResizePseudoConsole(p.hpc, clampCoord(cols, rows))
}

func (p *ptyProcess) Wait() int {
	<-p.done
	p.ioMu.Lock()
	p.inClosed = true
	in := p.inWrite
	p.inWrite = nil
	p.ioMu.Unlock()
	if in != nil {
		_ = in.Close()
	}
	if p.outRead != nil {
		_ = p.outRead.Close()
	}
	p.procMu.Lock()
	proc, job := p.proc, p.job
	p.proc, p.job = 0, 0
	p.procMu.Unlock()
	if proc != 0 {
		_ = windows.CloseHandle(proc)
	}
	if job != 0 {
		_ = windows.CloseHandle(job)
	}
	return p.exitCode
}

func (p *ptyProcess) Kill() {
	p.procMu.Lock()
	job, proc := p.job, p.proc
	p.procMu.Unlock()
	if job != 0 {
		_ = windows.TerminateJobObject(job, 1)
		return
	}
	if proc != 0 {
		_ = windows.TerminateProcess(proc, 1)
	}
}

func windowsShell() (string, bool) {
	for _, exe := range []string{"pwsh.exe", "powershell.exe"} {
		if p, err := exec.LookPath(exe); err == nil {
			return p, true
		}
	}
	if p := os.Getenv("COMSPEC"); p != "" {
		return p, false
	}
	if p, err := exec.LookPath("cmd.exe"); err == nil {
		return p, false
	}
	return "cmd.exe", false
}

func isSimpleArg(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

func psArg(s string) string {
	if isSimpleArg(s) {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

func cmdArg(s string) string {
	if isSimpleArg(s) {
		return s
	}
	return `"` + strings.NewReplacer(`"`, "", `%`, `%%`).Replace(s) + `"`
}

func windowsCommand(shellPath string, isPS bool, info *tabInfo, restore bool) string {
	hadID := info.AgentID != ""
	if info.Kind == "claude" && info.AgentID == "" {
		info.AgentID = uuid()
	}
	if isPS {
		var script string
		switch info.Kind {
		case "claude":
			id := psArg(info.AgentID)
			if restore && hadID {
				script = "$global:LASTEXITCODE = 0; claude --resume " + id + "; if ($LASTEXITCODE) { claude --session-id " + id + " }"
			} else {
				script = "claude --session-id " + id
			}
		case "agy":
			if restore && info.AgentID != "" {
				script = "agy --conversation " + psArg(info.AgentID)
			} else {
				script = "agy"
			}
		default:
			return windows.ComposeCommandLine([]string{shellPath, "-NoLogo"})
		}
		return windows.ComposeCommandLine([]string{shellPath, "-NoLogo", "-NoExit", "-Command", script})
	}

	var script string
	switch info.Kind {
	case "claude":
		id := cmdArg(info.AgentID)
		if restore && hadID {
			script = "claude --resume " + id + " || claude --session-id " + id
		} else {
			script = "claude --session-id " + id
		}
	case "agy":
		if restore && info.AgentID != "" {
			script = "agy --conversation " + cmdArg(info.AgentID)
		} else {
			script = "agy"
		}
	default:
		return windows.EscapeArg(shellPath)
	}
	return windows.EscapeArg(shellPath) + ` /K "` + script + `"`
}

func envKey(kv string) string {
	if len(kv) > 0 && kv[0] == '=' {
		if eq := strings.IndexByte(kv[1:], '='); eq >= 0 {
			return kv[:eq+1]
		}
		return kv
	}
	if eq := strings.IndexByte(kv, '='); eq >= 0 {
		return kv[:eq]
	}
	return kv
}

func buildEnvBlock(base []string, overrides ...string) []uint16 {
	entries := map[string]string{}
	add := func(kv string) {
		if kv == "" || strings.IndexByte(kv, 0) >= 0 {
			return
		}
		k := envKey(kv)
		if k == "" {
			return
		}
		entries[strings.ToUpper(k)] = kv
	}
	for _, kv := range base {
		add(kv)
	}
	for _, kv := range overrides {
		add(kv)
	}
	keys := make([]string, 0, len(entries))
	for k := range entries {
		keys = append(keys, k)
	}
	slices.Sort(keys)

	var block []uint16
	for _, k := range keys {
		block = append(block, utf16.Encode([]rune(entries[k]))...)
		block = append(block, 0)
	}
	block = append(block, 0)
	if len(block) < 2 {
		return []uint16{0, 0}
	}
	return block
}

// lockState stops a second instance on another port from resuming the same conversations.
func lockState(dir string) (*os.File, error) {
	f, err := os.OpenFile(filepath.Join(dir, "lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := windows.LockFileEx(
		windows.Handle(f.Fd()),
		windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY,
		0, 1, 0, new(windows.Overlapped),
	); err != nil {
		_ = f.Close()
		return nil, fmt.Errorf("another lookout term is using %s", dir)
	}
	return f, nil
}

const (
	winRunKey   = `Software\Microsoft\Windows\CurrentVersion\Run`
	winRunValue = "LookoutTerm"
)

func winRunCommand(exe, root, rawURL string, dashPort int) string {
	return windows.ComposeCommandLine([]string{exe, "-root", root, "-termd", rawURL, "-port", strconv.Itoa(dashPort), "term", "start"})
}

func setRegistryRunValue(name, val string) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, winRunKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	return k.SetStringValue(name, val)
}

func startBackgroundExe(exe, root, stateDir, rawURL string, dashPort int) error {
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		return err
	}
	logFile, err := os.OpenFile(filepath.Join(stateDir, "term.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	defer logFile.Close()

	cmd := exec.Command(exe, "-root", root, "-termd", rawURL, "-port", strconv.Itoa(dashPort), "term")
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CreationFlags: windows.CREATE_NO_WINDOW | windows.CREATE_NEW_PROCESS_GROUP,
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	_ = cmd.Process.Release()
	return nil
}

// StartBackground launches lookout term hidden in the background if it is not already running.
func StartBackground(root, home, rawURL string, dashPort int) error {
	if _, err := listenAddr(rawURL); err != nil {
		return err
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	stateDir := filepath.Join(home, ".local/state/termd")
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		return err
	}
	lock, err := lockState(stateDir)
	if err != nil {
		return err
	}
	_ = lock.Close()
	return startBackgroundExe(exe, root, stateDir, rawURL, dashPort)
}

// Install registers lookout term under HKCU\Software\Microsoft\Windows\CurrentVersion\Run and starts it hidden if not already running.
func Install(root, home, rawURL string, dashPort int) (string, error) {
	if _, err := listenAddr(rawURL); err != nil {
		return "", err
	}
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	return installWindows(exe, root, home, rawURL, dashPort, setRegistryRunValue, startBackgroundExe)
}

func installWindows(
	exe, root, home, rawURL string,
	dashPort int,
	setRun func(name, val string) error,
	startBg func(exe, root, stateDir, rawURL string, dashPort int) error,
) (string, error) {
	stateDir := filepath.Join(home, ".local/state/termd")
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		return "", err
	}
	if err := setRun(winRunValue, winRunCommand(exe, root, rawURL, dashPort)); err != nil {
		return "", fmt.Errorf("register login entry: %w", err)
	}
	lock, err := lockState(stateDir)
	if err != nil {
		return "lookout term login entry updated (HKCU\\" + winRunKey + "\\" + winRunValue + "); a running one keeps the old version until you log in again, or stop it and run:\n  " +
			winRunCommand(exe, root, rawURL, dashPort) + "\nStopping it stops the agents in its tabs.", nil
	}
	_ = lock.Close()
	if err := startBg(exe, root, stateDir, rawURL, dashPort); err != nil {
		return "", err
	}
	return "lookout term installed under HKCU\\" + winRunKey + "\\" + winRunValue + " and started in the background (logs: " + filepath.Join(stateDir, "term.log") + ").", nil
}
