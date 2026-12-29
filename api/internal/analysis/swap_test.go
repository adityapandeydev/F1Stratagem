package analysis

import (
	"context"
	"math"
	"slices"
	"strings"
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
	v, coef, ok := inCar(c, 1, f, "race", "x", 2026)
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

// Every race with the skill of that race, both of the car's own drivers and of the one put in.
func TestEveryRaceUsesTheSkillOfThatRace(t *testing.T) {
	f := &fullFit{skill: map[string]map[dseason]fullParam{"race": {
		{"a", 2025}: {idx: 0, sd: 0.1, at: map[int]float64{1: 0, 2: 0.1, 3: 0.2}}, {"x", 2025}: {idx: 1, sd: 0.1, at: map[int]float64{1: -0.1, 2: -0.2, 3: -0.6}},
	}}, wet: map[string]map[string]fullParam{"race": {}}}
	cars := carRaces(f, noiseSet{}, "race", 2025, map[seatKey][]pacePoint{{"a", "t"}: {{round: 1, gap: 0.5}, {round: 2, gap: 0.5}, {round: 3, gap: 0.5}}}, "t")
	// the car: 0.5, 0.4, 0.3; with x: 0.4, 0.2, -0.3
	cp, ok := carPace(cars, []int{1, 2, 3}, nil, f, "race", "x", 2025)
	if !ok || math.Abs(cp.value-0.2) > 1e-12 || len(cp.rounds) != 3 {
		t.Fatalf("%+v %v", cp, ok)
	}
	if v := f.skill["race"][dseason{"x", 2025}].over(cp.rounds); math.Abs(v+0.3) > 1e-12 {
		t.Fatalf("average %v", v)
	}
}

func TestMissedRacesAndAnotherSeason(t *testing.T) {
	some := func(v ...float64) []*float64 {
		out := []*float64{}
		for _, x := range v {
			if math.IsNaN(x) {
				out = append(out, nil)
			} else {
				out = append(out, &x)
			}
		}
		return out
	}
	no := math.NaN()
	if got := everyRace(some(no, 1, no, no, 4, no)); !slices.Equal(got, []float64{1, 1, 2, 3, 4, 4}) {
		t.Fatal(got)
	}
	if got := carried(some(0, no, 1, 4), 5); !slices.Equal(got, []float64{0, 0.5, 1, 2.5, 4}) {
		t.Fatal(got)
	}
	if got := carried(some(no, 2), 3); !slices.Equal(got, []float64{2, 2, 2}) {
		t.Fatal(got)
	}
}

// One race: only a race the replaced driver started in the car; X's own car is the one he started that race in.
func TestOneRaceUsesOnlySeatsAtThatRace(t *testing.T) {
	f := &fullFit{skill: map[string]map[dseason]fullParam{"race": {
		{"a", 2025}: {idx: 0, mean: 0, sd: 0.1}, {"x", 2025}: {idx: 1, mean: -0.3, sd: 0.1},
	}}, wet: map[string]map[string]fullParam{"race": {}}}
	cars := carRaces(f, noiseSet{c: 0.33, tau: 0.36}, "race", 2025, map[seatKey][]pacePoint{{"a", "t"}: {{round: 1, gap: 0.4}, {round: 2, gap: 0.5}}}, "t")
	one, two := 1, 2
	// d started round 2 only; a (his teammate) made the car's figure at both races
	if _, ok := carPace(cars, []int{2}, &one, f, "race", "x", 2025); ok {
		t.Fatal("round 1 is not one of the replaced driver's races")
	}
	if cp, ok := carPace(cars, []int{2}, &two, f, "race", "x", 2025); !ok || math.Abs(cp.value-0.2) > 1e-12 {
		t.Fatalf("round 2: %+v %v", cp, ok)
	}
	p := &seasonPeople{team: map[string]TeamRef{"x": {ID: "u", Name: "U"}}, teams: map[string]string{"u": "U", "v": "V"}}
	st := map[seatKey][]int{{"x", "u"}: {1, 2, 3}, {"x", "v"}: {4}}
	four := 4
	if c, ok := ownCar(p, st, "x", &four); !ok || c.ID != "v" || c.Name != "V" {
		t.Fatalf("round 4: %+v %v", c, ok)
	}
	if c, ok := ownCar(p, st, "x", nil); !ok || c.ID != "u" {
		t.Fatalf("season: %+v %v", c, ok)
	}
	five := 5
	if _, ok := ownCar(p, st, "x", &five); ok {
		t.Fatal("no start at round 5")
	}
}

func TestCombVarRefusesAMissingCovariance(t *testing.T) {
	f := &fullFit{out: 7, cov: map[string]map[int][]float64{"race": {0: {0.01}}}}
	if _, err := (&Store{}).combVar(context.Background(), f, "race", map[int]float64{0: 1}); err != nil {
		t.Fatal(err)
	}
	f.cov["race"][1] = []float64{0.001}
	if _, err := (&Store{}).combVar(context.Background(), f, "race", map[int]float64{0: 1, 1: -1}); err == nil {
		t.Fatal("a covariance row shorter than its parameters must be an error, not a panic")
	}
}

// Of two drivers measured equally often the one with fewer points is replaced, whatever their names.
func TestTheDriverWithFewerPointsIsReplaced(t *testing.T) {
	seat := func(d string, race, quali int) SwapSeat {
		return SwapSeat{Driver: DriverRef{ID: d}, RaceSessions: race, QualiSessions: quali}
	}
	points := map[seatKey]int{{"sainz", "williams"}: 0, {"albon", "williams"}: 1, {"albon", "red_bull"}: 2}
	for want, seats := range map[string][]SwapSeat{
		"sainz albon guest": {seat("guest", 20, 20), seat("albon", 20, 20), seat("sainz", 20, 20)},
		"albon sainz":       {seat("sainz", 20, 20), seat("albon", 20, 21)},
	} {
		orderSeats(seats, "williams", points)
		got := []string{}
		for _, s := range seats {
			got = append(got, s.Driver.ID)
		}
		if strings.Join(got, " ") != want {
			t.Errorf("%v, want %s", got, want)
		}
	}
}
