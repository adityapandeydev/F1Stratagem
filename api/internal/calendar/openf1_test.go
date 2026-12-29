package calendar

import (
	"testing"
	"time"
)

func TestOpenF1Weekends(t *testing.T) {
	at := func(s string) time.Time {
		v, err := time.Parse(time.RFC3339, s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	meetings := []openF1Meeting{{1, "Pre-Season Testing"}, {3, "Las Vegas Grand Prix"}, {2, "Australian Grand Prix"}, {4, "Mexican Grand Prix"}}
	sessions := []openF1Session{
		{Meeting: 1, Circuit: 63, Name: "Day 1", Start: at("2027-02-24T04:00:00Z"), Offset: "04:00:00"},
		// Melbourne's clocks go back in the night to the race day, whose offset OpenF1 has for all three days
		{Meeting: 2, Circuit: 10, Name: "Race", Start: at("2027-04-04T05:00:00Z"), Offset: "10:00:00"},
		{Meeting: 2, Circuit: 10, Name: "Practice 1", Start: at("2027-04-02T02:30:00Z"), Offset: "10:00:00"},
		{Meeting: 2, Circuit: 10, Name: "Qualifying", Start: at("2027-04-03T06:00:00Z"), Offset: "10:00:00"},
		{Meeting: 3, Circuit: 152, Name: "Race", Start: at("2027-11-21T04:00:00Z"), Offset: "-08:00:00"},
		{Meeting: 4, Circuit: 65, Name: "Race", Start: at("2027-10-31T20:00:00Z"), Offset: "-06:00:00"},
	}
	zones := map[string]string{"albert_park": "Australia/Melbourne", "vegas": "America/Los_Angeles", "rodriguez": "America/Mexico_City"}
	got, err := openF1Weekends(meetings, sessions, zones)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 {
		t.Fatalf("%d weekends, want 3 (testing left out)", len(got))
	}
	for i, want := range []struct{ name, circuit, date string }{{"Australian Grand Prix", "albert_park", "2027-04-04"},
		{"Mexico City Grand Prix", "rodriguez", "2027-10-31"}, {"Las Vegas Grand Prix", "vegas", "2027-11-21"}} {
		w := got[i]
		if w.Round != i+1 || w.Name != want.name || w.CircuitID != want.circuit || w.RaceDate.Format(time.DateOnly) != want.date {
			t.Errorf("round %d: got %+v want %+v", i+1, w, want)
		}
	}
	for i, want := range []string{"2027-04-02T01:30:00Z", "2027-04-03T05:00:00Z", "2027-04-04T05:00:00Z"} {
		if s := got[0].Sessions[i]; !s.StartUTC.Equal(at(want)) {
			t.Errorf("Melbourne %s: got %s want %s", s.Name, s.StartUTC, want)
		}
	}
	if _, err := openF1Weekends(meetings, sessions, map[string]string{}); err == nil {
		t.Error("a circuit without a time zone must be an error")
	}
}
