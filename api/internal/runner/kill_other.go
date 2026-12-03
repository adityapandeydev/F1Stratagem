//go:build !windows

package runner

import (
	"os"
	"os/exec"
	"syscall"
)

// prepare starts the command in its own process group, so it can be stopped whole.
func prepare(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }

// killTree stops the process and every process it started.
func killTree(p *os.Process) error { return syscall.Kill(-p.Pid, syscall.SIGKILL) }
