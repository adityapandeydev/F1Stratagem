// Package calendar keeps the official calendar: every circuit, and every season's race
// weekends as first planned, with the races cancelled or added since.
//
// Nobody marks a cancellation by hand. A weekend counts as cancelled once its data will
// never come: it has no results and a later race of its season has them, or it was dropped
// from the official schedule and its date has passed, or 30 days have passed since its
// date. Until then the count stays as planned ("Round 5 of 24").
package calendar

import (
	"fmt"
	"time"
)

const (
	Run       = "run"
	Upcoming  = "upcoming"
	Cancelled = "cancelled"
)

// lateDays: a weekend without results this long after its date was cancelled.
const lateDays = 30

// row is what the status rule needs of a weekend.
type row struct {
	Round      *int
	RaceDate   time.Time
	OnSchedule bool
}

func (r row) key(season int) string {
	if r.Round == nil {
		return ""
	}
	return fmt.Sprintf("%d-%02d", season, *r.Round)
}

// statuses gives each weekend of a season its status. results: the event keys with a
// published race classification; sealed: event keys held back (they ran; their results are
// not served, and they never count as cancelled); today: the UTC date.
func statuses(season int, rows []row, results map[string]bool, sealed func(string) bool, today time.Time) []string {
	out := make([]string, len(rows))
	ran := func(r row) bool {
		k := r.key(season)
		return k != "" && (results[k] || (sealed(k) && r.RaceDate.Before(today)))
	}
	for i, r := range rows {
		if ran(r) {
			out[i] = Run
			continue
		}
		if r.Round != nil && sealed(r.key(season)) {
			out[i] = Upcoming
			continue
		}
		later := false
		for _, o := range rows {
			if o.RaceDate.After(r.RaceDate) && o.Round != nil && results[o.key(season)] {
				later = true
				break
			}
		}
		dropped := !r.OnSchedule && r.RaceDate.Before(today)
		late := today.Sub(r.RaceDate) > lateDays*24*time.Hour
		if later || dropped || late {
			out[i] = Cancelled
		} else {
			out[i] = Upcoming
		}
	}
	return out
}
