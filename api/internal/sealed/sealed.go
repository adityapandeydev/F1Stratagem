// Package sealed names the rounds nobody may read yet: the API never serves them and never starts a job that would download or read
// them. The list is the project's only one, f1data's sealed-rounds.json. The data folder of a replay opens them one at a time
// (opened-sessions.json): there a round is open once its race is.
package sealed

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/aditya/f1stratagem/api/internal/clock"
	"github.com/aditya/f1stratagem/api/internal/config"
)

const (
	list   = "packages/f1data/src/f1data/config/sealed-rounds.json"
	opened = "opened-sessions.json"
	// the race's place among a weekend's sessions
	raceSlot = "-5"
)

var state struct {
	sync.Mutex
	rounds []string
	events []string
	read   time.Time
}

func load() ([]string, error) {
	root, err := config.RepoRoot()
	if err != nil {
		return nil, err
	}
	body, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(list)))
	if err != nil {
		return nil, fmt.Errorf("the list of sealed rounds: %w", err)
	}
	var f struct {
		Rounds []string `json:"rounds"`
	}
	if err := json.Unmarshal(body, &f); err != nil {
		return nil, fmt.Errorf("%s: %w", list, err)
	}
	if f.Rounds == nil {
		return nil, fmt.Errorf("%s names no rounds", list)
	}
	return f.Rounds, nil
}

// still are the rounds without an opened race in this data folder.
func still(rounds []string, root string) ([]string, error) {
	body, err := os.ReadFile(filepath.Join(root, opened))
	if errors.Is(err, fs.ErrNotExist) {
		return rounds, nil
	}
	if err != nil {
		return nil, err
	}
	var sessions map[string]any
	if err := json.Unmarshal(body, &sessions); err != nil {
		return nil, err
	}
	return slices.DeleteFunc(slices.Clone(rounds), func(r string) bool { _, ok := sessions[r+raceSlot]; return ok }), nil
}

// Load reads the list; the programs call it as they start, so that none runs without it.
func Load() error {
	state.Lock()
	defer state.Unlock()
	return refresh()
}

func refresh() error {
	if state.rounds == nil {
		rounds, err := load()
		if err != nil {
			return err
		}
		state.rounds, state.events = rounds, rounds
	}
	if clock.Replay() && time.Since(state.read) > time.Second {
		// a file being written right now is read again the next time
		if events, err := still(state.rounds, os.Getenv(clock.ReplayRoot)); err == nil {
			state.events = events
		}
		state.read = time.Now()
	}
	return nil
}

// Events are the sealed event keys (season-round).
func Events() []string {
	state.Lock()
	defer state.Unlock()
	if err := refresh(); err != nil {
		panic(err)
	}
	return state.events
}

// Is reports whether an event key is sealed.
func Is(eventKey string) bool { return slices.Contains(Events(), eventKey) }

// Runs reports whether the weekend of an event may be worked on: it is not sealed, or its replay has begun (the folder's own record
// names it before its first session; Events lists it until its race).
func Runs(eventKey string) bool {
	if !Is(eventKey) {
		return true
	}
	if !clock.Replay() {
		return false
	}
	var mark struct {
		Opened []string `json:"opened"`
	}
	body, err := os.ReadFile(filepath.Join(os.Getenv(clock.ReplayRoot), "REHEARSAL.json"))
	return err == nil && json.Unmarshal(body, &mark) == nil && slices.Contains(mark.Opened, eventKey)
}

// Season reports whether a season (e.g. "2026") has a sealed event.
func Season(season string) bool {
	return slices.ContainsFunc(Events(), func(e string) bool { return strings.HasPrefix(e, season+"-") })
}
