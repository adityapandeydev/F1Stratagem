package analysis

import (
	"math"
	"testing"
)

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func TestCircuitType(t *testing.T) {
	for want, share := range map[string]map[string]float64{
		"slow": {"slow": 0.53, "medium": 0.05, "fast": 0.02, "straight": 0.40}, // Budapest
		"stop": {"slow": 0.56, "straight": 0.44},                               // Baku: slow corners, long straights
		"flow": {"slow": 0.15, "medium": 0.28, "straight": 0.57},               // Suzuka
		"flat": {"slow": 0.15, "medium": 0.12, "fast": 0.03, "straight": 0.70}, // Monza
	} {
		if got := circuitType(share); got != want {
			t.Errorf("%v: %s, want %s", share, got, want)
		}
	}
}

// Gaps are against the median unit, by kind and over the lap; minus is quicker.
func TestSessionGaps(t *testing.T) {
	g := sessionGaps(map[string]map[string]float64{"a": {"slow": 49, "straight": 50}, "b": {"slow": 50, "straight": 50}, "c": {"slow": 52, "straight": 49}},
		map[string]float64{"a": 99, "b": 100, "c": 101})
	if !near(g["a"].kind["slow"], -2) || !near(g["a"].lap, -1) || !near(g["c"].kind["straight"], -2) || !near(g["b"].lap, 0) {
		t.Fatalf("%+v", g)
	}
}

// A car 1 % better in slow corners than over its lap gains where they fill more of the lap than at the average circuit.
// Its own session there never counts, and fewer than three others give no figure.
func TestFitLeavesTheRaceOut(t *testing.T) {
	car := func(slow, straight float64) map[string]fitGaps {
		return map[string]fitGaps{"x": {kind: map[string]float64{"slow": slow, "straight": straight}, lap: 0}}
	}
	mix := func(slow float64) map[string]float64 { return map[string]float64{"slow": slow, "straight": 1 - slow} }
	ss := []fitSession{{"1", 80, mix(0.7), car(50, 50)}, {"2", 90, mix(0.3), car(-1, 1)}, {"3", 90, mix(0.3), car(-1, 1)}, {"4", 90, mix(0.3), car(-1, 1)}}
	mean := meanShare(ss)
	if !near(mean["slow"], 0.4) {
		t.Fatalf("mean %v", mean)
	}
	// (0.7 - 0.4) * -1 + (0.3 - 0.6) * 1 = -0.6 % of 80 s
	if f := fitAt(ss[0], ss, mean, "x"); f == nil || !near(*f, -0.48) {
		t.Fatalf("fit %v", f)
	}
	if f := fitAt(ss[0], ss[:3], mean, "x"); f != nil {
		t.Fatalf("two other sessions must give no figure, got %v", *f)
	}
	if f := fitAt(ss[0], ss, mean, "y"); f != nil {
		t.Fatalf("an unmeasured car has no figure, got %v", *f)
	}
}

func TestOwnResults(t *testing.T) {
	// every car is half a percent further off at race 2: the field's shift, not theirs
	ev := func(x, all float64) map[string]float64 {
		return map[string]float64{"x": x + all, "a": all, "b": 1 + all, "c": 1 + all, "d": 2 + all}
	}
	// x is 1, 2 and 3 % off with the others steady: -1, 0, +1 against its own average; a race with four cars does not count
	r := ownResults(map[string]map[string]float64{"1": ev(1, 0), "2": ev(2, 0.5), "3": ev(3, 0), "4": {"x": 9, "a": 0, "b": 1, "c": 1}})
	if !near(r["2"]["a"], 0) || !near(r["2"]["d"], 0) {
		t.Fatalf("the field's shift must not count as a car's own: %v", r["2"])
	}
	if !near(r["1"]["x"], -1) || !near(r["2"]["x"], 0) || !near(r["3"]["x"], 1) || r["4"] != nil {
		t.Fatalf("%v", r)
	}
	if r := ownResults(map[string]map[string]float64{"1": ev(0, 0), "2": ev(1, 0)}); len(r["1"]) != 0 {
		t.Fatalf("two races give no average: %v", r)
	}
}

func TestFitVerdict(t *testing.T) {
	mk := func(straight, slow, medium, fast float64) map[string]*FitStrength {
		lap := 0.45*straight + 0.4*slow + 0.15*medium
		f := func(v float64) *FitStrength { return &FitStrength{VsFieldPct: v, OwnPct: v - lap} }
		return map[string]*FitStrength{"straight": f(straight), "slow": f(slow), "medium": f(medium), "fast": f(fast)}
	}
	for _, c := range []struct {
		s    map[string]*FitStrength
		want string
	}{
		{mk(-0.8, -1.7, -2.3, -3.6), "Strong everywhere"},
		{mk(0, -2.4, -3.2, -3), "Wins in the corners, average on the straights"},
		{mk(1.2, -2.4, -3.2, -3), "Wins in the corners, slow on the straights"},
		{mk(-0.6, 0.3, 0.7, 1.7), "Quick on the straights"},
		{mk(-0.6, 0.3, 1.7, 1.7), "Quick on the straights, loses in the corners"},
		{mk(-0.2, 0.3, -0.1, 2.4), "Average, weak in fast corners"},
		{mk(0.5, 0, 0.3, -0.8), "Even: no clear strength or weakness"},
		{mk(0.4, 1.4, 3, 2.4), "Loses most in medium corners"},
		{mk(2.7, 1.7, 2.2, 4.9), "Slow on the straights"},
		{mk(1.5, 3.1, 5.1, 3.7), "Loses in every corner"},
		{mk(0.4, -0.8, 0.9, 0), "Strong in slow corners, weak in medium corners"},
		{mk(-0.1, -0.8, -0.4, 0), "Strong in slow corners, average elsewhere"},
		{mk(0, -0.4, -0.45, 0), "Even: no clear strength or weakness"},
	} {
		if got := fitVerdict(c.s); got != c.want {
			t.Errorf("%s, want %s", got, c.want)
		}
	}
	if got := fitVerdict(map[string]*FitStrength{"straight": nil}); got != "Too few sessions" {
		t.Error(got)
	}
}
