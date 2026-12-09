package analysis

import (
	"math"
	"testing"
)

func TestSeatPaceSeasonMedianAndError(t *testing.T) {
	pts := []pacePoint{{round: 1, gap: 0.4}, {round: 2, gap: 0.1}, {round: 3, gap: 0.3}, {round: 4, gap: 0.2}}
	v, se, n, ok := seatPace(pts, nil)
	if !ok || n != 4 || math.Abs(v-0.25) > 1e-12 {
		t.Fatalf("median %v n %d ok %v", v, n, ok)
	}
	// SD of 0.1..0.4 (sample) = 0.1291; se = 1.2533 * sd / 2
	if math.Abs(se-1.2533*0.12909944/2) > 1e-6 {
		t.Fatalf("se %v", se)
	}
	if _, _, n, ok := seatPace(pts[:2], nil); ok || n != 2 {
		t.Fatalf("two sessions must not make a season figure")
	}
	r := 3
	if v, se, n, ok := seatPace(pts, &r); !ok || v != 0.3 || se != 0 || n != 1 {
		t.Fatalf("one race %v %v %d %v", v, se, n, ok)
	}
	r = 9
	if _, _, _, ok := seatPace(pts, &r); ok {
		t.Fatalf("a race the driver missed has no figure")
	}
}

func TestRankAmong(t *testing.T) {
	grid := []float64{0, 0.2, 0.5, 0.5, 1}
	cases := map[float64]int{-0.1: 1, 0: 1, 0.1: 2, 0.5: 3, 0.6: 5, 2: 6}
	for v, want := range cases {
		if got := rankAmong(grid, v); got != want {
			t.Errorf("rank of %v = %d, want %d", v, got, want)
		}
	}
}

func TestStateSDWidensWeakChainsOnly(t *testing.T) {
	if stateSD(0.2, false) != 0.2 {
		t.Error("a strong chain keeps its SD")
	}
	if math.Abs(stateSD(0.3, false)-0.36) > 1e-12 {
		t.Error("a weak chain widens 1.2x")
	}
	if stateSD(0.3, true) != 0.3 {
		t.Error("teammates are compared directly, never widened")
	}
}

func TestMedianLeavesInputAlone(t *testing.T) {
	v := []float64{3, 1, 2}
	if median(v) != 2 || v[0] != 3 {
		t.Fatal("median must not sort its input")
	}
	if !math.IsNaN(median(nil)) {
		t.Fatal("median of nothing is NaN")
	}
}

func TestCarRacesTakeTheDriversOut(t *testing.T) {
	f := &fullFit{skill: map[string]map[dseason]fullParam{"race": {
		{"a", 2026}: {idx: 0, mean: -0.2, sd: 0.1}, {"b", 2026}: {idx: 1, mean: 0.1, sd: 0.1}, {"x", 2026}: {idx: 2, mean: -0.5, sd: 0.1},
	}}, wet: map[string]map[string]fullParam{"race": {}}}
	nz := noiseSet{c: 0.33, tau: 0.36}
	measured := map[seatKey][]pacePoint{
		{"a", "t"}: {{round: 1, gap: 0.5}}, {"b", "t"}: {{round: 1, gap: 0.9}}, {"c", "u"}: {{round: 1, gap: 0}},
	}
	c := carRaces(f, nz, "race", 2026, measured, "t")[1]
	// equal weights: ((0.5 + 0.2) + (0.9 - 0.1)) / 2
	if math.Abs(c.raw-0.75) > 1e-12 || math.Abs(c.coef[0]+0.5) > 1e-12 || math.Abs(c.coef[1]+0.5) > 1e-12 {
		t.Fatalf("raw %v coef %v", c.raw, c.coef)
	}
	v, coef, ok := inCar(c, f, "race", "x", 2026)
	if !ok || math.Abs(v-0.25) > 1e-12 || coef[2] != 1 {
		t.Fatalf("in car %v %v %v", v, coef, ok)
	}
	// a driver whose gap is less certain counts less
	measured[seatKey{"b", "t"}] = []pacePoint{{round: 1, gap: 0.9, m2: 1}}
	c = carRaces(f, nz, "race", 2026, measured, "t")[1]
	if c.raw >= 0.75 || c.raw <= 0.7 {
		t.Fatalf("weighted raw %v", c.raw)
	}
}
