package analysis

import "testing"

func TestCountNeutral(t *testing.T) {
	n := func(kinds ...string) CircuitRace {
		r := CircuitRace{Measured: true}
		for _, k := range kinds {
			r.Neutral = append(r.Neutral, Neutralisation{Kind: k})
		}
		return r
	}
	circuits := []CircuitNeutral{{History: []CircuitRace{n("sc", "sc", "red"), n(), n("vsc"), {}}}, {History: []CircuitRace{n()}}}
	all := countNeutral(circuits)
	if c := circuits[0]; c.Races != 3 || c.SC != 1 || c.VSC != 1 || c.Red != 1 || c.Any != 2 || c.Share != 2.0/3 {
		t.Errorf("a kind counts once per race: %+v", c)
	}
	if all.Races != 4 || all.Any != (NeutralShare{2, .5}) || all.SC != (NeutralShare{1, .25}) {
		t.Errorf("totals %+v", all)
	}
}

func TestBrokenParts(t *testing.T) {
	got := brokenParts(map[string]int{"Engine": 5, "Gearbox": 4, "Brakes": 4, "Wheel": 3, "Battery": 2, "Clutch": 1, "Turbo": 1})
	if len(got) != brokeListed+1 || got[0].Name != "Engine" || got[1].Name != "Brakes" {
		t.Fatalf("order: %+v", got)
	}
	if last := got[len(got)-1]; last.Name != "Others" || last.Cars != 2 || len(last.Parts) != 2 {
		t.Errorf("others: %+v", last)
	}
	// one part over the limit stays named: "Others" with a single part in it says less
	if got := brokenParts(map[string]int{"A": 6, "B": 5, "C": 4, "D": 3, "E": 2, "F": 1}); got[5].Name != "F" {
		t.Errorf("six parts: %+v", got)
	}
}

func TestCrewLosses(t *testing.T) {
	v := func(x float64) *float64 { return &x }
	stop := func(team string, loss *float64) PitStop {
		return PitStop{Driver: LapDriver{Code: team, Team: TeamRef{Name: team}}, Condition: "green", LossS: loss}
	}
	long, penalty, sc := stop("A", v(40)), stop("A", v(30)), stop("A", v(10))
	long.Long, penalty.Penalty, sc.Condition = true, true, "sc"
	got := crewLosses([]PitStop{stop("A", v(23)), long, penalty, sc, stop("A", nil), stop("A", v(22)), stop("B", v(21))})
	if got.Long != 1 || got.Penalties != 1 || got.Neutral != 1 || got.Unmeasured != 1 {
		t.Errorf("left out: %+v", got)
	}
	if len(got.Teams) != 2 || got.Teams[0].Team.Name != "B" || got.Teams[1].LossS != 22.5 || got.Teams[1].MoreS != 1.5 || got.Teams[1].Stops[0].LossS != 22 {
		t.Errorf("crews: %+v", got.Teams)
	}
}

func TestPassLeaders(t *testing.T) {
	d := func(code string, races, made, lost int) SeasonEventsDriver {
		return SeasonEventsDriver{Driver: LapDriver{Code: code}, Races: races, PassesMade: made, PassesLost: lost}
	}
	l := passLeaders([]SeasonEventsDriver{d("AAA", 20, 60, 50), d("BBB", 20, 40, 10), d("CCC", 18, 41, 10), d("DDD", 3, 1, 0), d("EEE", 19, 5, 10)}, 20)
	if l.Net.Driver.Code != "CCC" || l.Made.Driver.Code != "AAA" || l.PerRace != 3 {
		t.Errorf("net %s, made %s, %v a race", l.Net.Driver.Code, l.Made.Driver.Code, l.PerRace)
	}
	if l.Hardest == nil || l.Hardest.Driver.Code != "BBB" {
		t.Errorf("hardest to pass: %+v, the driver of three races is left out and a tie goes to more races", l.Hardest)
	}
	if passLeaders(nil, 5) != nil {
		t.Error("no drivers, no leaders")
	}
}
