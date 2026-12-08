package calendar

import (
	"slices"
	"testing"
)

func ip(n int) *int { return &n }

func noneSealed(string) bool { return false }

func TestStatuses(t *testing.T) {
	today := day("2026-12-08")
	sealedSet := func(k string) bool { return k == "2026-21" || k == "2026-22" || k == "2026-23" }
	rows := []row{
		{Round: ip(1), RaceDate: day("2026-03-08"), OnSchedule: true},  // ran
		{Round: nil, RaceDate: day("2026-04-12"), OnSchedule: false},   // dropped, date passed
		{Round: ip(16), RaceDate: day("2026-10-04"), OnSchedule: true}, // added, ran
		{Round: ip(21), RaceDate: day("2026-11-21"), OnSchedule: true}, // sealed, ran
		{Round: ip(23), RaceDate: day("2026-12-06"), OnSchedule: true}, // sealed, ran (no results ever served)
	}
	results := map[string]bool{"2026-01": true, "2026-16": true}
	got := statuses(2026, rows, results, sealedSet, today)
	want := []string{Run, Cancelled, Run, Run, Run}
	if !slices.Equal(got, want) {
		t.Fatalf("2026: got %v want %v", got, want)
	}

	// results not downloaded yet (a weekend or two behind) never cancel a race on the
	// schedule; a later race's results do, and so do 30 days
	rows = []row{
		{Round: ip(1), RaceDate: day("2027-03-07"), OnSchedule: true},
		{Round: ip(2), RaceDate: day("2027-03-14"), OnSchedule: true},
		{Round: ip(3), RaceDate: day("2027-03-21"), OnSchedule: true},
		{Round: ip(4), RaceDate: day("2027-05-02"), OnSchedule: true},
	}
	got = statuses(2027, rows, map[string]bool{"2027-01": true, "2027-03": true}, noneSealed, day("2027-04-01"))
	if want := []string{Run, Cancelled, Run, Upcoming}; !slices.Equal(got, want) {
		t.Fatalf("later results: got %v want %v", got, want)
	}
	got = statuses(2027, rows, map[string]bool{"2027-01": true}, noneSealed, day("2027-03-25"))
	if want := []string{Run, Upcoming, Upcoming, Upcoming}; !slices.Equal(got, want) {
		t.Fatalf("download lag: got %v want %v", got, want)
	}
	got = statuses(2027, rows, map[string]bool{"2027-01": true}, noneSealed, day("2027-04-15"))
	if want := []string{Run, Cancelled, Upcoming, Upcoming}; !slices.Equal(got, want) {
		t.Fatalf("30 days: got %v want %v", got, want)
	}
	// a sealed round is never cancelled before its date either
	got = statuses(2026, []row{{Round: ip(22), RaceDate: day("2026-11-29"), OnSchedule: true},
		{Round: ip(24), RaceDate: day("2026-12-13"), OnSchedule: true}}, map[string]bool{"2026-24": true}, sealedSet, day("2026-11-28"))
	if want := []string{Upcoming, Run}; !slices.Equal(got, want) {
		t.Fatalf("sealed: got %v want %v", got, want)
	}
}

func TestMatch(t *testing.T) {
	have := []stored{
		{ID: 1, Round: ip(4), CircuitID: "silverstone", RaceDate: day("2020-08-02")},
		{ID: 2, Round: ip(5), CircuitID: "silverstone", RaceDate: day("2020-08-09")},
		{ID: 3, Round: ip(6), CircuitID: "catalunya", RaceDate: day("2020-08-16")},
		{ID: 4, Round: ip(7), CircuitID: "spa", RaceDate: day("2020-08-30")},
		{ID: 5, Round: ip(8), CircuitID: "monza", RaceDate: day("2020-09-06")},
	}
	sched := []weekend{
		{Round: 4, CircuitID: "silverstone", RaceDate: day("2020-08-09")}, // the second Silverstone, renumbered
		{Round: 5, CircuitID: "silverstone", RaceDate: day("2020-08-02")},
		{Round: 6, CircuitID: "catalunya", RaceDate: day("2020-08-30")}, // moved two weeks
		{Round: 7, CircuitID: "spa", RaceDate: day("2020-11-01")},       // moved past three weeks, same round
		{Round: 8, CircuitID: "mugello", RaceDate: day("2020-09-13")},   // new
	}
	if got, want := match(sched, have), []int{1, 0, 2, 3, -1}; !slices.Equal(got, want) {
		t.Fatalf("got %v want %v", got, want)
	}
}

func TestCountryCode(t *testing.T) {
	for country, want := range map[string]string{"UK": "GBR", "Bahrain": "BHR", "USA": "USA", "UAE": "UAE", "Atlantis": "ATL"} {
		if got, _ := countryCode(country); got != want {
			t.Errorf("%s: got %s want %s", country, got, want)
		}
	}
}
