package analysis

import (
	"testing"

	"github.com/aditya/f1stratagem/api/internal/history"
)

func num(n int) *int        { return &n }
func text(s string) *string { return &s }

func TestCarStops(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	p := func(id string, lane, loss *float64, long bool) PitStop {
		return PitStop{Driver: LapDriver{ID: id}, PitLaneS: lane, LossS: loss, Long: long}
	}
	one := 1
	stops := []PitStop{p("a", f(29), f(20), false), p("a", f(31), nil, false), p("a", f(44), f(70), true), p("x", f(30), nil, false)}
	got := carStops([]CarStops{{Driver: LapDriver{ID: "a"}, Finish: &one}, {Driver: LapDriver{ID: "b"}}}, stops)
	if len(got) != 3 || got[0].Stops != 3 || got[0].Measured != 2 || *got[0].LossS != 90 || got[1].Stops != 0 || got[1].LossS != nil || got[2].Driver.ID != "x" || got[2].Finish != nil {
		t.Fatalf("%+v", got)
	}
	if m := middleStop(stops); m == nil || *m != 30 {
		t.Fatalf("middle %v", m)
	}
}

func TestPassTally(t *testing.T) {
	p := func(lap, place int) RacePass { return RacePass{Lap: lap, Position: place} }
	got := passTally([]RacePass{p(3, 9), p(20, 1), p(22, 11), p(29, 4), p(30, 12)}, []Neutralisation{{Kind: "sc", FromLap: num(8), ToLap: num(10)}, {Kind: "red"}}, 40, 10)
	if *got.Busiest != (PassSpan{20, 29, 3}) || got.Window != 10 {
		t.Errorf("busiest %+v", got.Busiest)
	}
	// laps 4 to 7 and 11 to 19 are free of passes; the safety car between them is not counted; 31 to 40 is longer
	if *got.Quiet != (PassSpan{31, 40, 0}) {
		t.Errorf("quiet %+v", got.Quiet)
	}
	if got.Points != 3 || len(got.Lead) != 1 || got.Lead[0] != 20 {
		t.Errorf("points %d, lead %v", got.Points, got.Lead)
	}
	if s := passTally([]RacePass{p(19, 2)}, nil, 20, 8); *s.Busiest != (PassSpan{16, 20, 1}) || *s.Quiet != (PassSpan{2, 18, 0}) {
		t.Errorf("a sprint: %+v %+v", s.Busiest, s.Quiet)
	}
	if s := passTally(nil, nil, 1, 10); s.Busiest != nil || s.Quiet != nil {
		t.Errorf("one lap: %+v", s)
	}
}

func TestStopTiming(t *testing.T) {
	s := func(id string, stop, lap int, condition string) PitStop {
		return PitStop{Driver: LapDriver{ID: id}, Stop: stop, Lap: lap, Condition: condition}
	}
	got := stopTiming([]PitStop{s("a", 1, 5, "green"), s("b", 1, 20, "green"), s("c", 1, 21, "green"), s("d", 1, 21, "sc"), s("e", 1, 22, "sc"), s("a", 2, 22, "sc"), s("f", 1, 40, "vsc")})
	if got.Cars != 6 || got.Least != 1 || got.Most != 2 || got.First.Driver.ID != "a" || got.First.Also != 0 || got.Longest.Lap != 40 {
		t.Errorf("%+v", got)
	}
	if len(got.Neutral) != 2 || got.Neutral[0] != (StopsMade{"sc", 3, 21, 22}) {
		t.Errorf("neutral %+v", got.Neutral)
	}
	// five of the six first stops: laps 5 to 22 is shorter than 20 to 40
	if r := got.Rounds[0]; r.Cars != 6 || *r.FromLap != 5 || *r.ToLap != 22 {
		t.Errorf("first stops %d: %d to %d", r.Cars, *r.FromLap, *r.ToLap)
	}
	if r := got.Rounds[1]; r.Cars != 1 || r.FromLap != nil {
		t.Errorf("second stops %+v", r)
	}
}

