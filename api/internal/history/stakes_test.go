package history

import "testing"

func TestWeekendStakes(t *testing.T) {
	out := titleRow("sch", 0, 78, 5)
	out.Position = nil
	got := weekendStakes([]Standing{titleRow("ant", 1, 198, 5), titleRow("ver", 2, 187, 4), out})
	if len(got) != 2 || got[0].ID != "ant" || got[1].Points != 187 || got[1].Position != 2 {
		t.Errorf("the drivers with a place, in order: %+v", got)
	}
	if len(weekendStakes(nil)) != 0 {
		t.Error("before the first race there is nothing to change")
	}
}

func TestStakesAfterTheSprint(t *testing.T) {
	before := []DriverStakes{{ID: "ant", Position: 1, Points: 198, Team: "Mercedes"}, {ID: "ver", Position: 2, Points: 192, Team: "Red Bull"}, {ID: "nor", Position: 3, Points: 190, Team: "McLaren"}}
	got := afterSprint(before, []sprintResult{{ID: "nor", Team: "McLaren", Points: 8}, {ID: "ver", Team: "Racing Bulls", Points: 7}, {ID: "new", Name: "A New", Team: "Audi", Code: "NEW"}, {ID: "ant", Team: "Mercedes"}})
	order := ""
	for i, d := range got {
		if order += d.ID + " "; d.Position != i+1 {
			t.Errorf("%s in place %d, want %d", d.ID, d.Position, i+1)
		}
	}
	// ant and nor have 198 each: ant was ahead
	if order != "ver ant nor new " || got[0].Points != 199 || got[0].Team != "Racing Bulls" || got[2].Points != 198 || got[3].Points != 0 || got[3].Code != "NEW" {
		t.Errorf("the points with the sprint's: %+v", got)
	}
}
