package calendar

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"slices"
	"time"

	"github.com/aditya/f1stratagem/api/internal/clock"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// BuildRequest is a user's calendar: permanent venues, rotation slots (2-3 venues each, taking turns year by year from
// Year 1) and, optionally, their own order and weekends for some years.
type BuildRequest struct {
	Permanent []string     `json:"permanent"`
	Rotations [][]string   `json:"rotations"`
	Seasons   []UserSeason `json:"seasons"`
}

// lineCount: the season lines a calendar shows: as many as its largest rotation (one without rotations: 1).
func lineCount(rot [][]string) int {
	n := 1
	for _, r := range rot {
		n = max(n, len(r))
	}
	return n
}

// UserSeason is the user's own order for one year of the calendar (from 1): venue and weekend per race.
type UserSeason struct {
	Year  int        `json:"year"`
	Races []UserRace `json:"races"`
}

type UserRace struct {
	Circuit string `json:"circuit"`
	// 1 (first weekend of March) to 42 (second weekend of December), the same in every year
	Weekend int `json:"weekend"`
}

// BuiltRace is one race of a season.
type BuiltRace struct {
	Circuit string `json:"circuit"`
	Weekend int    `json:"weekend"`
	// travel from the previous race (km, great circle)
	LegKm    float64  `json:"leg_km"`
	Warnings []string `json:"warnings"`
}

// BuiltRoute is an order of a season's races with its weekends and travel.
type BuiltRoute struct {
	Races   []BuiltRace `json:"races"`
	TotalKm float64     `json:"total_km"`
}

// BuiltSeason is one season of the cycle: the user's order with its travel, and any rule it breaks.
type BuiltSeason struct {
	Year   int         `json:"year"`
	Venues []string    `json:"venues"`
	User   *BuiltRoute `json:"user"`
	Broken []string    `json:"broken"`
}

