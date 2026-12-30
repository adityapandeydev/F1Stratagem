package history

import (
	"slices"
	"testing"
)

// races of a season; the rounds given are sprint weekends
func rounds(from, to int, sprints ...int) []ComingRace {
	out := []ComingRace{}
	for r := from; r <= to; r++ {
		out = append(out, ComingRace{Round: r, Sprint: slices.Contains(sprints, r), circuit: string(rune('a' + r - 1))})
	}
	return out
}

func one(t *testing.T, season int, coming []ComingRace, figures ...figure) RecordChance {
	t.Helper()
	got := chancesOf(season, figures, coming)
	if len(got) != 1 {
		t.Fatalf("one record can fall, got %+v", got)
	}
	return got[0]
}

func TestTheFirstRaceARecordCanFall(t *testing.T) {
	wins := figure{record: "wins", counted: "wins", way: "total", driver: "ver", value: 76, pace: .25, holder: "ham", top: 84}
	c := one(t, 2027, rounds(1, 24), wins)
	// nine wins; at one in four starts not before the season ends
	if c.First != 9 || c.Pace != nil || c.Missing != 9 || c.Value != 85 || c.Rival {
		t.Errorf("wins: %+v", c)
	}
	wins.pace = .6
	if c = one(t, 2027, rounds(3, 24), wins); c.First != 11 || c.Pace == nil || *c.Pace != 17 {
		t.Errorf("wins from round 3: %+v", c)
	}
	// sprint wins only come at sprint weekends, points as many as the weekend gives
	c = one(t, 2027, rounds(1, 24, 2, 5, 9), figure{record: "sprint-wins", counted: "sprint_wins", way: "total", driver: "nor", value: 3, pace: .1, holder: "ver", top: 4})
	if c.First != 5 {
		t.Errorf("sprint wins: %+v", c)
	}
	c = one(t, 2027, rounds(1, 24, 1), figure{record: "points", counted: "points", way: "total", driver: "ver", value: 100, pace: 20, holder: "ham", top: 150})
	if c.First != 2 || *c.Pace != 3 {
		t.Errorf("51 points, 33 at the first weekend: %+v", c)
	}
	wins.pace = .15
	if got := chancesOf(2027, []figure{wins}, rounds(1, 24)); len(got) != 0 {
		t.Errorf("nine wins at one in seven starts take longer than two seasons: %+v", got)
	}
	wins.value, wins.pace = 10, 1
	if got := chancesOf(2027, []figure{wins}, rounds(1, 24)); len(got) != 0 {
		t.Errorf("75 wins do not fit in a season: %+v", got)
	}
}

func TestAHolderWhoStillRaces(t *testing.T) {
	alo := figure{record: "finishes", counted: "finishes", way: "total", driver: "alo", value: 368, pace: 1, holder: "ham", top: 369}
	ham := alo
	ham.driver, ham.value, ham.pace = "ham", 369, .5
	// both finish: the gap closes by half a finish a race
	if c := one(t, 2027, rounds(1, 24), alo, ham); !c.Rival || c.First != 2 || *c.Pace != 4 {
		t.Errorf("the holder finishes half of the races: %+v", c)
	}
	ham.pace = 1
	if c := one(t, 2027, rounds(1, 24), alo, ham); !c.Rival || c.Pace != nil {
		t.Errorf("the holder finishes as often: %+v", c)
	}
	// the holder's record is with a team they left
	alo.way, alo.key, alo.heldKey = "team", "aston", "mercedes"
	ham.way, ham.key, ham.heldKey, ham.value = "team", "ferrari", "mercedes", 40
	if c := one(t, 2027, rounds(1, 24), alo, ham); c.Rival || *c.Pace != 2 {
		t.Errorf("the holder has another team: %+v", c)
	}
}

