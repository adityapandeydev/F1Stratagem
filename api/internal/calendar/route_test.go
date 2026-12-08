package calendar

import (
	"fmt"
	"testing"
	"time"
)

func TestSeasonSundays(t *testing.T) {
	s := seasonSundays(2027)
	if got := s[0].Format(time.DateOnly); got != "2027-03-07" {
		t.Errorf("first Sunday %s", got)
	}
	if got := s[len(s)-1].Format(time.DateOnly); got != "2027-12-12" {
		t.Errorf("last Sunday %s", got)
	}
}

// checkRules: the week indices of a route keep every rule.
func checkRules(t *testing.T, p *problem, weeks []int) {
	t.Helper()
	run, brk := 1, false
	for i := 1; i < len(weeks); i++ {
		gap := weeks[i] - weeks[i-1]
		switch {
		case gap == 1:
			run++
			if run > MaxInARow {
				t.Fatalf("%d in a row at %d", run, i)
			}
		case run == MaxInARow && gap-1 < RestAfterTriple, gap-1 < RestAfterOther:
			t.Fatalf("rest of %d after a run of %d at %d", gap-1, run, i)
		default:
			brk = brk || p.brk[weeks[i-1]][weeks[i]]
			run = 1
		}
	}
	if !brk {
		t.Fatal("no summer break")
	}
}

func idx(p *problem, days []time.Time) []int {
	out := make([]int, len(days))
	for i, d := range days {
		for k, s := range p.sundays {
			if s.Equal(d) {
				out[i] = k
			}
		}
	}
	return out
}

// Venues on a line along the equator: the shortest order is west to east (or back), and the weeks keep the rules.
func TestRouteOnALine(t *testing.T) {
	coords := [][2]float64{{0, 40}, {0, 0}, {0, 30}, {0, 10}, {0, 20}, {0, 50}}
	p := newProblem(2027, coords, func(int, int) bool { return false })
	r := p.search(5 * time.Second)
	if !r.Feasible || !r.Proved {
		t.Fatalf("%+v", r)
	}
	want := []int{1, 3, 4, 2, 0, 5}
	rev := []int{5, 0, 2, 4, 3, 1}
	same := func(a, b []int) bool {
		for i := range a {
			if a[i] != b[i] {
				return false
			}
		}
		return true
	}
	if !same(r.Order, want) && !same(r.Order, rev) {
		t.Errorf("order %v", r.Order)
	}
	checkRules(t, &p, idx(&p, r.Sundays))
}

// 24 races fit, with every rule kept; a venue blocked all season except one week is placed in that week.
func TestRouteFull(t *testing.T) {
	coords := make([][2]float64, 24)
	for i := range coords {
		coords[i] = [2]float64{float64(i%6) * 8, float64(i/6) * 20}
	}
	p := newProblem(2027, coords, func(v, week int) bool { return v == 7 && week != 20 })
	r := p.search(3 * time.Second)
	if !r.Feasible || len(r.Sundays) != 24 {
		t.Fatalf("feasible %v, %d weeks", r.Feasible, len(r.Sundays))
	}
	w := idx(&p, r.Sundays)
	checkRules(t, &p, w)
	for i, v := range r.Order {
		if v == 7 && climateWeek(r.Sundays[i]) != 20 {
			t.Errorf("venue 7 in week %d", climateWeek(r.Sundays[i]))
		}
	}
}

func TestCycleYears(t *testing.T) {
	if n := cycleYears([][]string{{"a", "b"}, {"c", "d", "e"}, {"f", "g"}}); n != 6 {
		t.Errorf("cycle %d", n)
	}
	if n := cycleYears(nil); n != 1 {
		t.Errorf("cycle %d", n)
	}
}

func TestBrokenRules(t *testing.T) {
	p := newProblem(2027, [][2]float64{{0, 0}, {0, 1}, {0, 2}, {0, 3}, {0, 4}}, func(int, int) bool { return false })
	ids := []string{"a", "b", "c", "d", "e"}
	venues := map[string]*Venue{}
	for _, id := range ids {
		venues[id] = &Venue{Circuit: Circuit{ID: id, Name: id}}
	}
	day := func(s string) time.Time { d, _ := time.Parse(time.DateOnly, s); return d }
	order := []int{0, 1, 2, 3, 4}
	// four in a row in March, no summer break
	got := p.broken(ids, venues, order, []time.Time{day("2027-03-07"), day("2027-03-14"), day("2027-03-21"), day("2027-03-28"), day("2027-06-06")})
	if len(got) != 2 {
		t.Errorf("%v", got)
	}
	// a triple then one free weekend; a Saturday
	got = p.broken(ids, venues, order, []time.Time{day("2027-03-07"), day("2027-03-14"), day("2027-03-21"), day("2027-04-04"), day("2027-09-04")})
	if len(got) != 1 {
		t.Errorf("%v", got)
	}
	got = p.broken(ids, venues, order, []time.Time{day("2027-03-07"), day("2027-03-14"), day("2027-03-21"), day("2027-04-11"), day("2027-09-05")})
	if len(got) != 0 {
		t.Errorf("%v", got)
	}
}

func TestEmptySlots(t *testing.T) {
	venues := map[string]*Venue{"a": {Circuit: Circuit{ID: "a", Name: "A"}}}
	perm := make([]string, 16)
	perm[0] = "a"
	got := requestProblems(BuildRequest{FirstSeason: time.Now().Year() + 1, Permanent: perm, Rotations: [][]string{{"", ""}}}, venues, time.Now())
	if len(got) != 1 || got[0] != "17 slots are still empty: fill them with venues" {
		t.Errorf("%v", got)
	}
}

func TestRotationShare(t *testing.T) {
	venues := map[string]*Venue{}
	mk := func(n int, p string) []string {
		var out []string
		for i := 0; i < n; i++ {
			id := fmt.Sprintf("%s%d", p, i)
			venues[id] = &Venue{Circuit: Circuit{ID: id, Name: id}}
			out = append(out, id)
		}
		return out
	}
	rot := func(n int) [][]string {
		var out [][]string
		for i := 0; i < n; i++ {
			out = append(out, mk(2, fmt.Sprintf("r%d-", i)))
		}
		return out
	}
	year := time.Now().Year() + 1
	if got := requestProblems(BuildRequest{FirstSeason: year, Permanent: mk(12, "p"), Rotations: rot(11)}, venues, time.Now()); len(got) != 0 {
		t.Errorf("23 races, 11 rotating: %v", got)
	}
	if got := requestProblems(BuildRequest{FirstSeason: year, Permanent: mk(11, "q"), Rotations: rot(12)}, venues, time.Now()); len(got) != 1 {
		t.Errorf("23 races, 12 rotating: %v", got)
	}
}
