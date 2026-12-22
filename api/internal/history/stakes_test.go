package history

import "testing"

func TestWeekendStakes(t *testing.T) {
	table := []Standing{titleRow("ant", 1, 198, 5), titleRow("ver", 2, 187, 4), titleRow("rus", 3, 170, 1), titleRow("alb", 4, 20, 0)}
	got := weekendStakes(table, 25, 275, false)
	if !got[1].CanLead || got[2].CanLead || got[3].CanLead {
		t.Errorf("who can lead: %+v", got)
	}
	// 187 + 25 = 212: the leader on 198 passes that with second (216) and third (213), not with fourth (210)
	if c := *got[1].IfWins; len(c) != 1 || c[0].ID != "ant" || c[0].Place != 4 {
		t.Errorf("if ver wins: %+v", c)
	}
	if c := *got[0].IfWins; len(c) != 0 {
		t.Errorf("the leader winning needs nothing: %+v", c)
	}
	if got[2].IfWins != nil || got[0].CanDecide {
		t.Errorf("no way to lead, no title yet: %+v", got)
	}
	if last := weekendStakes(table, 25, 0, false); !last[0].CanDecide || !last[1].CanDecide || last[2].CanDecide {
		t.Errorf("the last race: %+v", last)
	}
	if s := weekendStakes(table, 33, 275, true); s[1].IfWins != nil || !s[2].CanLead {
		t.Errorf("a sprint weekend: %+v", s)
	}
	if len(weekendStakes(nil, 25, 0, false)) != 0 {
		t.Error("before the first race there is nothing to change")
	}
}
