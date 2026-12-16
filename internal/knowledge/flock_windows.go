//go:build windows

package knowledge

import (
	"os"

	"golang.org/x/sys/windows"
)

func lockFile(fh *os.File) error {
	return windows.LockFileEx(windows.Handle(fh.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK, 0, 1, 0, new(windows.Overlapped))
}
