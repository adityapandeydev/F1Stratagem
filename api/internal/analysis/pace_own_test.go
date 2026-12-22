package analysis

import (
	"math"
	"testing"
)

func TestAgainstOwn(t *testing.T) {
	v := func(x float64) *float64 { return &x }
	row := func(team string, counted bool, gap *float64) PaceRow {
		return PaceRow{Team: TeamRef{ID: team}, Counted: counted, GapPct: gap}
	}
	got := againstOwn([]PaceRow{
		row("a", true, v(0.2)), row("a", true, v(0.6)), row("a", false, v(5)), row("a", true, nil), row("b", false, v(1)),
	})
	want := []*float64{v(-0.2), v(0.2), v(4.6), nil, nil}
	for i, w := range want {
		if g := got[i].OwnPct; (g == nil) != (w == nil) || g != nil && math.Abs(*g-*w) > 1e-9 {
			t.Errorf("row %d: got %v, want %v", i, g, w)
		}
	}
	if got[0].OwnS != nil {
		t.Error("no gap in seconds, no difference in seconds")
	}
}
