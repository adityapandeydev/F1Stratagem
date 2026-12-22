package history

import "testing"

func TestCircuitFacts(t *testing.T) {
	who := func(id string) Achiever { return Achiever{Driver: Driver{ID: id}} }
	pole := who("a")
	races := []CircuitRace{{Winners: []Achiever{who("b"), who("a")}, Pole: &pole}, {Winners: []Achiever{who("b")}, Pole: &pole}, {Winners: []Achiever{who("a")}}}
	if known, won := poleWins(races); known != 2 || won != 1 {
		t.Fatalf("won from pole: %d of %d", won, known)
	}
	km := func(v float64) *float64 { return &v }
	spans := []LayoutSpan{{LayoutID: "one", LengthKm: km(4)}, {LayoutID: "two", LengthKm: km(5.5)}, {LayoutID: "three"}}
	if d := longer(spans, "one", "two"); d == nil || *d != 1.5 {
		t.Fatalf("longer: %v", d)
	}
	if longer(spans, "one", "three") != nil {
		t.Fatal("a length that is not known")
	}
}

func TestCircuitWinners(t *testing.T) {
	win := func(driver, team string) Achiever {
		return Achiever{Driver: Driver{ID: driver, GivenName: driver, FamilyName: "X"}, Constructor: Ref{ID: team, Name: team}}
	}
	race := func(key string, season int, w ...Achiever) CircuitRace {
		return CircuitRace{EventKey: key, Season: season, Winners: w}
	}
	// the newest first; the 1957 win was shared by two drivers of one team
	drivers, teams := circuitWinners([]CircuitRace{race("c", 1960, win("moss", "lotus")), race("b", 1958, win("collins", "ferrari")), race("a", 1957, win("brooks", "vanwall"), win("moss", "vanwall"))})
	if len(drivers) != 3 || drivers[0].ID != "moss" || len(drivers[0].Wins) != 2 || drivers[0].Wins[0].Season != 1957 || drivers[0].Wins[0].Team.ID != "vanwall" {
		t.Errorf("drivers %+v", drivers)
	}
	if drivers[1].ID != "collins" {
		t.Errorf("a tie goes to the latest winner: %+v", drivers[1])
	}
	if len(teams) != 3 || teams[0].ID != "lotus" || len(teams[2].Wins) != 1 {
		t.Errorf("a shared win counts once for the team: %+v", teams)
	}
}
