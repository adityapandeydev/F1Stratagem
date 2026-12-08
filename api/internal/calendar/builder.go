package calendar

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"time"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// BuildRequest is a user's calendar: permanent venues, rotation slots (2-3 venues each, taking turns year by year from
// the first season) and, optionally, their own order and dates for some seasons.
type BuildRequest struct {
	FirstSeason int          `json:"first_season"`
	Permanent   []string     `json:"permanent"`
	Rotations   [][]string   `json:"rotations"`
	Seasons     []UserSeason `json:"seasons"`
}

// UserSeason is the user's own order for one season: venue and race Sunday per race.
type UserSeason struct {
	Season int        `json:"season"`
	Races  []UserRace `json:"races"`
}

type UserRace struct {
	Circuit string `json:"circuit"`
	Date    string `json:"date"`
}

// BuiltRace is one race of a season.
type BuiltRace struct {
	Circuit string `json:"circuit"`
	Date    string `json:"date"`
	// travel from the previous race (km, great circle)
	LegKm    float64  `json:"leg_km"`
	Warnings []string `json:"warnings"`
}

// BuiltRoute is an order of a season's races with its dates and travel.
type BuiltRoute struct {
	Races   []BuiltRace `json:"races"`
	TotalKm float64     `json:"total_km"`
}

// BuiltSeason is one season of the cycle: the best order found and, when the user gave one, theirs with any broken rule.
// Proved: the best order is the shortest one keeping every rule; otherwise it is at most GapKm above the shortest.
type BuiltSeason struct {
	Season     int         `json:"season"`
	Venues     []string    `json:"venues"`
	Best       *BuiltRoute `json:"best"`
	Proved     bool        `json:"proved"`
	GapKm      float64     `json:"gap_km"`
	Infeasible *string     `json:"infeasible"`
	User       *BuiltRoute `json:"user"`
	Broken     []string    `json:"broken"`
	// the user's order is this much longer than the best (km), when they gave one
	MoreKm *float64 `json:"more_km"`
}

type BuildResponse struct {
	Problems []string      `json:"problems"`
	Seasons  []BuiltSeason `json:"seasons"`
}

func gcd(a, b int) int {
	for b != 0 {
		a, b = b, a%b
	}
	return a
}

// cycleYears: the seasons after which every rotation is back where it started.
func cycleYears(rot [][]string) int {
	n := 1
	for _, r := range rot {
		if len(r) > 0 {
			n = n / gcd(n, len(r)) * len(r)
		}
	}
	return n
}

// requestProblems: the rules a request breaks before any route is tried.
func requestProblems(req BuildRequest, venues map[string]*Venue, now time.Time) []string {
	var out []string
	if req.FirstSeason < now.Year()+1 || req.FirstSeason > now.Year()+10 {
		out = append(out, fmt.Sprintf("the first season must be from %d to %d", now.Year()+1, now.Year()+10))
	}
	n := len(req.Permanent) + len(req.Rotations)
	if n < MinRacesPerSeason || n > MaxRacesPerSeason {
		out = append(out, fmt.Sprintf("a season has %d races: it must have %d to %d (permanent venues plus one per rotation)", n, MinRacesPerSeason, MaxRacesPerSeason))
	}
	seen := map[string]bool{}
	check := func(id string) {
		v, ok := venues[id]
		switch {
		case !ok:
			out = append(out, fmt.Sprintf("%s is not a venue", id))
		case seen[id]:
			out = append(out, fmt.Sprintf("%s is chosen twice: a venue appears once in a calendar", v.Name))
		case v.Unavailable != nil:
			out = append(out, fmt.Sprintf("%s: %s", v.Name, *v.Unavailable))
		}
		seen[id] = true
	}
	for _, id := range req.Permanent {
		check(id)
	}
	for i, r := range req.Rotations {
		if len(r) < MinRotation || len(r) > MaxRotation {
			noun := "venues"
			if len(r) == 1 {
				noun = "venue"
			}
			out = append(out, fmt.Sprintf("rotation %d has %d %s: a rotation has %d or %d", i+1, len(r), noun, MinRotation, MaxRotation))
		}
		for _, id := range r {
			check(id)
		}
	}
	return out
}

// seasonVenues: the venues racing in a season of the cycle.
func seasonVenues(req BuildRequest, season int) []string {
	out := append([]string(nil), req.Permanent...)
	for _, r := range req.Rotations {
		out = append(out, r[(season-req.FirstSeason)%len(r)])
	}
	return out
}

func blockedFn(ids []string, venues map[string]*Venue) func(v, week int) bool {
	return func(v, week int) bool {
		c := venues[ids[v]].Climate
		return len(c) == 52 && c[week-1].Status == "blocked"
	}
}

func (p *problem) routeOut(ids []string, venues map[string]*Venue, order []int, sundays []time.Time) *BuiltRoute {
	out := &BuiltRoute{Races: []BuiltRace{}}
	for i, v := range order {
		r := BuiltRace{Circuit: ids[v], Date: sundays[i].Format(time.DateOnly), Warnings: []string{}}
		if i > 0 {
			r.LegKm = math.Round(p.dist[order[i-1]][v])
		}
		if c := venues[ids[v]].Climate; len(c) == 52 {
			r.Warnings = append(r.Warnings, c[climateWeek(sundays[i])-1].Why...)
		}
		out.TotalKm += r.LegKm
		out.Races = append(out.Races, r)
	}
	return out
}

