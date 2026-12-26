// Package sealed names the rounds nobody may read yet: the API never serves them and never starts a job that would download or read
// them. The list is the project's only one, f1data's sealed-rounds.json.
package sealed

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/aditya/f1stratagem/api/internal/config"
)

const list = "packages/f1data/src/f1data/config/sealed-rounds.json"

var rounds = sync.OnceValues(func() ([]string, error) {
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
})

// Use puts a list of its own in the place of the project's, for tests; before anything asks.
func Use(events ...string) { rounds = func() ([]string, error) { return events, nil } }

// Load reads the list; the programs call it as they start, so that none runs without it.
func Load() error {
	_, err := rounds()
	return err
}

// Events are the sealed event keys (season-round).
func Events() []string {
	r, err := rounds()
	if err != nil {
		panic(err)
	}
	return r
}

// Is reports whether an event key is sealed.
func Is(eventKey string) bool { return slices.Contains(Events(), eventKey) }

// Season reports whether a season (e.g. "2026") has a sealed event.
func Season(season string) bool {
	return slices.ContainsFunc(Events(), func(e string) bool { return strings.HasPrefix(e, season+"-") })
}
