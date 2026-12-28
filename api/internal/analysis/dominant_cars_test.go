package analysis

import (
	"math"
	"testing"
)

func TestReignsAndPlaces(t *testing.T) {
	a, b := TeamRef{ID: "a"}, TeamRef{ID: "b"}
	seasons := []DominantSeason{{Season: 1950, Car: a, Lead: DominantLead{X: 1}, Middle: DominantLead{X: 3}}, {Season: 1951, Car: a, Lead: DominantLead{X: 2}, Middle: DominantLead{X: 2}},
		{Season: 1953, Car: a, Lead: DominantLead{X: .5}, Middle: DominantLead{X: 1}}, {Season: 1954, Car: b, Lead: DominantLead{X: 3}, Middle: DominantLead{X: 4}}}
	placeSeasons(seasons)
	for i, want := range [][2]int{{3, 2}, {2, 3}, {4, 4}, {1, 1}} {
		if seasons[i].Place != want[0] || seasons[i].MiddlePlace != want[1] {
			t.Errorf("%d: places %d and %d, want %v", seasons[i].Season, seasons[i].Place, seasons[i].MiddlePlace, want)
		}
	}
	r := reigns(seasons)
	if len(r) != 3 || r[0].To != 1951 || r[1].From != 1953 || r[2].Car.ID != "b" {
		t.Errorf("a missing season ends a run: %+v", r)
	}
}

func TestWeekends(t *testing.T) {
	v := func(x ...float64) []*float64 {
		out := make([]*float64, len(x))
		for i := range x {
			if !math.IsNaN(x[i]) {
				out[i] = &x[i]
			}
		}
		return out
	}
	no := math.NaN()
	a, b, c := TeamRef{ID: "a"}, TeamRef{ID: "b"}, TeamRef{ID: "c"}
	races := make([]DominantRace, 4)
	for i, n := range []string{"one", "two", "three", "four"} {
		races[i].Name, races[i].Event = n, n
	}
	cars := []DominantTrace{{Team: a, Behind: v(0, 0, no, 1.5), Line: v(0, 0, 0, 0)}, {Team: b, Behind: v(.5, 2, no, 0), Line: v(3, 2, 1, .5)}, {Team: c, Behind: v(1, 3, no, 2), Line: v(no, no, 2, 2)},
		{Team: TeamRef{ID: "d"}, Behind: v(no, no, no, no), Line: v(12, 9, 8, 7)}}
	f := weekends(a, races, cars)
	if f.Best != 2 || f.Measured != 3 {
		t.Errorf("best at %d of %d", f.Best, f.Measured)
	}
	if f.Alone == nil || f.Alone.Name != "two" || f.Alone.X != 2 {
		t.Errorf("alone: %+v", f.Alone)
	}
	if f.Beaten == nil || f.Beaten.Name != "four" || f.Beaten.By.ID != "b" || f.Beaten.X != 1.5 {
		t.Errorf("beaten: %+v", f.Beaten)
	}
	if f.Climb == nil || f.Climb.Team.ID != "b" || f.Climb.X != 2.5 || f.Climb.Jump != 2 || f.Climb.JumpAt != "three" || cars[2].Gain != nil {
		t.Errorf("climb: %+v", f.Climb)
	}
	if races[2].Best != nil || races[0].Best.ID != "a" || *races[0].Clear != .5 {
		t.Errorf("races: %+v", races)
	}
}
