package analysis

import "testing"

func TestPassesHere(t *testing.T) {
	races := []herePasses{{"spa", 2024, 30}, {"spa", 2026, 50}, {"monaco", 2026, 10}, {"baku", 2025, 60}, {"sochi", 2020, 90}}
	mean, n, place, of := passesHere("spa", races)
	if *mean != 40 || n != 2 || place != 2 || of != 3 {
		t.Errorf("spa: %v of %d races, place %d of %d; sochi is no longer raced", *mean, n, place, of)
	}
	if _, _, place, of := passesHere("sochi", races); place != 1 || of != 4 {
		t.Errorf("sochi against the circuits raced now: %d of %d", place, of)
	}
	if mean, _, _, _ := passesHere("jeddah", races); mean != nil {
		t.Error("never measured: no figure")
	}
}

func TestUsualTyres(t *testing.T) {
	c := func(v string) *string { return &v }
	runs := []stintRun{{"A", c("SOFT"), 9}, {"A", c("HARD"), 40}, {"B", c("MEDIUM"), 20}, {"B", c("HARD"), 30}, {"C", c("MEDIUM"), 22}, {"C", c("HARD"), 28}, {"OUT", c("SOFT"), 2}}
	in := map[string]bool{"A": true, "B": true, "C": true}
	if u := usualTyres(runs, in); u != nil {
		t.Errorf("two cars are not usual: %+v", u)
	}
	for _, car := range []string{"D", "E"} {
		runs, in[car] = append(runs, stintRun{car, c("MEDIUM"), 20}, stintRun{car, c("HARD"), 30}), true
	}
	if u := usualTyres(runs, in); u == nil || u.Cars != 4 || u.Of != 5 || u.Compounds[0] != "MEDIUM" {
		t.Errorf("medium, hard by four of five: %+v", u)
	}
	if u := usualTyres(append(runs, stintRun{"C", c("INTERMEDIATE"), 5}), in); u != nil {
		t.Errorf("a wet race has no usual tyres: %+v", u)
	}
}
