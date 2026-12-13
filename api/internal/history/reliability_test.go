package history

import "testing"

func relCar(season, round int, engine, team, driver, group string) relRow {
	x := relRow{season: season, round: round, engine: psRef(engine), team: psRef(team), driver: psRef(driver), started: true, outcome: "ran"}
	if group != "" {
		x.outcome, x.group, x.part = "broke", group, group
	}
	return x
}

func TestSeasonReliability(t *testing.T) {
	rows := []relRow{
		relCar(2025, 1, "e", "a", "x", "drive"), // the season before: only the parts' comparison
		relCar(2026, 1, "e", "a", "x", "engine"), relCar(2026, 1, "e", "a", "y", ""), relCar(2026, 1, "f", "b", "z", "drive"),
		relCar(2026, 2, "e", "a", "y", ""), relCar(2026, 2, "e", "a", "new", ""), relCar(2026, 2, "f", "b", "z", ""),
		relCar(2026, 3, "e", "a", "x", ""), relCar(2026, 3, "e", "a", "y", "drive"), relCar(2026, 3, "f", "b", "z", ""),
	}
	rows[3].started = false
	out := seasonReliability(rows, 2026)
	if out.Count != (ReliabilityCount{Starts: 9, Broke: 3, Engine: 1, Drive: 2}) || out.BeforeStart != 1 {
		t.Fatalf("count %+v, before the start %d", out.Count, out.BeforeStart)
	}
	if out.Makers[0].Engine.ID != "f" || out.Makers[1].Count.Starts != 6 {
		t.Fatalf("makers: no engine failure comes first: %+v", out.Makers)
	}
	if p := out.Parts; len(p) != 2 || p[0] != (ReliabilityPart{Part: "drive", Group: "drive", Cars: 2, Before: 1}) {
		t.Fatalf("parts %+v", p)
	}
	// the stand-in takes the missing driver's line, and the driver gets it back
	team := out.Makers[1].Teams[0]
	for i, want := range [][2]string{{"x", "y"}, {"new", "y"}, {"x", "y"}} {
		if got := [2]string{team.Rounds[i][0].Driver.ID, team.Rounds[i][1].Driver.ID}; got != want && got != [2]string{want[1], want[0]} {
			t.Errorf("round %d: %v, want %v", i+1, got, want)
		}
	}
	if team.Rounds[0][0].Driver != team.Rounds[2][0].Driver {
		t.Error("a driver changed line")
	}
}

func TestReliabilityRank(t *testing.T) {
	seasons := func(broke ...int) (out []ReliabilitySeason) {
		for i, b := range broke {
			out = append(out, ReliabilitySeason{Season: 2000 + i, Count: ReliabilityCount{Starts: 100, Broke: b}})
		}
		return
	}
	for _, x := range []struct {
		list  []ReliabilitySeason
		word  string
		since int
	}{
		{seasons(20, 10, 9, 8, 15), "most", 2000}, {seasons(5, 10, 9, 8, 15), "most", 0}, {seasons(3, 10, 9, 8, 4), "fewest", 2000},
		{seasons(5, 10, 9, 8, 4), "fewest", 0}, {seasons(5, 10, 9, 8, 9), "", 0},
	} {
		word, since := reliabilityRank(x.list, 2004)
		if word != x.word || (since == nil) != (x.since == 0) || since != nil && *since != x.since {
			t.Errorf("%v: %s %v, want %s %d", x.list, word, since, x.word, x.since)
		}
	}
}

func TestLongestRun(t *testing.T) {
	var rows []relRow
	for r, g := range []string{"", "engine", "", "drive", "", "engine", ""} {
		rows = append(rows, relCar(2026, r+1, "e", "a", "x", g), relCar(2026, r+1, "e", "a", "y", ""))
	}
	run := allReliability(rows).Runs[0]
	if run.Starts != 6 || run.From.Round != 3 || run.To.Round != 5 || run.Current {
		t.Errorf("run %+v", run)
	}
}
