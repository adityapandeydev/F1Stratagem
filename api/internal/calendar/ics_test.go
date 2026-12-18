package calendar

import (
	"strings"
	"testing"
	"time"
)

func TestICS(t *testing.T) {
	at := func(s string) time.Time {
		v, err := time.Parse(time.RFC3339, s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	one := 1
	miami := Circuit{ID: "miami", Name: "Miami; International, Autodrome", Locality: "Miami", Country: "USA"}
	s := SeasonCalendar{Season: 2027, Rounds: 3, Weekends: []Weekend{
		{Name: "Miami Grand Prix", Round: &one, Circuit: miami, Date: "2027-05-02", Status: "upcoming", Sessions: []Session{
			{"Practice 1", at("2027-04-30T16:00:00Z")}, {"Sprint Qualifying", at("2027-04-30T20:30:00Z")}, {"Sprint", at("2027-05-01T16:00:00Z")},
			{"Qualifying", at("2027-05-01T20:00:00Z")}, {"Race", at("2027-05-02T20:00:00Z")}}},
		{Name: "Bahrain Grand Prix", Circuit: Circuit{ID: "bahrain"}, Date: "2027-04-12", Status: Cancelled,
			Sessions: []Session{{"Race", at("2027-04-12T15:00:00Z")}}},
		{Name: "São Paulo Grand Prix", Circuit: Circuit{ID: "interlagos", Name: "Autódromo José Carlos Pace", Locality: "São Paulo", Country: "Brazil"}, Date: "2027-11-07", Status: "upcoming"},
		{Name: "Second Miami Grand Prix", Circuit: miami, Date: "2027-11-30", Status: "upcoming", Sessions: []Session{{"Race", at("2027-11-30T23:30:00Z")}}},
	}}
	for choice, want := range map[string]int{"all": 7, "qualifying": 6, "race": 3} {
		out := ics([]SeasonCalendar{s}, choice, at("2027-01-01T00:00:00Z"))
		if got := strings.Count(out, "BEGIN:VEVENT"); got != want || strings.Count(out, "END:VEVENT") != want {
			t.Errorf("%s: %d entries, want %d", choice, got, want)
		}
		ids := map[string]bool{}
		for _, l := range strings.Split(strings.TrimSuffix(out, "\r\n"), "\r\n") {
			if len(l) > 75 {
				t.Errorf("%s: line of %d bytes: %q", choice, len(l), l)
			}
			if strings.ContainsAny(l, "\r\n") {
				t.Errorf("bare line end in %q", l)
			}
			if strings.HasPrefix(l, "UID:") {
				if ids[l] {
					t.Errorf("%s twice", l)
				}
				ids[l] = true
			}
		}
		whole := strings.ReplaceAll(out, "\r\n ", "") // unfolded
		for _, part := range []string{"UID:2027-miami-race@f1stratagem\r\n", "UID:2027-miami-2-race@f1stratagem\r\n",
			"DTSTART:20270502T200000Z\r\nDTEND:20270502T220000Z\r\n", "DTEND:20271201T013000Z\r\n",
			`LOCATION:Miami\; International\, Autodrome\, Miami\, USA`, `DESCRIPTION:Miami Grand Prix\, round 1 of 3`,
			"DTSTART;VALUE=DATE:20271107\r\nDTEND;VALUE=DATE:20271108\r\nSUMMARY:Race · São Paulo\r\n"} {
			if !strings.Contains(whole, part) {
				t.Errorf("%s: %q is missing", choice, part)
			}
		}
		if strings.Contains(out, "bahrain") {
			t.Errorf("%s: a cancelled weekend has an entry", choice)
		}
	}
}