func TestRunsCircuitsAndSeasons(t *testing.T) {
	run := figure{record: "starts-row", counted: "starts", way: "row", driver: "ver", value: 256, pace: 1, holder: "ham", top: 265}
	if c := one(t, 2027, rounds(1, 24), run); !c.Streak || c.First != 10 || *c.Pace != 10 {
		t.Errorf("ten more starts: %+v", c)
	}
	run.value = 100
	if got := chancesOf(2027, []figure{run}, rounds(1, 200)); len(got) != 0 {
		t.Errorf("a run far from the record: %+v", got)
	}
	at := figure{record: "wins-circuit", counted: "wins", way: "circuit", key: "d", driver: "ver", value: 9, pace: .2, holder: "ham", top: 9}
	if c := one(t, 2027, rounds(1, 24), at); c.First != 4 || *c.Pace != 4 {
		t.Errorf("one more win at the fourth circuit: %+v", c)
	}
	season := figure{record: "wins-season", counted: "wins", way: "season", key: "2027", driver: "nor", value: 12, pace: .8, holder: "ver", top: 19, heldKey: "2023"}
	if c := one(t, 2027, rounds(15, 24), season); c.First != 22 || *c.Pace != 24 {
		t.Errorf("eight of the last ten: %+v", c)
	}
	season.pace = .5
	if got := chancesOf(2027, []figure{season}, rounds(15, 24)); len(got) != 0 {
		t.Errorf("the pace does not lead there: %+v", got)
	}
	// last year's wins do not count for this year, and a first season comes once
	season.key, season.pace = "2026", .9
	if c := one(t, 2027, rounds(1, 24), season); c.Missing != 20 || c.First != 20 {
		t.Errorf("a new year begins at none: %+v", c)
	}
	season.way = "first_season"
	if got := chancesOf(2027, []figure{season}, rounds(1, 24)); len(got) != 0 {
		t.Errorf("no second first season: %+v", got)
	}
}

func TestOneDriverARecordTheEarliestFirst(t *testing.T) {
	f := func(record, driver string, value float64) figure {
		return figure{record: record, counted: "wins", way: "total", driver: driver, value: value, pace: .1, holder: "old", top: 10}
	}
	idle := f("c", "idle", 10)
	idle.pace = 0
	got := chancesOf(2027, []figure{f("a", "far", 7), f("a", "near", 8), f("b", "x", 9), idle}, rounds(1, 24))
	if len(got) != 2 || got[0].Record != "b" || got[1].Racer.ID != "near" {
		t.Errorf("got %+v", got)
	}
}

func TestWhatOneWeekendIsEnoughFor(t *testing.T) {
	f := func(record, counted, driver, holder string, value float64) figure {
		return figure{record: record, counted: counted, way: "total", driver: driver, value: value, holder: holder, top: 10}
	}
	at := f("wins-circuit", "wins", "ham", "ham", 10)
	at.way, at.key = "circuit", "b"
	figures := []figure{f("points", "points", "ham", "ham", 10), f("poles", "poles", "ham", "ham", 10), f("wins", "wins", "ham", "ham", 10), f("wins", "wins", "ver", "ham", 10), f("wins", "wins", "nor", "ham", 9),
		f("sprint-wins", "sprint_wins", "ver", "ver", 10), f("finishes", "finishes", "alo", "gone", 10), at}
	names := func(l []RecordNow) (out []string) {
		for _, n := range l {
			out = append(out, n.Record)
		}
		return out
	}
	got := nowOf(2027, figures, rounds(1, 1, 1)[0])
	if want := []string{"finishes", "sprint-wins", "wins", "poles"}; !slices.Equal(names(got), want) || !got[0].New || got[2].New || len(got[2].Racers) != 2 || got[2].Value != 11 {
		t.Errorf("got %+v, want %v", got, want)
	}
	// no sprint, and the circuit of the record: its own line is not told twice
	board := winsHere(CircuitLeaderboard{Rows: []CircuitRecord{{ID: "ham", Current: true, Counts: Counts{Wins: 10}}, {ID: "x", Current: true, Counts: Counts{Wins: 2}}}})
	if got = nowOf(2027, append(figures, board...), rounds(2, 2)[0]); len(board) != 1 || !slices.Equal(names(got), []string{"finishes", "wins", "poles", "wins-circuit"}) {
		t.Errorf("at the circuit: %+v", got)
	}
	if len(winsHere(CircuitLeaderboard{Rows: []CircuitRecord{{ID: "ham", Current: true, Counts: Counts{Wins: 1}}}})) != 0 {
		t.Error("one win is no record")
	}
}
