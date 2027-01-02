package analysis

import "testing"

func TestLuckTitleSide(t *testing.T) {
	var side LuckTitleSide
	massa, hamilton := LuckTitleName{ID: "massa", Name: "Felipe Massa"}, LuckTitleName{ID: "hamilton", Name: "Lewis Hamilton"}
	side.add("hamilton", 1, LuckTitleShare{ID: "massa", Share: 1}, massa)
	side.add("hamilton", 1, LuckTitleShare{ID: "hamilton"}, hamilton)
	side.add("hamilton", 4, LuckTitleShare{ID: "hamilton", Share: .9}, hamilton)
	if len(side.Sets) != 2 || len(side.Sets[0].Shares) != 1 || side.Sets[1].Undone != 4 {
		t.Errorf("sets %+v", side.Sets)
	}
	// the real champion is named even when the title is never won again
	if len(side.People) != 2 || side.Champion != "hamilton" {
		t.Errorf("people %+v", side.People)
	}
}
