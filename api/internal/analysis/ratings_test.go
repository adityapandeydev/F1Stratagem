package analysis

import (
	"math"
	"testing"
	"time"
)

func f(v float64) *float64 { return &v }

func testRules() ratingRules {
	r := ratingRules{}
	for _, c := range RatingCategories {
		r[c] = RatingRule{Key: c, Weight: 0.12, Neutral: 85, OwnMistake: 30, SeasonRaces: 4, Average: 88}
	}
	q := r["qualifying"]
	q.Weight, q.Neutral, q.OwnMistake = 0.4, 80, 50
	r["qualifying"] = q
	return r
}

// Reviews: a reason has its fixed effect, a custom review its score; the race rating follows from the categories and stays below 10.
func TestApplyReviews(t *testing.T) {
	base := func(rated bool) (*drive, map[string]RatingCategory) {
		x := &drive{RatingRaceDriver: RatingRaceDriver{Rated: rated}}
		cats := map[string]RatingCategory{}
		if rated {
			for _, c := range RatingCategories {
				cats[c] = RatingCategory{Key: c, Score: f(90), Basis: "measured", Detail: "d"}
			}
		}
		return x, cats
	}
	rate := func(rated bool, rs ...RatingReview) *drive {
		x, c := base(rated)
		x.reviews = rs
		applyReviews(x, c, testRules())
		return x
	}
	if x := rate(true); math.Abs(*x.Overall-9) > 1e-12 || math.Abs(x.known-1) > 1e-12 {
		t.Fatalf("no review: %v %v", *x.Overall, x.known)
	}
	if x := rate(true, RatingReview{Category: "qualifying", Reason: reasonCar, Note: "n"}); *x.category("qualifying") != 80 || x.Categories[0].Basis != reviewedBasis ||
		x.Categories[0].Review.Reason != reasonCar || math.Abs(*x.Overall-8.6) > 1e-12 {
		t.Fatalf("car failure is neutral: %v %+v", *x.Overall, x.Categories[0])
	}
	if x := rate(true, RatingReview{Category: "qualifying", Reason: reasonOwn}); *x.category("qualifying") != 50 {
		t.Fatalf("his own mistake has its fixed worth: %v", *x.category("qualifying"))
	}
	x := rate(true, RatingReview{Category: "result", Reason: reasonCustom, Score: f(150), Note: "n"})
	if x.value <= 90 || *x.Overall <= 9 || *x.Overall >= 10 {
		t.Fatalf("custom: %v %v", x.value, *x.Overall)
	}
	// a driver who did not finish: only a custom race rating rates him, and it is the rating shown
	if x := rate(false); x.Rated || x.Overall != nil {
		t.Fatal("a DNF is not rated")
	}
	for _, v := range []float64{3.5, 9.4} {
		if x := rate(false, RatingReview{Category: "overall", Reason: reasonCustom, Score: f(v)}); !x.Rated || math.Abs(*x.Overall-v) > 1e-9 {
			t.Fatalf("DNF rated by the owner: %v %v", v, x.Overall)
		}
	}
}

func TestRatingNeverReachesTen(t *testing.T) {
	last := 0.0
	for _, m := range []float64{30, 89.9, 90, 90.1, 100, 130, 200} {
		v := outOfTen(m)
		if v <= last || v >= 10 || math.Abs(fullValue(v)-m) > 1e-6 {
			t.Fatalf("%v -> %v (before %v), back %v", m, v, last, fullValue(v))
		}
		last = v
	}
}

// The season: everyone starts as the average driver, every race moves him; one brilliant race costs nothing.
func TestSeasonRule(t *testing.T) {
	r := RatingRule{SeasonRaces: 5, Average: 79}
	of := func(v float64, n int) float64 {
		xs := make([]float64, n)
		for i := range xs {
			xs[i] = v
		}
		return *r.season(xs)
	}
	if !(of(90, 18) > of(95, 3) && of(95, 3) > of(78, 18)) {
		t.Fatalf("%v %v %v", of(90, 18), of(95, 3), of(78, 18))
	}
	if r.season(nil) != nil {
		t.Fatal("never rated: no score")
	}
	rules := testRules()
	season := func(scores ...float64) float64 {
		var ds []*drive
		for _, v := range scores {
			d := &drive{RatingRaceDriver: RatingRaceDriver{Driver: DriverRef{ID: "x"}, Rated: true, Overall: f(1)}}
			for _, c := range RatingCategories {
				d.Categories = append(d.Categories, RatingCategory{Key: c, Score: f(v)})
			}
			ds = append(ds, d)
		}
		return seasonOf(ds, map[string]string{}, rules)[0].Scores.Overall
	}
	if x, y := season(110, 90), season(100, 100); math.Abs(x-y) > 1e-12 {
		t.Fatalf("the same in total is the same season: %v %v", x, y)
	}
}

func TestPublished(t *testing.T) {
	now := time.Date(2027, 3, 10, 12, 0, 0, 0, time.UTC)
	if !published(2026, nil, "2026-03-08", now) || published(2027, nil, "2027-03-07", now) || !published(2027, &now, "2027-03-07", now) ||
		!published(2027, nil, "2027-03-05", now) {
		t.Fatal("2026 at once; from 2027 approved, or five days after the race")
	}
}

func TestCheckReview(t *testing.T) {
	long := "a reason that says enough"
	for i, c := range []struct {
		v  RatingReview
		ok bool
	}{
		{RatingReview{Category: "qualifying", Reason: reasonCar}, true},
		{RatingReview{Category: "race_pace", Reason: reasonOthers}, true},
		{RatingReview{Category: "qualifying", Reason: reasonOwn}, true},
		{RatingReview{Category: "result", Reason: reasonOwn}, false},
		{RatingReview{Category: "qualifying", Reason: reasonCar, Score: f(90)}, false},
		{RatingReview{Category: "overall", Reason: reasonCar}, false},
		{RatingReview{Category: "qualifying", Reason: "because"}, false},
		{RatingReview{Category: "speed", Reason: reasonCar}, false},
		{RatingReview{Category: "result", Reason: reasonCustom, Score: f(95), Note: "short"}, false},
		{RatingReview{Category: "result", Reason: reasonCustom, Score: f(95), Note: long}, true},
		{RatingReview{Category: "result", Reason: reasonCustom, Note: long}, false},
		{RatingReview{Category: "overall", Reason: reasonCustom, Score: f(10), Note: long}, false},
		{RatingReview{Category: "overall", Reason: reasonCustom, Score: f(9.5), Note: long}, true},
	} {
		if err := checkReview(c.v); (err == nil) != c.ok {
			t.Errorf("%d: %+v: %v", i, c.v, err)
		}
	}
}

func TestFirstShare(t *testing.T) {
	d := func(q, rest float64) *drive {
		x := &drive{}
		for _, c := range RatingCategories {
			v := rest
			if c == "qualifying" {
				v = q
			}
			x.Categories = append(x.Categories, RatingCategory{Key: c, Score: f(v)})
		}
		return x
	}
	rules := testRules()
	if s := firstShare([]*drive{d(100, 100), d(90, 90)}, rules); s != 100 {
		t.Fatalf("better everywhere: %v", s)
	}
	// level at the real weights, one better in qualifying and one in the rest: about half each, the same every time
	a := firstShare([]*drive{d(106, 100), d(100, 104)}, rules)
	if a < 35 || a > 65 || a != firstShare([]*drive{d(106, 100), d(100, 104)}, rules) {
		t.Fatalf("level: %v", a)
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