type BuildResponse struct {
	Problems []string      `json:"problems"`
	Seasons  []BuiltSeason `json:"seasons"`
	// seasons after which every rotation is back where it started
	CycleYears int `json:"cycle_years"`
	// no problem, and every line checked has the user's own order with no broken rule
	Publishable bool `json:"publishable"`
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
func requestProblems(req BuildRequest, venues map[string]*Venue) []string {
	var out []string
	n := len(req.Permanent) + len(req.Rotations)
	if n < MinRacesPerSeason || n > MaxRacesPerSeason {
		out = append(out, fmt.Sprintf("a season has %d races: it must have %d to %d (permanent venues plus one per rotation)", n, MinRacesPerSeason, MaxRacesPerSeason))
	}
	if most := int(float64(n) * MaxRotationSlotShare); len(req.Rotations) > most {
		out = append(out, fmt.Sprintf("%d rotation slots: at most half the races of a season rotate (%d of %d)", len(req.Rotations), most, n))
	}
	// an empty slot ("") keeps the calendar's shape while the user fills it
	empty := 0
	for _, id := range req.Permanent {
		if id == "" {
			empty++
		}
	}
	for _, r := range req.Rotations {
		for _, id := range r {
			if id == "" {
				empty++
			}
		}
	}
	if empty > 0 {
		noun := "slots are"
		if empty == 1 {
			noun = "slot is"
		}
		out = append(out, fmt.Sprintf("%d %s still empty: fill them with venues", empty, noun))
	}
	seen := map[string]bool{}
	check := func(id string) {
		if id == "" {
			return
		}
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

// yearVenues: the venues racing in a year of the calendar (from 1).
func yearVenues(req BuildRequest, year int) []string {
	out := append([]string(nil), req.Permanent...)
	for _, r := range req.Rotations {
		out = append(out, r[(year-1)%len(r)])
	}
	return out
}

// weekendClimate: a venue's climate on a weekend; nil when the venue has none.
func (v *Venue) weekendClimate(weekend int) *ClimateWeekend {
	if len(v.Climate) != Weekends {
		return nil
	}
	return &v.Climate[weekend-1]
}

func blockedFn(ids []string, venues map[string]*Venue) func(v, weekend int) bool {
	return func(v, weekend int) bool {
		c := venues[ids[v]].weekendClimate(weekend)
		return c != nil && c.Status == "blocked"
	}
}

func (p *problem) routeOut(ids []string, venues map[string]*Venue, order, weekends []int) *BuiltRoute {
	out := &BuiltRoute{Races: []BuiltRace{}}
	for i, v := range order {
		r := BuiltRace{Circuit: ids[v], Weekend: weekends[i], Warnings: []string{}}
		if i > 0 {
			r.LegKm = math.Round(p.dist[order[i-1]][v])
		}
		if c := venues[ids[v]].weekendClimate(weekends[i]); c != nil {
			r.Warnings = append(r.Warnings, c.Why...)
		}
		out.TotalKm += r.LegKm
		out.Races = append(out.Races, r)
	}
	return out
}

// broken: the rules a user's order and weekends break.
func (p *problem) broken(ids []string, venues map[string]*Venue, order, weekends []int) []string {
	var out []string
	for i, w := range weekends {
		v := venues[ids[order[i]]]
		if w < 1 || w > Weekends {
			out = append(out, fmt.Sprintf("%s on weekend %d: a season has weekends 1 to %d, the first of March to the second of December", v.Name, w, Weekends))
			continue
		}
		if p.blocked[order[i]][w-1] {
			out = append(out, fmt.Sprintf("%s on the %s: %s", v.Name, weekendLabel(w), v.weekendClimate(w).Why[0]))
		}
		if i > 0 && w <= weekends[i-1] {
			out = append(out, fmt.Sprintf("%s on the %s: weekends must follow the order, one race a weekend", v.Name, weekendLabel(w)))
		}
	}
	if len(out) > 0 {
		return out
	}
	run, brk := 1, false
	for i := 1; i < len(weekends); i++ {
		gap, name, on := weekends[i]-weekends[i-1], venues[ids[order[i]]].Name, weekendLabel(weekends[i])
		switch {
		case gap == 1:
			run++
			if run > MaxInARow {
				out = append(out, fmt.Sprintf("%s on the %s: at most %d races in a row", name, on, MaxInARow))
			}
		case run >= MaxInARow && gap-1 < RestAfterTriple:
			out = append(out, fmt.Sprintf("%s on the %s: a triple-header needs %d free weekends after it", name, on, RestAfterTriple))
			run = 1
		default:
			brk = brk || p.brk[weekends[i-1]-1][weekends[i]-1]
			run = 1
		}
	}
	if !brk {
		out = append(out, fmt.Sprintf("no summer break: %d free weekends in a row in July and August", SummerBreakWeekends))
	}
	return out
}

// Build checks a user's calendar in each of its years. `now` only dates the venues ("raced in the last 20 years"): the rules and the routes are the same whenever it is called.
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
	if out.Problems = append(out.Problems, requestProblems(req, venues)...); len(out.Problems) > 0 {
		return out, nil
	}
	user := map[int]UserSeason{}
	for _, s := range req.Seasons {
		user[s.Year] = s
	}
	out.CycleYears = cycleYears(req.Rotations)
	out.Publishable = true
	for y := 1; y <= lineCount(req.Rotations); y++ {
		racing := yearVenues(req, y)
		// the search takes the venues in one fixed order, so the same set of venues always gets the same route
		ids := slices.Sorted(slices.Values(racing))
		coords := make([][2]float64, len(ids))
		for i, id := range ids {
			coords[i] = [2]float64{*venues[id].Latitude, *venues[id].Longitude}
		}
		p := newProblem(coords, blockedFn(ids, venues))
		s := BuiltSeason{Year: y, Venues: racing, Broken: []string{}}
		if us, ok := user[y]; ok {
			at := map[string]int{}
			for i, id := range ids {
				at[id] = i
			}
			var order, weekends []int
			for _, rc := range us.Races {
				i, ok := at[rc.Circuit]
				if !ok {
					s.Broken = append(s.Broken, fmt.Sprintf("%s: not a venue of Year %d, or placed twice", rc.Circuit, y))
					continue
				}
				delete(at, rc.Circuit)
				order, weekends = append(order, i), append(weekends, rc.Weekend)
			}
			for _, id := range ids {
				if _, left := at[id]; left {
					s.Broken = append(s.Broken, fmt.Sprintf("%s races in Year %d but has no weekend", venues[id].Name, y))
				}
			}
			if len(s.Broken) == 0 {
				s.Broken = append(s.Broken, p.broken(ids, venues, order, weekends)...)
				s.User = p.routeOut(ids, venues, order, weekends)
			}
		}
		if _, ok := user[y]; !ok || s.User == nil || len(s.Broken) > 0 {
			out.Publishable = false
		}
		out.Seasons = append(out.Seasons, s)
	}
	return out, nil
}

func (c *Calendar) buildRoute(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/calendar/check", func(w http.ResponseWriter, r *http.Request) {
		var req BuildRequest
		if err := web.DecodeLimit(w, r, &req, 256<<10); err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := c.Build(r.Context(), req, clock.Now())
		if r.Context().Err() != nil {
			return // the visitor left
		}
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, out)
	})
}
