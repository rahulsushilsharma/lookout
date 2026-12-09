//go:build unix

package main

import (
	"os"
	"syscall"
)

func lockFile(fh *os.File) error {
	return syscall.Flock(int(fh.Fd()), syscall.LOCK_EX)
}
