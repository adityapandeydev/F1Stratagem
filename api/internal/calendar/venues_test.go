package calendar

import "testing"

func TestClimateLimits(t *testing.T) {
	cases := []struct {
		w    ClimateWeekend
		want string
		why  int
	}{
		{ClimateWeekend{Cold: 0.29}, "ok", 0},
		{ClimateWeekend{Cold: 0.30}, "blocked", 1},
		{ClimateWeekend{Heat: 0.50}, "warn", 1},
		{ClimateWeekend{Heat: 0.49, ExtremeHeat: 0.30}, "warn", 1},
		{ClimateWeekend{Cold: 0.4, Heat: 0.6}, "blocked", 2},
	}
	for _, c := range cases {
		c.w.setStatus()
		if c.w.Status != c.want || len(c.w.Why) != c.why {
			t.Errorf("%+v: got %s %v, want %s with %d reasons", c.w, c.w.Status, c.w.Why, c.want, c.why)
		}
	}
}
