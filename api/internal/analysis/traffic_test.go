package analysis

import "testing"

func TestPlaceConsistency(t *testing.T) {
	sd := func(v float64) *float64 { return &v }
	drivers := []SeasonTraffic{
		{ConsistencyAllowedS: sd(0.40), ConsistencyRaces: 24},
		{ConsistencyAllowedS: sd(0.20), ConsistencyRaces: 11}, // the lowest, but in too few races
		{ConsistencyAllowedS: sd(0.35), ConsistencyRaces: 12},
		{ConsistencyRaces: 0},
	}
	placeConsistency(drivers, 12)
	for i, want := range []int{2, 0, 1, 0} {
		got := 0
		if p := drivers[i].ConsistencyPlace; p != nil {
			got = *p
		}
		if got != want {
			t.Errorf("driver %d: place %d, want %d", i, got, want)
		}
	}
}
