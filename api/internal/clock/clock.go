// Package clock is the time the site works at: now, except in a replay of a past weekend, which stands still at the time of its
// clock file until the file names a later one.
package clock

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/aditya/f1stratagem/api/internal/web"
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

// Replay reports whether this is a replay.
func Replay() bool { return File() != "" }

var last struct {
	sync.Mutex
	read time.Time
	at   time.Time
	file string
}

// Read is the time in the replay's clock file.
func Read() (time.Time, error) {
	body, err := os.ReadFile(File())
	if err != nil {
		return time.Time{}, fmt.Errorf("the replay has no clock: %w", err)
	}
	return time.Parse(Layout, strings.TrimSpace(string(body)))
}

// Set moves the replay's clock, only ever forward.
func Set(to time.Time) error {
	if !Replay() {
		return fmt.Errorf("only a replay has a clock to set (%s)", ReplayRoot)
	}
	to = to.UTC().Truncate(time.Minute)
	if at, err := Read(); err == nil && to.Before(at) {
		return fmt.Errorf("the clock stands at %s and only goes forward", at.Format(Layout))
	}
	return os.WriteFile(File(), []byte(to.Format(Layout)+"\n"), 0o644)
}

// Now is the current time (UTC); in a replay its clock's, looked up again every half second.
func Now() time.Time {
	file := File()
	if file == "" {
		return time.Now().UTC()
	}
	last.Lock()
	defer last.Unlock()
	if last.file != file || time.Since(last.read) > 500*time.Millisecond {
		if at, err := Read(); err == nil {
			last.at, last.file = at, file
		}
		last.read = time.Now()
	}
	return last.at
}

// Routes: the clock of a replay, which its pages follow; outside a replay there is no such route.
func Routes(mux *http.ServeMux) {
	if !Replay() {
		return
	}
	mux.Handle("GET /api/v1/clock", web.NoStore(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		web.JSON(w, http.StatusOK, map[string]time.Time{"now": Now()})
	})))
}
