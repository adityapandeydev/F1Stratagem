package analysis

import (
	"testing"

	"github.com/aditya/f1stratagem/api/internal/history"
)

func TestSeasonFastest(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	car := func(id, team string, lap, s1, s2, s3, st float64) FastLapDriver {
		return FastLapDriver{Driver: LapDriver{ID: id, Team: TeamRef{ID: team, Name: team}}, Best: &FastLap{TimeS: lap}, S1: f(s1), S2: f(s2), S3: f(s3), ST: f(st)}
	}
	race := func(cars ...FastLapDriver) FastestLapsResponse {
		out := FastestLapsResponse{Event: history.Event{}, Drivers: cars}
		b := &out.Best
		for _, c := range cars {
			b.S1, b.S2, b.S3, b.ST = minp(b.S1, c.S1), minp(b.S2, c.S2), minp(b.S3, c.S3), maxp(b.ST, c.ST)
		}
		return out
	}
	one := fastestRace(race(car("a", "x", 90, 30, 30, 30, 330), car("b", "x", 90.2, 30.1, 30, 30.1, 330), car("c", "y", 90.5, 31, 31, 31, 331)))
	if one.NextDriver.Driver.ID != "b" || one.NextTeam.Driver.ID != "c" || len(one.S2.Drivers) != 2 || one.Trap.Drivers[0].Driver.ID != "c" {
		t.Fatalf("one race %+v", one)
	}
	d := race(car("c", "y", 89, 29, 31, 31, 320), car("a", "x", 90, 30, 30, 30, 330))
	d.Disqualified = &DisqualifiedBest{Driver: d.Drivers[0].Driver}
	two := fastestRace(d)
	if two.Lap.Drivers[0].Driver.ID != "a" || two.Disqualified == nil || two.NextDriver != nil {
		t.Fatalf("a disqualified driver keeps the quickest lap: %+v", two)
	}
	by := tally([]FastestRace{one, two}, map[string]string{"a": "Alpha"}, false)
	if by.Rows[0].Driver.Driver.ID != "a" || by.Rows[0].Lap != 2 || by.Rows[0].Sectors != 5 || by.Rows[0].Name != "Alpha" || by.AllFour != 1 || by.Laps != 2 || by.Sectors != 6 || by.Closest.GapS > .21 {
		t.Fatalf("drivers %+v", by)
	}
	teams := tally([]FastestRace{one, two}, nil, true)
	if len(teams.Rows) != 2 || teams.Rows[0].S2 != 2 || teams.Rows[0].Driver != nil || teams.Closest.Next.ID != "c" {
		t.Fatalf("teams %+v", teams)
	}
}
