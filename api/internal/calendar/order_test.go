package calendar

import (
	"math"
	"slices"
	"testing"
)

// onLine: venues on the equator at 10 degrees of longitude per place in the list.
func onLine(ids ...string) map[string]*Venue {
	out := map[string]*Venue{}
	for i, id := range ids {
		lat, lon := 0.0, float64(i)*10
		out[id] = &Venue{Circuit: Circuit{ID: id, Name: id, Latitude: &lat, Longitude: &lon}}
	}
	return out
}

func firsts(s []Slot) (out []string) {
	for _, x := range s {
		out = append(out, x.Circuits[0])
	}
	return out
}

func lineOrShuffled(t *testing.T, got []string, want ...string) {
	t.Helper()
	back := slices.Clone(want)
	slices.Reverse(back)
	if !slices.Equal(got, want) && !slices.Equal(got, back) {
		t.Errorf("order %v, want %v or back", got, want)
	}
}

// A calendar still being filled: the races change places among the weekends in use, and no weekend changes.
func TestOrderKeepsTheWeekendsOfAnUnfinishedCalendar(t *testing.T) {
	v := onLine("a", "b", "c", "d")
	r := orderSlots(t.Context(), []Slot{{[]string{"c"}, 2}, {[]string{"a"}, 3}, {[]string{"d"}, 5}, {[]string{"b"}, 8}}, 20, v)
	lineOrShuffled(t, firsts(r.Slots), "a", "b", "c", "d")
	if r.Slots[0].Weekend != 2 || r.Slots[1].Weekend != 3 || r.Slots[2].Weekend != 5 || r.Slots[3].Weekend != 8 {
		t.Errorf("weekends %+v", r.Slots)
	}
	if !r.Proved || r.WasKm == nil || *r.WasKm <= r.TotalKm {
		t.Errorf("%+v", r)
	}
}

// Filling the rest: the races already placed stay on their weekends, the others get one, and every rule is kept.
func TestOrderFillsAroundThePlacedRaces(t *testing.T) {
	v := onLine("a", "b", "c", "d", "e", "f")
	r := orderSlots(t.Context(), []Slot{{[]string{"a"}, 2}, {[]string{"b"}, 0}, {[]string{"c"}, 9}, {[]string{"d"}, 0}, {[]string{"e"}, 0}, {[]string{"f"}, 40}}, 6, v)
	if r.None != nil {
		t.Fatal(*r.None)
	}
	if !slices.Equal(firsts(r.Slots), []string{"a", "b", "c", "d", "e", "f"}) {
		t.Errorf("order %v", firsts(r.Slots))
	}
	if r.Slots[0].Weekend != 2 || r.Slots[2].Weekend != 9 || r.Slots[5].Weekend != 40 {
		t.Errorf("a placed race moved: %+v", r.Slots)
	}
	var weeks []int
	for _, s := range r.Slots {
		weeks = append(weeks, s.Weekend)
	}
	p := newProblem(make([][2]float64, 6), func(int, int) bool { return false })
	checkRules(t, &p, weeks)
}

// Two shared weekends whose circuits lie in pairs: the turns are set so that neighbours race in the same year.
func TestOrderSetsTheTurns(t *testing.T) {
	v := onLine("a", "b", "x1", "x2", "x3", "y", "z")
	legs := func(a, b string) float64 { return math.Abs(*v[a].Longitude - *v[b].Longitude) }
	got := bestTurns([]Slot{{[]string{"a", "z"}, 1}, {[]string{"y", "b"}, 3}}, legs)
	if meanLeg(got[0].Circuits, got[1].Circuits, legs) != 10 {
		t.Errorf("%+v", got)
	}
	// a pair next to three circuits: the mean of the six years
	if m := meanLeg([]string{"a", "b"}, []string{"x1", "x2", "x3"}, legs); m != 25 {
		t.Errorf("mean leg %v", m)
	}
}

// A whole calendar keeps its weekends when the best order is allowed on them.
func TestOrderOfAWholeCalendar(t *testing.T) {
	v := onLine("a", "b", "c", "d", "e")
	r := orderSlots(t.Context(), []Slot{{[]string{"b"}, 1}, {[]string{"a"}, 4}, {[]string{"e"}, 14}, {[]string{"d"}, 27}, {[]string{"c"}, 41}}, 5, v)
	lineOrShuffled(t, firsts(r.Slots), "a", "b", "c", "d", "e")
	for i, w := range []int{1, 4, 14, 27, 41} {
		if r.Slots[i].Weekend != w {
			t.Errorf("weekends %+v", r.Slots)
		}
	}
}
