package history

import (
	"slices"
	"testing"
	"time"
)

func TestYearsAndDays(t *testing.T) {
	day := func(s string) time.Time { d, _ := time.Parse(time.DateOnly, s); return d }
	for _, c := range []struct {
		from, to    string
		years, days int
	}{
		// the youngest starter and winner, as they are told everywhere
		{"1997-09-30", "2015-03-15", 17, 166},
		{"1997-09-30", "2016-05-15", 18, 228},
		{"2000-02-29", "2001-02-28", 0, 365},
		{"1990-05-01", "2010-05-01", 20, 0},
	} {
		if y, d := yearsAndDays(day(c.from), day(c.to)); y != c.years || d != c.days {
			t.Errorf("%s to %s: %d years %d days, want %d and %d", c.from, c.to, y, d, c.years, c.days)
		}
	}
}

func TestQuickestLineStaysWithACareer(t *testing.T) {
	long := RecordCareer{Starts: []int{1, 4, 6, 9}, All: 20}
	short := RecordCareer{Starts: []int{1, 3, 6}, All: 7}
	best, marks := quickestLine([]RecordCareer{long, short})
	if !slices.Equal(best, []int{0, 1, 1, 0}) {
		t.Errorf("the quickest are %v", best)
	}
	if len(marks) != 0 {
		t.Errorf("no round number is reached, got %v", marks)
	}
}

func TestRecordNewsPutsTheNewestFirst(t *testing.T) {
	record := func(id, person, event string, season int, from string, steps int) Record {
		r := Record{ID: id, Holder: RecordPlace{Person: RecordPerson{ID: person}, Event: Event{EventKey: event, Season: season}}, Reigns: []RecordReign{{Person: RecordPerson{ID: "before"}}, {From: Event{EventKey: from}, Steps: make([][2]float64, steps)}}}
		return r
	}
	got := recordNewsOf([]Record{
		record("extended", "a", "2026-20", 2026, "2025-01", 2),
		record("new", "b", "2026-20", 2026, "2026-20", 1),
		record("older", "c", "2026-19", 2026, "2026-19", 1),
		record("last year", "d", "2025-19", 2025, "2025-19", 1),
		record("same name", "b", "2026-18", 2026, "2026-18", 1),
	}, 2026, &RecordNews{What: "close", Record: "near"})
	var ids []string
	for _, n := range got {
		ids = append(ids, n.Record+" "+n.What)
	}
	if want := []string{"new new", "extended extended", "older new", "near close"}; !slices.Equal(ids, want) {
		t.Errorf("got %v, want %v", ids, want)
	}
}
