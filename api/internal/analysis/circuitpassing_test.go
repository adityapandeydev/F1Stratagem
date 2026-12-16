package analysis

import (
	"math"
	"testing"
)

// A circuit with fewer passes than the rest every year is hard, one with more is easy, and one that swings is neither;
// a season with more passing everywhere moves nobody.
func TestPassLevels(t *testing.T) {
	var races []passCount
	add := func(circuit string, passes ...int) {
		for i, p := range passes {
			races = append(races, passCount{2020 + i, circuit, p})
		}
	}
	add("hard", 5, 6, 11, 5)
	add("easy", 90, 85, 170, 88)
	add("a", 30, 34, 60, 31)
	add("b", 33, 30, 66, 29)
	add("c", 28, 37, 58, 33)
	add("d", 35, 29, 70, 27)
	add("e", 31, 36, 55, 34)
	add("f", 27, 33, 64, 36)
	add("swings", 60, 15, 31, 55)
	add("once", 5)
	levels, share := passLevels(races)
	for c, want := range map[string]string{"hard": "hard", "easy": "easy", "a": "mid", "b": "mid", "f": "mid", "swings": "mid", "once": "few"} {
		if got := levels[c].group(); got != want {
			t.Errorf("%s: %s, want %s (%+v)", c, got, want, levels[c])
		}
	}
	if share == nil || *share < 0.5 || *share >= 1 {
		t.Errorf("share %v", share)
	}
	// one race is drawn further towards the average than four with the same passes
	if math.Abs(levels["once"].level) >= math.Abs(levels["hard"].level) {
		t.Errorf("once %+v, hard %+v", levels["once"], levels["hard"])
	}
}

// With one race at each circuit nothing can be said of any of them.
func TestPassLevelsFirstSeason(t *testing.T) {
	levels, share := passLevels([]passCount{{2018, "a", 4}, {2018, "b", 60}, {2018, "c", 30}})
	if share != nil || levels["a"].group() != "few" || levels["a"].level != 0 {
		t.Fatalf("%+v %v", levels, share)
	}
}

func TestPassChanges(t *testing.T) {
	got := passChanges([]passCount{{2019, "a", 10}, {2019, "b", 40}, {2019, "gone", 99}, // no season before: no change
		{2020, "a", 20}, {2020, "a", 30}, {2020, "b", 30}, {2020, "new", 99}}) // two races at a: their mean
	if len(got) != 1 || got[0] != (PassingChange{Season: 2020, Circuits: 2, Before: 25, Now: 27.5, More: 1, Fewer: 1, Step: 2.5}) {
		t.Fatalf("%+v", got)
	}
}

func TestPassChangesRecord(t *testing.T) {
	got := passChanges([]passCount{{2019, "a", 10}, {2020, "a", 20}, {2021, "a", 20}, {2022, "a", 50}, {2023, "a", 40}})
	want := []string{"", "", "rise", "fall"}
	for i, c := range got {
		if c.Record != want[i] {
			t.Errorf("%d: record %q, want %q", c.Season, c.Record, want[i])
		}
	}
	if got[1].Same != 1 || got[1].Step != 0 {
		t.Errorf("a season with as many passes: %+v", got[1])
	}
}

func TestPassAgainst(t *testing.T) {
	r := func(key string, n int) PassingRace { return PassingRace{EventKey: key, Passes: n} }
	if passAgainst([]PassingRace{r("a", 5)}) != nil {
		t.Error("the first race here has nothing to stand against")
	}
	average := float64(70) / 3
	got := passAgainst([]PassingRace{r("a", 10), r("b", 40), r("c", 20), r("d", 20)})
	if *got != (PassingAgainst{EventKey: "d", Passes: 20, Average: average, Above: 20 - average, More: 1, Fewer: 1, Place: 2, Tied: true, Races: 4}) {
		t.Errorf("%+v", *got)
	}
}
