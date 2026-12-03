//go:build windows

package runner

import (
	"os"
	"os/exec"
	"strconv"
)

func prepare(*exec.Cmd) {}

// killTree stops the process and every process it started (a command's own child
// processes must not keep writing after a cancel).
func killTree(p *os.Process) error {
	if exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(p.Pid)).Run() == nil {
		return nil
	}
	return p.Kill()
}