// broken: the rules a user's order and dates break.
func (p *problem) broken(ids []string, venues map[string]*Venue, order []int, sundays []time.Time) []string {
	var out []string
	week := make([]int, len(order))
	for i, d := range sundays {
		week[i] = -1
		for k, s := range p.sundays {
			if s.Equal(d) {
				week[i] = k
			}
		}
		name := venues[ids[order[i]]].Name
		switch {
		case week[i] < 0:
			out = append(out, fmt.Sprintf("%s on %s: races are on Sundays from the first weekend of March to the second weekend of December", name, d.Format(time.DateOnly)))
		case p.blocked[order[i]][week[i]]:
			out = append(out, fmt.Sprintf("%s on %s: %s", name, d.Format(time.DateOnly), venues[ids[order[i]]].Climate[climateWeek(d)-1].Why[0]))
		}
		if i > 0 && !d.After(sundays[i-1]) {
			out = append(out, fmt.Sprintf("%s on %s: dates must follow the order, one race a weekend", name, d.Format(time.DateOnly)))
		}
	}
	if len(out) > 0 {
		return out
	}
	run, brk := 1, false
	for i := 1; i < len(week); i++ {
		gap, name, day := week[i]-week[i-1], venues[ids[order[i]]].Name, sundays[i].Format(time.DateOnly)
		switch {
		case gap == 1:
			run++
			if run > MaxInARow {
				out = append(out, fmt.Sprintf("%s on %s: at most %d races in a row", name, day, MaxInARow))
			}
		case run >= MaxInARow && gap-1 < RestAfterTriple:
			out = append(out, fmt.Sprintf("%s on %s: a triple-header needs %d free weekends after it", name, day, RestAfterTriple))
			run = 1
		default:
			brk = brk || p.brk[week[i-1]][week[i]]
			run = 1
		}
	}
	if !brk {
		out = append(out, fmt.Sprintf("no summer break: %d free weekends in a row in July and August", SummerBreakWeekends))
	}
	return out
}

// searchLimit: the time the route search may take per season.
const searchLimit = 2 * time.Second

// Build checks a user's calendar and finds the best order and dates of every season of its rotation cycle.
func (c *Calendar) Build(ctx context.Context, req BuildRequest, now time.Time) (BuildResponse, error) {
	out := BuildResponse{Problems: []string{}, Seasons: []BuiltSeason{}}
	vs, err := c.Venues(ctx, now)
	if err != nil {
		return out, err
	}
	venues := map[string]*Venue{}
	for i := range vs.Venues {
		venues[vs.Venues[i].ID] = &vs.Venues[i]
	}
	if out.Problems = append(out.Problems, requestProblems(req, venues, now)...); len(out.Problems) > 0 {
		return out, nil
	}
	user := map[int]UserSeason{}
	for _, s := range req.Seasons {
		user[s.Season] = s
	}
	for y := req.FirstSeason; y < req.FirstSeason+cycleYears(req.Rotations); y++ {
		ids := seasonVenues(req, y)
		coords := make([][2]float64, len(ids))
		for i, id := range ids {
			coords[i] = [2]float64{*venues[id].Latitude, *venues[id].Longitude}
		}
		p := newProblem(y, coords, blockedFn(ids, venues))
		s := BuiltSeason{Season: y, Venues: ids, Broken: []string{}}
		r := p.search(searchLimit)
		if r.Feasible {
			s.Best, s.Proved, s.GapKm = p.routeOut(ids, venues, r.Order, r.Sundays), r.Proved, math.Round(r.Bound)
		} else {
			why := "no order of these venues keeps every rule: a venue's open weeks (climate) leave no room"
			s.Infeasible = &why
		}
		if us, ok := user[y]; ok {
			at := map[string]int{}
			for i, id := range ids {
				at[id] = i
			}
			var order []int
			var days []time.Time
			for _, rc := range us.Races {
				i, ok := at[rc.Circuit]
				d, err := time.Parse(time.DateOnly, rc.Date)
				if !ok || err != nil {
					s.Broken = append(s.Broken, fmt.Sprintf("%s on %s: not a venue of %d, or not a date", rc.Circuit, rc.Date, y))
					continue
				}
				delete(at, rc.Circuit)
				order, days = append(order, i), append(days, d)
			}
			for id := range at {
				s.Broken = append(s.Broken, fmt.Sprintf("%s races in %d but has no date", venues[id].Name, y))
			}
			if len(s.Broken) == 0 {
				s.Broken = p.broken(ids, venues, order, days)
				s.User = p.routeOut(ids, venues, order, days)
				if s.Best != nil {
					more := s.User.TotalKm - s.Best.TotalKm
					s.MoreKm = &more
				}
			}
		}
		out.Seasons = append(out.Seasons, s)
	}
	return out, nil
}

func (c *Calendar) buildRoute(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/calendar/check", func(w http.ResponseWriter, r *http.Request) {
		var req BuildRequest
		if err := web.Decode(w, r, &req); err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := c.Build(r.Context(), req, time.Now().UTC())
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, out)
	})
}
