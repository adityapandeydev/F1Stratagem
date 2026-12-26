// Package clock is the time the site works at: now, except in a replay of a past weekend, which stands still at the time of its
// clock file until the file names a later one, or runs on from there like any clock.
package clock

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// ReplayRoot is the environment variable naming the data folder of a replay (config sets the rest of a replay from it).
const ReplayRoot = "REPLAY_ROOT"

// Layout is how a replay's clock is written, also as an argument of the commands that work at it.
const Layout = "2006-01-02T15:04Z"

// File is the replay's clock file; empty outside a replay.
func File() string {
	root := os.Getenv(ReplayRoot)
	if root == "" {
		return ""
	}
	return filepath.Join(root, "clock.txt")
}

// running holds, beside the clock file, the time the clock was set going at and the real time that was; no file: it stands still.
func running() string { return filepath.Join(os.Getenv(ReplayRoot), "clock-running.txt") }

// Running reports whether the replay's clock runs.
func Running() bool {
	_, err := os.Stat(running())
	return Replay() && err == nil
}

// changing lets one change of the clock end before the next begins: a skip and the running clock's own notes come from two sides.
var changing sync.Mutex

// Run sets the clock going from where it stands, second for second.
func Run() error {
	changing.Lock()
	defer changing.Unlock()
	at, err := Read()
	if err != nil || Running() {
		return err
	}
	return os.WriteFile(running(), []byte(at.Format(time.RFC3339Nano)+" "+time.Now().UTC().Format(time.RFC3339Nano)+"\n"), 0o644)
}

// Stop lets the clock stand still where it is.
func Stop() error {
	changing.Lock()
	defer changing.Unlock()
	if !Running() {
		return nil
	}
	if err := mark(); err != nil {
		return err
	}
	return os.Remove(running())
}

// Mark writes a running clock's time into the clock file, which other programs read, to the minute.
func Mark() error {
	changing.Lock()
	defer changing.Unlock()
	return mark()
}

func mark() error {
	if !Running() {
		return nil
	}
	at, err := Read()
	if err != nil {
		return err
	}
	return write(at)
}

func write(at time.Time) error {
	return os.WriteFile(File(), []byte(at.UTC().Truncate(time.Minute).Format(Layout)+"\n"), 0o644)
}

// Replay reports whether this is a replay.
func Replay() bool { return File() != "" }

var last struct {
	sync.Mutex
	read time.Time
	at   time.Time
	file string
	// the clock runs
	moving bool
}

// Read is the replay's time: of its clock file, or where the running clock is.
func Read() (time.Time, error) {
	if body, err := os.ReadFile(running()); err == nil {
		from, since, _ := strings.Cut(strings.TrimSpace(string(body)), " ")
		at, err := time.Parse(time.RFC3339Nano, from)
		if err != nil {
			return at, err
		}
		began, err := time.Parse(time.RFC3339Nano, since)
		return at.Add(time.Since(began)), err
	}
	body, err := os.ReadFile(File())
	if err != nil {
		return time.Time{}, fmt.Errorf("the replay has no clock: %w", err)
	}
	return time.Parse(Layout, strings.TrimSpace(string(body)))
}

// Set moves the replay's clock, only ever forward; it stands still there.
func Set(to time.Time) error {
	changing.Lock()
	defer changing.Unlock()
	if !Replay() {
		return fmt.Errorf("only a replay has a clock to set (%s)", ReplayRoot)
	}
	to = to.UTC().Truncate(time.Minute)
	if at, err := Read(); err == nil && to.Before(at.Truncate(time.Minute)) {
		return fmt.Errorf("the clock stands at %s and only goes forward", at.Format(Layout))
	}
	if err := write(to); err != nil {
		return err
	}
	if Running() {
		return os.Remove(running())
	}
	return nil
}

// Now is the current time (UTC); in a replay its clock's, a clock that stands still looked up again every half second.
func Now() time.Time {
	file := File()
	if file == "" {
		return time.Now().UTC()
	}
	last.Lock()
	defer last.Unlock()
	if last.file != file || last.moving || time.Since(last.read) > 500*time.Millisecond {
		last.moving = Running()
		if at, err := Read(); err == nil {
			last.at, last.file = at, file
		}
		last.read = time.Now()
	}
	return last.at
}
