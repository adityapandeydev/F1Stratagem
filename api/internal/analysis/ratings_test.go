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
