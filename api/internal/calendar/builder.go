package calendar

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// BuildRequest is a user's calendar: permanent venues, rotation slots (2-3 venues each, taking turns year by year from
// Year 1) and, optionally, their own order and weekends for some years.
type BuildRequest struct {
	Permanent []string     `json:"permanent"`
	Rotations [][]string   `json:"rotations"`
	Seasons   []UserSeason `json:"seasons"`
	// the years to check, from 1 (default: the first lines, as many as the largest rotation); at most MaxLines
	Lines []int `json:"lines"`
	// find the best order of each line (otherwise only the user's years are checked)
	Search bool `json:"search"`
}

const (
	// MaxLines: the most season lines checked in one request
	MaxLines = 6
	// MaxYear: the last year of a calendar that can be checked (the pattern has repeated long before)
	MaxYear = 50
)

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

// BuiltSeason is one season of the cycle: the best order found and, when the user gave one, theirs with any broken rule.
// Proved: the best order is the shortest one keeping every rule; otherwise it is at most GapKm above the shortest.
type BuiltSeason struct {
	Year       int         `json:"year"`
	Venues     []string    `json:"venues"`
	Best       *BuiltRoute `json:"best"`
	Proved     bool        `json:"proved"`
	GapKm      float64     `json:"gap_km"`
	Infeasible *string     `json:"infeasible"`
	// the search ran out of time before it found any order: there may be one, and checking again searches again
	TimedOut bool        `json:"timed_out"`
	User     *BuiltRoute `json:"user"`
	Broken   []string    `json:"broken"`
	// the user's order is this much longer than the best (km), when they gave one
	MoreKm *float64 `json:"more_km"`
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

const (
	// searchLimit: the time the route search may take per season
	searchLimit = 2 * time.Second
	// searchesAtOnce: the searches running at the same time for all visitors; more wait their turn
	searchesAtOnce = 3
	// searchBurst and searchEvery: the new searches one address may start at once, then one every so often. Checking venues
	// that were searched before is not counted.
	searchBurst = 60
	searchEvery = 2 * time.Second
)

// addressKey carries the visitor's address to the route search.
type addressKey struct{}

// Build checks a user's calendar and finds the best order and weekends of each year asked for. `now` only
// dates the venues ("raced in the last 20 years"): the rules and the routes are the same whenever it is called.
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
	lines := req.Lines
	if len(lines) == 0 {
		for y := 1; y <= lineCount(req.Rotations); y++ {
			lines = append(lines, y)
		}
	}
	if len(lines) > MaxLines {
		out.Problems = append(out.Problems, fmt.Sprintf("at most %d years are checked at once", MaxLines))
		return out, nil
	}
	for _, y := range lines {
		if y < 1 || y > MaxYear {
			out.Problems = append(out.Problems, fmt.Sprintf("Year %d is outside the calendar", y))
			return out, nil
		}
	}
	out.Publishable = true
	for _, y := range lines {
		racing := yearVenues(req, y)
		// the search takes the venues in one fixed order, so the same set of venues always gets the same route
		ids := slices.Sorted(slices.Values(racing))
		coords := make([][2]float64, len(ids))
		for i, id := range ids {
			coords[i] = [2]float64{*venues[id].Latitude, *venues[id].Longitude}
		}
		p := newProblem(coords, blockedFn(ids, venues))
		s := BuiltSeason{Year: y, Venues: racing, Broken: []string{}}
		if req.Search {
			r, err := c.cachedSearch(ctx, ids, &p)
			if err != nil {
				return out, err
			}
			if r.Feasible {
				s.Best, s.Proved, s.GapKm = p.routeOut(ids, venues, r.Order, r.Weekends), r.Proved, math.Round(r.Bound)
			} else if s.TimedOut = r.timedOut(); !s.TimedOut {
				why := "no order of these venues keeps every rule: the weeks the climate leaves open to them leave no room"
				s.Infeasible = &why
			}
		}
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
				if s.Best != nil {
					more := s.User.TotalKm - s.Best.TotalKm
					s.MoreKm = &more
				}
			}
		}
		if _, ok := user[y]; !ok || s.User == nil || len(s.Broken) > 0 || s.Infeasible != nil {
			out.Publishable = false
		}
		out.Seasons = append(out.Seasons, s)
	}
	return out, nil
}

// cachedSearch: the route search of a set of venues (sorted by id: the route holds their places in that order), kept so
// that checking again is instant; every year has the same weekends, so the venues alone decide it. A search that ran out
// of time with no order is not kept, nor one the visitor left. The cache holds at most searchCacheSize entries and is
// emptied when full.
func (c *Calendar) cachedSearch(ctx context.Context, ids []string, p *problem) (route, error) {
	key := strings.Join(ids, " ")
	c.smu.Lock()
	r, ok := c.searches[key]
	c.smu.Unlock()
	if ok {
		return r, nil
	}
	if address, ok := ctx.Value(addressKey{}).(string); ok {
		if ok, wait := c.perAddress.Allow(address); !ok {
			return r, web.Errorf(http.StatusTooManyRequests, "rate_limited", "too many new routes in a short time: try again in %d seconds", int(wait.Seconds())+1)
		}
	}
	select {
	case c.searching <- struct{}{}:
		defer func() { <-c.searching }()
	case <-ctx.Done():
		return r, ctx.Err()
	}
	r = p.search(ctx, searchLimit)
	if ctx.Err() != nil {
		return r, ctx.Err()
	}
	if r.timedOut() {
		return r, nil
	}
	c.smu.Lock()
	if c.searches == nil || len(c.searches) >= searchCacheSize {
		c.searches = map[string]route{}
	}
	c.searches[key] = r
	c.smu.Unlock()
	return r, nil
}

const searchCacheSize = 2000

func (c *Calendar) buildRoute(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/calendar/check", func(w http.ResponseWriter, r *http.Request) {
		var req BuildRequest
		if err := web.DecodeLimit(w, r, &req, 256<<10); err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := c.Build(context.WithValue(r.Context(), addressKey{}, web.ClientIP(r)), req, time.Now().UTC())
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
