package analysis

import (
	"math"
	"testing"
	"time"
)

func TestRouteJoinsADriversSeasons(t *testing.T) {
	step := func(d string, y int, link string, n int) ChainStep {
		return ChainStep{Driver: DriverRef{ID: d}, Season: y, Team: &TeamRef{ID: d + "-team"}, Link: link, Comparisons: n}
	}
	steps := []ChainStep{step("a", 2000, "", 0), step("b", 2000, "teammates", 9), step("b", 2001, "same driver", 0),
		step("b", 2002, "same driver", 0), step("c", 2002, "teammates", 12)}
	skill := map[string]float64{"a2000": -.5, "b2000": .1, "b2001": .3, "b2002": .2, "c2002": -.2}
	at := func(d string, y int) (float64, bool) {
		v, ok := skill[d+time.Date(y, 1, 1, 0, 0, 0, 0, time.UTC).Format("2006")]
		return v, ok
	}
	r := routeOf(steps, at)
	if len(r.Points) != 4 || len(r.Legs) != 3 {
		t.Fatalf("points %d, legs %d", len(r.Points), len(r.Legs))
	}
	if r.Points[2].Season != 2002 || r.Legs[1].Teammates || r.Legs[1].Team != nil || math.Abs(r.Legs[1].GapPct-.1) > 1e-12 {
		t.Errorf("own change = %+v", r.Legs[1])
	}
	sum := 0.0
	for _, l := range r.Legs {
		sum += l.GapPct
	}
	if math.Abs(sum-(skill["c2002"]-skill["a2000"])) > 1e-12 {
		t.Errorf("the legs add up to %v", sum)
	}
	delete(skill, "b2001")
	if r := routeOf(steps, at); r.Points == nil || len(r.Points) != 0 {
		t.Errorf("a step without a skill must leave an empty route: %+v", r)
	}
}

func TestMainGroupLeavesOutAnUnlinkedPair(t *testing.T) {
	g := mainGroup([][2]string{{"x", "y"}, {"a", "b"}, {"b", "c"}, {"c", "a"}})
	if len(g) != 3 || !g["a"] || !g["b"] || !g["c"] || g["x"] {
		t.Errorf("main group = %v", g)
	}
}

func TestAgeIn(t *testing.T) {
	born := map[string]time.Time{"x": time.Date(1997, time.September, 30, 0, 0, 0, 0, time.UTC)}
	if a := ageIn(born, "x", 2023); a == nil || *a != 25.7 {
		t.Errorf("age = %v", a)
	}
	if ageIn(born, "y", 2023) != nil {
		t.Error("an unknown birth date must give no age")
	}
}
