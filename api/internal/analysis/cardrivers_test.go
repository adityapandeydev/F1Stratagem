package analysis

import (
	"math"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/history"
)

func TestCarAndDrivers(t *testing.T) {
	row := func(id string, pct float64, counted bool) PaceSeasonEventRow {
		s := pct * .8
		return PaceSeasonEventRow{PaceRow: PaceRow{Team: TeamRef{ID: id, Name: id}, Counted: counted, GapPct: &pct, GapS: &s}}
	}
	at := func(key string, rows ...PaceSeasonEventRow) PaceSeasonEvent {
		return PaceSeasonEvent{Event: history.Event{EventKey: key}, Rows: rows}
	}
	team := []PaceSeasonEvent{at("1", row("a", 0, true), row("b", 1, true), row("c", 2, true)), at("2", row("a", .2, true), row("b", 3, true), row("c", 2.4, true))}
	car := []PaceSeasonEvent{at("1", row("a", .4, true), row("b", .9, true)), at("2", row("a", .4, true), row("c", 9, false))}
	got := map[string]CarAndDrivers{}
	for _, r := range carAndDrivers(team, car, false) {
		got[r.Team.ID] = r
	}
	near := func(p *float64, want float64) bool { return p != nil && math.Abs(*p-want) < 1e-9 }
	if a := got["a"]; a.Shared != 2 || !near(a.CarPct, .4) || !near(a.CarS, .32) || *a.Gained != 0 {
		t.Errorf("a: %+v", a)
	}
	// b's car was measured at the first weekend only: its drivers' part there (0.1) is taken off its mean over both
	if b := got["b"]; b.Races != 2 || b.Shared != 1 || !near(b.CarPct, 1.9) {
		t.Errorf("b: %+v", b)
	}
	if c := got["c"]; c.CarPct != nil || c.Gained != nil {
		t.Errorf("c has no counted car figure: %+v", c)
	}
}
