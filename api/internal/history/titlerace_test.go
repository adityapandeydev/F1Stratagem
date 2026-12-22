package history

import "testing"

func titleRow(id string, position int, points float64, wins int) Standing {
	return Standing{ID: id, Position: &position, Points: points, Wins: wins}
}

func TestTitleRace(t *testing.T) {
	names := func(r *TitleRace) (out string) {
		for _, c := range r.CanWin {
			out += c.ID
		}
		return out
	}
	table := []Standing{titleRow("a", 1, 100, 4), titleRow("b", 2, 75, 3), titleRow("c", 3, 75, 2), titleRow("d", 4, 74, 9), {ID: "out", Points: 99}}
	if got := names(titleRace(table, 1, 0, 25)); got != "ab" {
		t.Errorf("one race left: %s, want ab (c loses on wins, d on points)", got)
	}
	if got := names(titleRace(table, 0, 0, 0)); got != "a" {
		t.Errorf("season over: %s", got)
	}
	if titleRace(nil, 3, 0, 75) != nil {
		t.Error("no championship, no title race")
	}
}

func TestPointsLeft(t *testing.T) {
	rounds := []ProgressionRound{{Drivers: []Standing{titleRow("a", 1, 25, 1)}, Constructors: []Standing{titleRow("t", 1, 43, 1)}}}
	titleRaces(2014, rounds, []ComingRace{{}, {}})
	if d, c := rounds[0].TitleDrivers, rounds[0].TitleConstructors; d.Points != 75 || c.Points != 129 || d.Races != 2 {
		t.Errorf("the 2014 finale counted double: %v %v", d, c)
	}
	titleRaces(2022, rounds, []ComingRace{{Sprint: true}, {}})
	if d := rounds[0].TitleDrivers; d.Points != 60 || d.Sprints != 1 {
		t.Errorf("2022: %+v", d)
	}
	rounds[0].TitleDrivers = nil
	if titleRaces(1990, rounds, nil); rounds[0].TitleDrivers != nil {
		t.Error("before 1991 not every race counted")
	}
}
