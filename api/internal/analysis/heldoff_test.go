package analysis

import (
	"reflect"
	"testing"
)

func TestHeldOffCount(t *testing.T) {
	place := 3
	d := HeldOffDriver{ChanceDriver: ChanceDriver{Driver: DriverRef{ID: "a"}, Team: TeamRef{ID: "red"}}}
	team := map[string]string{"a": "red", "b": "red", "c": "blue", "e": "blue"}
	d.count([]fight{
		// the teammate close for three laps, then past
		{attacker: "b", laps: []int{4, 5, 6}, gaps: []float64{.8, .5, .2}, likely: .6, place: &place},
		// on lap 5 two cars are close: the nearer one is the next
		{attacker: "c", laps: []int{5, 6, 8, 9}, gaps: []float64{.9, 1.4, .7, .4}, likely: .9},
		{attacker: "e", laps: []int{10}, gaps: []float64{2.5}, likely: .1},
	}, team)
	if d.Lost != 1 || d.Laps != 5 || d.Likely < 1.599 || d.Likely > 1.601 || d.Held < .599 || d.Held > .601 {
		t.Fatalf("%+v", d.HeldOffCount)
	}
	if want := []HeldOffRun{{"b", 4, 6, true}, {"c", 8, 9, false}}; !reflect.DeepEqual(d.Runs, want) {
		t.Errorf("runs %v", d.Runs)
	}
	if want := []HeldOffBy{{"b", 3, true}, {"c", 2, false}}; !reflect.DeepEqual(d.By, want) {
		t.Errorf("by %v", d.By)
	}
	if want := []HeldOffPass{{6, "b", 3}}; !reflect.DeepEqual(d.LostTo, want) {
		t.Errorf("lost to %v", d.LostTo)
	}
}

func TestHeldOffOrder(t *testing.T) {
	a, b := HeldOffCount{Likely: 2, Lost: 0, Held: 2, Laps: 3}, HeldOffCount{Likely: 5, Lost: 3, Held: 2, Laps: 30}
	if a.more(b) <= 0 || b.more(a) >= 0 {
		t.Error("as many held off: who was attacked more stands higher")
	}
	if (HeldOffCount{Held: 1}).more(HeldOffCount{Held: -1, Laps: 40}) >= 0 {
		t.Error("never ranked by laps")
	}
}
