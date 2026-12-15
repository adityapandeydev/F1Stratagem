package history

import (
	"strconv"
	"testing"
)

func psRef(id string) Ref { return Ref{ID: id, Name: id} }

// race builds a race from (driver, position, points paid).
func psRun(round int, key string, rows ...[3]any) psRace {
	r := psRace{key: key, round: round}
	for _, x := range rows {
		paid, _ := x[2].(float64)
		if n, ok := x[2].(int); ok {
			paid = float64(n)
		}
		r.results = append(r.results, psResult{driver: psRef(x[0].(string)), position: x[1].(int), paid: paid})
	}
	return r
}

func TestPointsSystemCounted(t *testing.T) {
	sixties, fifties := pointsSystems[3], pointsSystems[4]
	for _, x := range []struct {
		sys     PointsSystem
		n, want int
	}{{sixties, 16, 11}, {sixties, 24, 17}, {sixties, 8, 6}, {fifties, 8, 5}, {fifties, 16, 10}, {pointsSystems[0], 24, 24}} {
		if got := x.sys.counted(x.n); got != x.want {
			t.Errorf("%s over %d races: %d, want %d", x.sys.ID, x.n, got, x.want)
		}
	}
}

// The place comes from the points paid, not the finishing position.
func TestPointsPlaces(t *testing.T) {
	place := func(season int, race psRace) map[string]int {
		s := &psSeason{season: season, races: []psRace{race}}
		out := map[string]int{}
		for _, p := range s.places(&s.races[0]) {
			out[p.r.driver.ID] = p.place
		}
		return out
	}
	// second was disqualified and his place stayed empty (Brazil 1983)
	got := place(1983, psRun(1, "1983-01", [3]any{"a", 1, 9}, [3]any{"b", 2, 4}, [3]any{"c", 3, 3}, [3]any{"d", 4, 2}, [3]any{"e", 5, 1}, [3]any{"f", 6, 0}))
	if got["b"] != 3 || got["e"] != 6 || got["f"] != 7 {
		t.Errorf("empty place: %v", got)
	}
	// fifth could not score and sixth got his points
	got = place(1967, psRun(7, "1967-07", [3]any{"a", 1, 9}, [3]any{"b", 2, 6}, [3]any{"c", 3, 4}, [3]any{"d", 4, 3}, [3]any{"f2", 5, 0}, [3]any{"e", 6, 2}, [3]any{"g", 7, 1}))
	if _, ok := got["f2"]; ok || got["e"] != 5 || got["g"] != 6 {
		t.Errorf("not eligible: %v", got)
	}
	// half points
	got = place(1984, psRun(6, "1984-06", [3]any{"a", 1, 4.5}, [3]any{"b", 2, 3}, [3]any{"c", 3, 2}))
	if got["a"] != 1 || got["b"] != 2 || got["c"] != 3 {
		t.Errorf("half points: %v", got)
	}
	// double points: eighth's 8 is not an ordinary sixth's
	finale := psRun(19, "2014-19", [3]any{"1", 1, 50}, [3]any{"2", 2, 36}, [3]any{"3", 3, 30}, [3]any{"4", 4, 24}, [3]any{"5", 5, 20},
		[3]any{"6", 6, 16}, [3]any{"7", 7, 12}, [3]any{"8", 8, 8}, [3]any{"9", 9, 4}, [3]any{"10", 10, 2}, [3]any{"11", 11, 0})
	got = place(2014, finale)
	for d, p := range got {
		if strconv.Itoa(p) != d {
			t.Errorf("double points: %s placed %d", d, p)
		}
	}
	if len(got) != 11 {
		t.Errorf("double points: %v", got)
	}
	// and they count once under another era's points
	s := &psSeason{season: 2014, races: []psRace{finale}}
	tally := s.tally(pointsSystems[1])
	for d, want := range map[string]float64{"1": 10, "7": 2, "8": 1, "9": 0} {
		if p := tally[d].scores[19]; p != want {
			t.Errorf("double points under 2003-09: %s scored %v, want %v", d, p, want)
		}
	}
}

func TestPointsTables(t *testing.T) {
	one, two := 1, 2
	s := &psSeason{season: 1984, rules: "Only the best 11 results counted.", races: []psRace{
		psRun(1, "1984-01", [3]any{"a", 1, 9}, [3]any{"b", 2, 6}),
		psRun(2, "1984-02", [3]any{"b", 1, 9}, [3]any{"a", 2, 6}),
		psRun(6, "1984-06", [3]any{"b", 1, 4.5}, [3]any{"a", 2, 3}),
	}, official: map[string]*psOfficial{
		"a": {position: &one, points: 99, gross: 99, byRound: map[int]float64{1: 9, 2: 15, 6: 99}},
		"b": {position: &two, points: 19.5, gross: 19.5, byRound: map[int]float64{1: 6, 2: 15, 6: 19.5}}}}
	// its own era: as published, never re-scored
	own := s.table(pointsSystems[3])
	if !own.Own || own.Entries[0].Driver.ID != "a" || own.Entries[0].Points != 99 || own.Counting != "best 11 of 3" || own.Gaps[2] != 79.5 {
		t.Errorf("own era: %+v", own)
	}
	// today: the race stopped under half distance pays 13-10
	now := s.table(pointsSystems[0])
	if now.Entries[0].Driver.ID != "b" || now.Entries[0].Points != 18+25+13 || now.Entries[1].Points != 25+18+10 || now.Rival != "a" || now.Gaps[0] != -7 {
		t.Errorf("today: %+v", now)
	}
	// 2003-09: half points stay half
	if o := s.table(pointsSystems[1]); o.Entries[0].Points != 8+10+5 {
		t.Errorf("2003: %+v", o)
	}
	// 1950-59: the best two of three and a point for the fastest lap
	s.races[0].fastest = []string{"a"}
	if o := s.table(pointsSystems[4]); o.Counting != "best 2 of 3" || o.Entries[0].Points != 15 || o.Entries[1].Points != 14 || o.Entries[1].Gross != 14+4 && o.Entries[0].Gross != 14+4 {
		t.Errorf("1950: %+v", o)
	}
}

// A shared car's points were split until 1957 and scored for nobody from 1958; an excluded driver has no position.
func TestPointsSharedAndExcluded(t *testing.T) {
	one := 1
	s := &psSeason{season: 1956, races: []psRace{psRun(1, "1956-01", [3]any{"x", 1, 4}, [3]any{"y", 1, 4}, [3]any{"z", 2, 6})},
		official: map[string]*psOfficial{"z": {position: &one}, "x": {}}}
	today := s.table(pointsSystems[0])
	if today.Entries[0].Driver.ID != "z" || today.Entries[1].Points != 0 {
		t.Errorf("shared car: %+v", today.Entries)
	}
	if last := today.Entries[2]; last.Driver.ID != "x" || last.Position != nil {
		t.Errorf("excluded: %+v", last)
	}
}

func TestOwnCounting(t *testing.T) {
	for text, want := range map[string]string{"Every result counted.": "every race", "Only the best 11 results counted.": "best 11 of 15",
		"The best 4 results of rounds 1-7 and the best 4 of the remaining rounds counted.": "best 4 of 7 + 4 of 8"} {
		if got := ownCounting(text, 15); got != want {
			t.Errorf("%q: %q, want %q", text, got, want)
		}
	}
}
