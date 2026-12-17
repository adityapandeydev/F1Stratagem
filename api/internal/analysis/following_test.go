package analysis

import "testing"

func TestFollowFigure(t *testing.T) {
	// three races: 0.2 % a lap over 100 laps, 0.4 % over 100, 0.3 % over 50 laps: 0.3 % in all, the range around it
	races := []followSum{{laps: 100, sum: 20, s: 18}, {laps: 100, sum: 40, s: 36}, {laps: 50, sum: 15, s: 13.5}, {laps: 0}}
	f := followFigure(races, 3, 40, "few")
	if f.Pct == nil || f.Races != 3 || f.Laps != 250 {
		t.Fatalf("%+v", f)
	}
	if got := *f.Pct; got < 0.299 || got > 0.301 {
		t.Fatalf("pct %v", got)
	}
	if *f.Lo > *f.Pct || *f.Hi < *f.Pct || *f.Lo < 0.2 || *f.Hi > 0.4 {
		t.Fatalf("range %v %v", *f.Lo, *f.Hi)
	}
	// the same data give the same range
	g := followFigure(races, 3, 40, "few")
	if *g.Lo != *f.Lo || *g.Hi != *f.Hi {
		t.Fatal("range not repeatable")
	}
	// too few races: no figure, the reason
	h := followFigure(races[:2], 3, 40, "few")
	if h.Pct != nil || h.Reason != "few" {
		t.Fatalf("%+v", h)
	}
}
