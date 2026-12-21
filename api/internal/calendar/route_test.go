package calendar

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// The weekends of every year: the first of March to the second of December, with the labels the site shows.
func TestWeekends(t *testing.T) {
	for w, want := range map[int]string{1: "1st weekend of March", 5: "5th weekend of March", 6: "1st weekend of April",
		18: "4th weekend of June", 19: "1st weekend of July", 27: "5th weekend of August", 41: "1st weekend of December", Weekends: "2nd weekend of December"} {
		if got := weekendLabel(w); got != want {
			t.Errorf("weekend %d: %s, want %s", w, got, want)
		}
		if weekendSunday(w).Weekday() != time.Sunday {
			t.Errorf("weekend %d is not a Sunday", w)
		}
	}
}

// checkRules: the weekends of a route keep every rule.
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
			brk = brk || p.brk[weeks[i-1]-1][weeks[i]-1]
			run = 1
		}
	}
	if !brk {
		t.Fatal("no summer break")
	}
}

// Venues on a line along the equator: the shortest order is west to east (or back), and the weeks keep the rules.
func TestRouteOnALine(t *testing.T) {
	coords := [][2]float64{{0, 40}, {0, 0}, {0, 30}, {0, 10}, {0, 20}, {0, 50}}
	p := newProblem(coords, func(int, int) bool { return false })
	r := p.search(t.Context(), 5*time.Second)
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
	checkRules(t, &p, r.Weekends)
}

// 24 races fit, with every rule kept; a venue blocked all season except one weekend is placed on it.
func TestRouteFull(t *testing.T) {
	coords := make([][2]float64, 24)
	for i := range coords {
		coords[i] = [2]float64{float64(i%6) * 8, float64(i/6) * 20}
	}
	p := newProblem(coords, func(v, weekend int) bool { return v == 7 && weekend != 12 })
	r := p.search(t.Context(), 3*time.Second)
	if !r.Feasible || len(r.Weekends) != 24 {
		t.Fatalf("feasible %v, %d weeks", r.Feasible, len(r.Weekends))
	}
	checkRules(t, &p, r.Weekends)
	for i, v := range r.Order {
		if v == 7 && r.Weekends[i] != 12 {
			t.Errorf("venue 7 on weekend %d", r.Weekends[i])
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
	p := newProblem([][2]float64{{0, 0}, {0, 1}, {0, 2}, {0, 3}, {0, 4}}, func(int, int) bool { return false })
	ids := []string{"a", "b", "c", "d", "e"}
	venues := map[string]*Venue{}
	for _, id := range ids {
		venues[id] = &Venue{Circuit: Circuit{ID: id, Name: id}}
	}
	order := []int{0, 1, 2, 3, 4}
	// four in a row in March, no summer break
	got := p.broken(ids, venues, order, []int{1, 2, 3, 4, 14})
	if len(got) != 2 {
		t.Errorf("%v", got)
	}
	// a triple then one free weekend
	got = p.broken(ids, venues, order, []int{1, 2, 3, 5, 27})
	if len(got) != 1 {
		t.Errorf("%v", got)
	}
	got = p.broken(ids, venues, order, []int{1, 2, 3, 6, 28})
	if len(got) != 0 {
		t.Errorf("%v", got)
	}
	// outside the season, and two races on one weekend
	got = p.broken(ids, venues, order, []int{0, 2, 2, 6, 43})
	if len(got) != 3 {
		t.Errorf("%v", got)
	}
}

// Year y of a rotation of n venues has its venue (y-1) mod n: pairs and threes over the six years of their pattern.
func TestYearVenues(t *testing.T) {
	req := BuildRequest{Permanent: []string{"p"}, Rotations: [][]string{{"a", "b"}, {"c", "d", "e"}}}
	for y, want := range []string{"p a c", "p b d", "p a e", "p b c", "p a d", "p b e", "p a c"} {
		if got := strings.Join(yearVenues(req, y+1), " "); got != want {
			t.Errorf("Year %d: %s, want %s", y+1, got, want)
		}
	}
}

func TestEmptySlots(t *testing.T) {
	venues := map[string]*Venue{"a": {Circuit: Circuit{ID: "a", Name: "A"}}}
	perm := make([]string, 16)
	perm[0] = "a"
	got := requestProblems(BuildRequest{Permanent: perm, Rotations: [][]string{{"", ""}}}, venues)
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
	if got := requestProblems(BuildRequest{Permanent: mk(12, "p"), Rotations: rot(11)}, venues); len(got) != 0 {
		t.Errorf("23 races, 11 rotating: %v", got)
	}
	if got := requestProblems(BuildRequest{Permanent: mk(11, "q"), Rotations: rot(12)}, venues); len(got) != 1 {
		t.Errorf("23 races, 12 rotating: %v", got)
	}
}

// Of equally even spreads the same one is always chosen.
func TestWeeksAreTheSameEveryTime(t *testing.T) {
	coords := make([][2]float64, 17)
	order := make([]int, len(coords))
	for i := range coords {
		coords[i], order[i] = [2]float64{0, float64(i)}, i
	}
	p := newProblem(coords, func(int, int) bool { return false })
	first := p.weeks(order)
	checkRules(t, &p, first)
	for range 50 {
		if again := p.weeks(order); !slices.Equal(first, again) {
			t.Fatalf("weekends changed: %v, then %v", first, again)
		}
	}
}

func TestRouteSearchLimits(t *testing.T) {
	coords := [][2]float64{{0, 40}, {0, 0}, {0, 30}, {0, 10}, {0, 20}, {0, 50}}
	p := newProblem(coords, func(int, int) bool { return false })
	c := New(nil, Sources{})
	visitor := context.WithValue(t.Context(), addressKey{}, "192.0.2.1")
	for i := range searchBurst {
		if _, err := c.cachedSearch(visitor, []string{strconv.Itoa(i)}, &p); err != nil {
			t.Fatalf("search %d: %v", i, err)
		}
	}
	var limited *web.Error
	if _, err := c.cachedSearch(visitor, []string{"one more"}, &p); !errors.As(err, &limited) || limited.Status != http.StatusTooManyRequests {
		t.Errorf("one search too many: %v", err)
	}
	if _, err := c.cachedSearch(visitor, []string{"0"}, &p); err != nil {
		t.Errorf("a route searched before is not counted: %v", err)
	}
	if _, err := c.cachedSearch(context.WithValue(t.Context(), addressKey{}, "192.0.2.2"), []string{"other"}, &p); err != nil {
		t.Errorf("another address: %v", err)
	}
	gone, leave := context.WithCancel(t.Context())
	leave()
	if _, err := c.cachedSearch(gone, []string{"gone"}, &p); err == nil {
		t.Error("a search whose visitor left must stop")
	}
	if _, kept := c.searches["gone"]; kept {
		t.Error("a stopped search must not be kept")
	}
}
