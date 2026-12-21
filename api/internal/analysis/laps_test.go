package analysis

import (
	"testing"

	"github.com/aditya/f1stratagem/api/internal/history"
)

func resultRow(id, text string, place, laps int, ms int64) history.ResultRow {
	return history.ResultRow{Position: &place, PositionText: text, Driver: history.Driver{ID: id}, Laps: &laps, TimeMS: &ms}
}

// a is first across the line and disqualified, c is a lap down, d retired on lap 1.
func TestFinishingOrder(t *testing.T) {
	pos := func(p int) *int { return &p }
	laps := func() LapsResponse {
		out := LapsResponse{Drivers: []LapsDriver{{ID: "d"}, {ID: "c"}, {ID: "a"}, {ID: "b"}}}
		c := &out.Columns
		for _, x := range []struct {
			id       string
			lap, pos int
		}{{"a", 1, 1}, {"a", 2, 1}, {"b", 1, 3}, {"b", 2, 2}, {"c", 1, 2}, {"d", 1, 4}} {
			c.Driver, c.Lap, c.Position = append(c.Driver, x.id), append(c.Lap, x.lap), append(c.Position, pos(x.pos))
		}
		return out
	}
	order := func(out LapsResponse) string {
		s := ""
		for _, d := range out.Drivers {
			s += d.ID
		}
		return s
	}
	road := laps()
	finishingOrder(&road, nil)
	if order(road) != "abcd" || road.Drivers[0].Place != nil || road.Drivers[1].BehindS != nil {
		t.Errorf("without a result: %+v", road.Drivers)
	}
	out := laps()
	finishingOrder(&out, []history.ResultRow{resultRow("b", "1", 1, 2, 100_000), resultRow("c", "2", 2, 1, 101_500), resultRow("d", "R", 3, 1, 0), resultRow("a", "D", 4, 2, 99_000)})
	if order(out) != "bcda" || *out.Drivers[0].Place != 1 || *out.Drivers[0].BehindS != 0 {
		t.Errorf("with a result: %+v", out.Drivers)
	}
	if out.Drivers[1].BehindS != nil {
		t.Error("a car a lap down has no time behind the winner")
	}
}

func TestDisqualifiedBest(t *testing.T) {
	drivers := []FastLapDriver{{Driver: LapDriver{ID: "a"}, Best: &FastLap{TimeS: 90}}, {Driver: LapDriver{ID: "b"}, Best: &FastLap{TimeS: 91}}, {Driver: LapDriver{ID: "c"}}}
	if got := disqualifiedBest(drivers, []history.ResultRow{resultRow("a", "1", 1, 2, 0), resultRow("b", "D", 2, 2, 0)}); got != nil {
		t.Errorf("the quickest was not disqualified: %+v", got)
	}
	got := disqualifiedBest(drivers, []history.ResultRow{resultRow("b", "1", 1, 2, 0), resultRow("a", "D", 2, 2, 0)})
	if got == nil || got.Driver.ID != "a" || got.Official.ID != "b" || got.OfficialS != 91 {
		t.Errorf("%+v", got)
	}
}
