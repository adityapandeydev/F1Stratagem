package history

import "testing"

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
