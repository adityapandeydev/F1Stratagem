// Package sealed lists the events held back for a pre-registered test: the API never
// serves them and never starts a job that would download or read them.
package sealed

import (
	"slices"
	"strings"
)

// Events are the sealed event keys (season-round).
var Events = []string{"2026-21", "2026-22", "2026-23"}

// Is reports whether an event key is sealed.
func Is(eventKey string) bool { return slices.Contains(Events, eventKey) }

// Season reports whether a season (e.g. "2026") has a sealed event.
func Season(season string) bool {
	return slices.ContainsFunc(Events, func(e string) bool { return strings.HasPrefix(e, season+"-") })
}
