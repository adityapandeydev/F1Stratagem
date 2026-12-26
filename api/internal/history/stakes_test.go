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
