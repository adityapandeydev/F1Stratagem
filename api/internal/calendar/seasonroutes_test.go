package calendar

import (
	"fmt"
	"math"
	"strings"
	"testing"
	"time"
)

// 16 venues on a line along the equator, raced zig-zag from March: the shortest order runs end to end, the raced
// kilometres are the zig-zag's, and the real calendar is checked against the builder's rules.
func TestSeasonRoute(t *testing.T) {
	venues := map[string]*Venue{}
	var stops []Weekend
	ok := make([]ClimateWeekend, Weekends)
	for w := range ok {
		ok[w] = ClimateWeekend{Weekend: w + 1, Status: "ok", Why: []string{}}
	}
	// raced 0, 15, 1, 14, ... on consecutive Sundays from 1 March: no summer break, more than three in a row
	raced := []int{}
	for i := 0; i < 8; i++ {
		raced = append(raced, i, 15-i)
	}
	for k, i := range raced {
		lat, lon := 0.0, float64(i)*5
		id := fmt.Sprintf("v%02d", i)
		venues[id] = &Venue{Circuit: Circuit{ID: id, Name: id, Locality: "L" + id, Latitude: &lat, Longitude: &lon}, Climate: ok}
		stops = append(stops, Weekend{Circuit: venues[id].Circuit, Date: time.Date(2026, 3, 1+7*k, 0, 0, 0, 0, time.UTC).Format(time.DateOnly)})
	}
	r, finished := seasonRoute(2026, stops, venues, 5*time.Second)
	if !finished || r.Why != nil || r.ShortestKm == nil || !r.Proved {
		t.Fatalf("%+v", r.SeasonRouteSummary)
	}
	leg := km(0, 0, 0, 5)
	want := 0.0
	for k := 1; k < len(raced); k++ {
		want += math.Round(math.Abs(float64(raced[k]-raced[k-1])) * leg)
	}
	if r.RealKm != want || len(r.Raced) != 16 || r.Raced[0].LegKm != 0 || r.Raced[1].Weekend != 2 {
		t.Errorf("raced %v km, want %v; %+v", r.RealKm, want, r.Raced[:2])
	}
	if math.Abs(*r.ShortestKm-15*leg) > 8 || len(r.Shortest) != 16 {
		t.Errorf("shortest %v km, want about %v", *r.ShortestKm, 15*leg)
	}
	if len(r.Broken) == 0 {
		t.Error("the zig-zag calendar breaks the rules")
	}

	// out of time before any order was found: not "no order exists", and not finished
	if r, finished := seasonRoute(2026, stops, venues, -time.Second); finished || r.ShortestKm != nil || r.Why == nil || !strings.Contains(*r.Why, "tried again") || r.RealKm != want {
		t.Errorf("out of time: finished %v, %+v", finished, r.SeasonRouteSummary)
	}
	// every weekend blocked by the climate: proved that no order exists
	shut := make([]ClimateWeekend, Weekends)
	for w := range shut {
		shut[w] = ClimateWeekend{Weekend: w + 1, Status: "blocked", Why: []string{}}
	}
	venues["v03"].Climate = shut
	if r, finished := seasonRoute(2026, stops, venues, 5*time.Second); !finished || r.Why == nil || !strings.HasPrefix(*r.Why, "no order of these venues") {
		t.Errorf("no order: finished %v, %+v", finished, r.SeasonRouteSummary)
	}
	venues["v03"].Climate = ok

	// a venue raced twice, too few races, and a venue without climate cannot be compared
	twice := append(append([]Weekend{}, stops[:15]...), stops[0])
	if r, _ := seasonRoute(2026, twice, venues, time.Second); r.Why == nil || r.ShortestKm != nil || len(r.Raced) != 16 {
		t.Errorf("twice: %+v", r.SeasonRouteSummary)
	}
	if r, _ := seasonRoute(2026, stops[:15], venues, time.Second); r.Why == nil || *r.Why != "15 races: the builder takes 16 to 24" {
		t.Errorf("15 races: %v", r.Why)
	}
	why := "its climate is not computed yet"
	venues["v03"].Unavailable = &why
	if r, _ := seasonRoute(2026, stops, venues, time.Second); r.Why == nil || *r.Why != "Lv03: "+why {
		t.Errorf("no climate: %v", r.Why)
	}
	// the key changes with the venues' climate and the dates, and only with them
	venues["v03"].Unavailable = nil
	k := seasonRouteKey(stops, venues)
	if seasonRouteKey(stops, venues) != k {
		t.Error("key not stable")
	}
	blocked := append([]ClimateWeekend{}, ok...)
	blocked[40].Status = "blocked"
	venues["v03"].Climate = blocked
	if seasonRouteKey(stops, venues) == k {
		t.Error("key ignores the climate")
	}
	venues["v03"].Climate = ok
	moved := append([]Weekend{}, stops...)
	moved[15].Date = "2026-06-21"
	if seasonRouteKey(moved, venues) == k || seasonRouteKey(stops, venues) != k {
		t.Error("key ignores the dates")
	}
}
