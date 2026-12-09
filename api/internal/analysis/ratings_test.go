package analysis

import (
	"math"
	"testing"
)

func f(v float64) *float64 { return &v }

// Overrides: none leaves the computed rating; a category recomputes the race rating with the weights; an overall
// override sets it and rates a driver who did not finish.
func TestApplyOverrides(t *testing.T) {
	w := map[string]float64{"qualifying": 0.5, "result": 0.5}
	base := func(rated bool) (*drive, map[string]RatingCategory) {
		x := &drive{RatingRaceDriver: RatingRaceDriver{Rated: rated, Overall: f(8.0)}}
		if !rated {
			x.Overall = nil
		}
		return x, map[string]RatingCategory{"qualifying": {Key: "qualifying", Score: f(80), Basis: "measured"}, "result": {Key: "result", Score: f(80), Basis: "measured"}}
	}
	x, c := base(true)
	applyOverrides(x, c, w)
	if *x.Overall != 8.0 || len(x.Categories) != 2 {
		t.Fatalf("no override: %v %d", *x.Overall, len(x.Categories))
	}
	x, c = base(true)
	x.overrides = []RatingOverride{{Category: "result", Score: 100, Note: "n"}}
	applyOverrides(x, c, w)
	if math.Abs(*x.Overall-9.0) > 1e-12 || x.Categories[1].Basis != reviewedBasis {
		t.Fatalf("category override: %v %+v", *x.Overall, x.Categories[1])
	}
	x, c = base(false)
	x.overrides = []RatingOverride{{Category: "overall", Score: 3.5}}
	applyOverrides(x, c, w)
	if !x.Rated || *x.Overall != 3.5 {
		t.Fatalf("DNF rated by the owner: %v %v", x.Rated, x.Overall)
	}
	// a category override alone does not rate a driver who did not finish
	x, c = base(false)
	x.overrides = []RatingOverride{{Category: "result", Score: 10}}
	applyOverrides(x, c, w)
	if x.Rated || x.Overall != nil {
		t.Fatal("a category override must not rate a DNF")
	}
}

func TestRatedAheadTieOrder(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	cats := func(m map[string]float64) func(string) *float64 {
		return func(c string) *float64 {
			if v, ok := m[c]; ok {
				return &v
			}
			return nil
		}
	}
	// Dutch GP 2026: Russell 8.9 (racecraft 89) and Leclerc 8.9 (racecraft 91) - Leclerc ahead on racecraft
	rus, lec := cats(map[string]float64{"racecraft": 89, "race_pace": 85}), cats(map[string]float64{"racecraft": 91, "race_pace": 82})
	if !ratedAhead(f(8.86), f(8.94), 1, lec, rus, "leclerc", "russell") || ratedAhead(f(8.94), f(8.86), 1, rus, lec, "russell", "leclerc") {
		t.Fatal("same shown rating: higher racecraft first")
	}
	// consistency comes first: the steadier driver is ahead even with less racecraft
	steady, sharp := cats(map[string]float64{"consistency": 100, "racecraft": 89}), cats(map[string]float64{"consistency": 95, "racecraft": 91})
	if !ratedAhead(f(8.7), f(8.7), 1, steady, sharp, "russell", "leclerc") {
		t.Fatal("same shown rating: higher consistency first")
	}
	// a different shown rating decides before any category
	if !ratedAhead(f(9.05), f(8.94), 1, rus, lec, "a", "b") {
		t.Fatal("higher shown rating first")
	}
	// equal racecraft: race pace decides; a category not rated ranks last; not rated overall goes last
	a, b := cats(map[string]float64{"racecraft": 90, "race_pace": 80}), cats(map[string]float64{"racecraft": 90})
	if !ratedAhead(f(8.5), f(8.5), 1, a, b, "z", "a") || !ratedAhead(f(1), nil, 1, b, a, "z", "a") {
		t.Fatal("tie order")
	}
	// all equal: driver id
	if !ratedAhead(nil, nil, 1, b, b, "a", "b") {
		t.Fatal("id last")
	}
}