func TestRacePlans(t *testing.T) {
	car := func(code string, finish, grid int, cause *string) RaceEventDriver {
		return RaceEventDriver{Driver: LapDriver{Code: code}, Finish: num(finish), Grid: num(grid), Cause: cause}
	}
	m, h := text("MEDIUM"), text("HARD")
	runs := []stintRun{{"AAA", h, 30}, {"AAA", m, 20}, {"BBB", m, 20}, {"BBB", h, 30}, {"CCC", m, 22}, {"CCC", h, 28}, {"DDD", m, 24}, {"DDD", h, 26}, {"EEE", m, 2}, {"EEE", h, 1}}
	got := racePlans(runs, []RaceEventDriver{car("AAA", 1, 2, nil), car("BBB", 2, 5, nil), car("CCC", 3, 3, nil), car("DDD", 4, 6, nil), car("EEE", 5, 1, text("Engine"))}, 5)
	if len(got.Plans) != 2 || got.Cars != 5 || *got.Winner != 1 || *got.Gained != 0 {
		t.Fatalf("%+v", got)
	}
	p := got.Plans[0]
	if len(p.Cars) != 4 || p.Finished != 3 || p.Stops != 1 || *p.Best != 2 || *p.Gained != 2 || p.Stints[0].Laps != 22 || p.Stints[1].Laps != 28 {
		t.Errorf("the usual plan %+v", p)
	}
}

func TestSummaryPole(t *testing.T) {
	row := func(place int, id, q3 string) history.QualifyingRow {
		return history.QualifyingRow{Position: num(place), Driver: history.Driver{ID: id, Code: text(id)}, Q3: text(q3)}
	}
	rows := []history.QualifyingRow{row(1, "a", "1:15.372"), row(2, "b", "1:15.398"), row(3, "c", "")}
	who := func(code, id string, _ *history.QualifyingRow) LapDriver { return LapDriver{ID: id} }
	p := summaryPole(rows, "a", who)
	if p.Kind != "pole" || *p.Lines[0].Value != 75.372 || *p.Lines[1].Value < .0259 || *p.Lines[1].Value > .0261 || p.Lines[2].Value != nil {
		t.Errorf("%+v", p)
	}
	if p = summaryPole(rows, "b", who); p.Kind != "started first" || p.Lines[0].Driver.ID != "b" || *p.Lines[0].Place != 2 || *p.Lines[1].Value != 75.372 {
		t.Errorf("moved back: %+v", p)
	}
}

func TestStartGains(t *testing.T) {
	car := func(code string, grid, lap1 int) RaceEventDriver {
		return RaceEventDriver{Driver: LapDriver{Code: code}, Grid: num(grid), Lap1: num(lap1)}
	}
	got := startGains([]RaceEventDriver{car("A", 1, 1), car("B", 2, 4), car("C", 5, 2), car("D", 4, 5), {Driver: LapDriver{Code: "E"}, PitLaneStart: true, Lap1: num(3)}}, 6)
	order := ""
	for _, g := range got {
		order += g.Driver.Code
	}
	if order != "CEDB" || got[0].Gained != 3 || got[3].Gained != -2 {
		t.Errorf("%s %+v", order, got)
	}
}

func TestWithdrew(t *testing.T) {
	w, r, none, some := "W", "R", 0, 4
	for _, c := range []struct {
		d    RaceEventDriver
		want bool
	}{{RaceEventDriver{PositionText: &w, Laps: &none}, true}, {RaceEventDriver{PositionText: &w}, true},
		{RaceEventDriver{PositionText: &w, Laps: &some}, false}, {RaceEventDriver{PositionText: &r, Laps: &none}, false}, {RaceEventDriver{}, false}} {
		if withdrew(c.d) != c.want {
			t.Errorf("%+v: want %v", c.d, c.want)
		}
	}
}
