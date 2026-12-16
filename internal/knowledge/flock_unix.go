//go:build unix

package knowledge

import (
	"os"
	"syscall"
)

func lockFile(fh *os.File) error {
	return syscall.Flock(int(fh.Fd()), syscall.LOCK_EX)
}
