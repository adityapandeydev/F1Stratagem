package calendar

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// Every real season's route against the shortest order of the same venues that keeps the builder's rules. The searches
// run in the background (at every start and then hourly, only for seasons whose inputs changed) and are stored, so the
// figures never depend on how fast the machine serving them is.

// seasonRouteVersion: raise it when the route search, the rules or the stored result change; every season is then worked
// out again.
const seasonRouteVersion = 2

// seasonRouteLimit: the time the route search may take per season. Longer than the builder's, as it runs once.
const seasonRouteLimit = 30 * time.Second

// RouteStop is one race of a route: where, when (the date as raced; the weekend of the shortest order) and the leg to it.
type RouteStop struct {
	Circuit  string  `json:"circuit"`
	Locality string  `json:"locality"`
	Country  string  `json:"country"`
	Date     *string `json:"date"`
	Weekend  int     `json:"weekend"`
	// travel from the previous race (km, great circle); 0 for the first
	LegKm float64 `json:"leg_km"`
}

// SeasonRouteSummary is one season in the list of every season.
type SeasonRouteSummary struct {
	Season int `json:"season"`
	// races that ran (or are still to run), cancelled ones left out
	Races  int     `json:"races"`
	RealKm float64 `json:"real_km"`
	// the shortest order of the same venues; null when the season cannot be compared (see why)
	ShortestKm *float64 `json:"shortest_km"`
	// proved: the shortest order is the shortest one keeping every rule; otherwise it is at most gap_km above it
	Proved bool    `json:"proved"`
	GapKm  float64 `json:"gap_km"`
	Why    *string `json:"why"`
}

// SeasonRoute is one season in full: the route as raced, the shortest order and the builder's rules the real calendar breaks.
type SeasonRoute struct {
	SeasonRouteSummary
	Raced    []RouteStop `json:"raced"`
	Shortest []RouteStop `json:"shortest"`
	Broken   []string    `json:"broken"`
}

type SeasonRoutes struct {
	Seasons []SeasonRouteSummary `json:"seasons"`
}

// seasonStops: a season's races that ran or are still to run, in date order.
func (c *Calendar) seasonStops(ctx context.Context, season int, now time.Time) ([]Weekend, error) {
	cal, err := c.Season(ctx, season, now)
	if err != nil {
		return nil, err
	}
	var out []Weekend
	for _, w := range cal.Weekends {
		if w.Status != Cancelled {
			out = append(out, w)
		}
	}
	return out, nil
}

// whyNot: why a season cannot be compared with the builder's shortest order ("" when it can).
func whyNot(stops []Weekend, venues map[string]*Venue) string {
	n := len(stops)
	if n < MinRacesPerSeason || n > MaxRacesPerSeason {
		return fmt.Sprintf("%d races: the builder takes %d to %d", n, MinRacesPerSeason, MaxRacesPerSeason)
	}
	seen, twice := map[string]bool{}, []string{}
	for _, w := range stops {
		if seen[w.Circuit.ID] && !slices.Contains(twice, w.Circuit.Locality) {
			twice = append(twice, w.Circuit.Locality)
		}
		seen[w.Circuit.ID] = true
	}
	if len(twice) > 0 {
		list := twice[len(twice)-1]
		if len(twice) > 1 {
			list = strings.Join(twice[:len(twice)-1], ", ") + " and " + list
		}
		return "raced twice at " + list + ": the builder takes a venue once a season"
	}
	for _, w := range stops {
		v, ok := venues[w.Circuit.ID]
		switch {
		case !ok:
			return w.Circuit.Locality + " has no location"
		case v.Unavailable != nil:
			return w.Circuit.Locality + ": " + *v.Unavailable
		}
	}
	return ""
}

// seasonRouteKey: everything the stored result of a season depends on.
func seasonRouteKey(stops []Weekend, venues map[string]*Venue) string {
	type in struct {
		Version, Limit int
		Rules          Rules
		Stops          []string
		Venues         map[string]any
	}
	k := in{Version: seasonRouteVersion, Limit: int(seasonRouteLimit / time.Second), Rules: rules(), Venues: map[string]any{}}
	for _, w := range stops {
		k.Stops = append(k.Stops, w.Circuit.ID+" "+w.Date)
		if v, ok := venues[w.Circuit.ID]; ok {
			var blocked []int
			for _, cw := range v.Climate {
				if cw.Status == "blocked" {
					blocked = append(blocked, cw.Weekend)
				}
			}
			k.Venues[w.Circuit.ID] = []any{*v.Latitude, *v.Longitude, v.Unavailable, blocked}
		}
	}
	b, _ := json.Marshal(k)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// seasonRoute works out a season: its route as raced and, when it can be compared, the shortest order of its venues and the
// rules the real calendar breaks. False when the search ran out of time before it found any order: the route as raced stands,
// the comparison is still to be worked out.
func seasonRoute(season int, stops []Weekend, venues map[string]*Venue, limit time.Duration) (SeasonRoute, bool) {
	out := SeasonRoute{SeasonRouteSummary: SeasonRouteSummary{Season: season, Races: len(stops)}, Raced: []RouteStop{}, Shortest: []RouteStop{}, Broken: []string{}}
	for i, w := range stops {
		d := w.Date
		s := RouteStop{Circuit: w.Circuit.ID, Locality: w.Circuit.Locality, Country: w.Circuit.Country, Date: &d, Weekend: weekendOf(day(d))}
		if i > 0 {
			a, b := stops[i-1].Circuit, w.Circuit
			if a.Latitude != nil && b.Latitude != nil {
				s.LegKm = math.Round(km(*a.Latitude, *a.Longitude, *b.Latitude, *b.Longitude))
			}
		}
		out.RealKm += s.LegKm
		out.Raced = append(out.Raced, s)
	}
	if why := whyNot(stops, venues); why != "" {
		out.Why = &why
		return out, true
	}
	ids := make([]string, len(stops))
	for i, w := range stops {
		ids[i] = w.Circuit.ID
	}
	slices.Sort(ids)
	at := map[string]int{}
	coords := make([][2]float64, len(ids))
	for i, id := range ids {
		at[id], coords[i] = i, [2]float64{*venues[id].Latitude, *venues[id].Longitude}
	}
	p := newProblem(coords, blockedFn(ids, venues))
	r := p.search(limit)
	if r.timedOut() {
		why := "no order that keeps every rule was found in the time the search may take; it is tried again"
		out.Why = &why
		return out, false
	}
	if !r.Feasible {
		why := "no order of these venues keeps every rule: the weeks the climate leaves open to them leave no room"
		out.Why = &why
		return out, true
	}
	best := p.routeOut(ids, venues, r.Order, r.Weekends)
	total := best.TotalKm
	out.ShortestKm, out.Proved, out.GapKm = &total, r.Proved, math.Round(r.Bound)
	for _, b := range best.Races {
		v := venues[b.Circuit]
		out.Shortest = append(out.Shortest, RouteStop{Circuit: b.Circuit, Locality: v.Locality, Country: v.Country, Weekend: b.Weekend, LegKm: b.LegKm})
	}
	// the real calendar against the same rules: a race outside March to mid-December is named on its own
	var order, weekends []int
	for _, s := range out.Raced {
		if s.Weekend == 0 {
			out.Broken = append(out.Broken, fmt.Sprintf("%s on %s: outside the builder's season, the first weekend of March to the second of December", s.Locality, *s.Date))
			continue
		}
		order, weekends = append(order, at[s.Circuit]), append(weekends, s.Weekend)
	}
	if len(out.Broken) == 0 {
		out.Broken = p.broken(ids, venues, order, weekends)
	}
	if out.Broken == nil {
		out.Broken = []string{}
	}
	return out, true
}

// RefreshRoutes works out again every season whose venues, dates, climate or rules changed since it was stored, or whose search
// ran out of time with no order. Returns the seasons worked out.
func (c *Calendar) RefreshRoutes(ctx context.Context, now time.Time) (int, error) {
	vs, err := c.Venues(ctx, now)
	if err != nil {
		return 0, err
	}
	venues := map[string]*Venue{}
	for i := range vs.Venues {
		venues[vs.Venues[i].ID] = &vs.Venues[i]
	}
	rows, err := c.pool.Query(ctx, `select distinct season from ref.calendar_events order by season`)
	if err != nil {
		return 0, err
	}
	seasons, err := pgx.CollectRows(rows, pgx.RowTo[int])
	if err != nil {
		return 0, err
	}
	stored := map[int]string{}
	rows, err = c.pool.Query(ctx, `select season, input_key from ref.season_routes`)
	if err != nil {
		return 0, err
	}
	for rows.Next() {
		var s int
		var k string
		if err := rows.Scan(&s, &k); err != nil {
			rows.Close()
			return 0, err
		}
		stored[s] = k
	}
	rows.Close()
	done := 0
	for _, season := range seasons {
		stops, err := c.seasonStops(ctx, season, now)
		if err != nil {
			return done, err
		}
		key := seasonRouteKey(stops, venues)
		if stored[season] == key {
			continue
		}
		route, finished := seasonRoute(season, stops, venues, seasonRouteLimit)
		res, err := json.Marshal(route)
		if err != nil {
			return done, err
		}
		if !finished {
			key = "" // matches no inputs, so the next refresh searches again
		}
		if _, err := c.pool.Exec(ctx, `
			insert into ref.season_routes (season, input_key, result) values ($1, $2, $3)
			on conflict (season) do update set input_key = excluded.input_key, result = excluded.result, computed_at = now()`,
			season, key, res); err != nil {
			return done, err
		}
		done++
	}
	if _, err := c.pool.Exec(ctx, `delete from ref.season_routes where season <> all($1)`, seasons); err != nil {
		return done, err
	}
	return done, nil
}

// keepRoutes refreshes the season routes, logging the outcome.
func (c *Calendar) keepRoutes(ctx context.Context) {
	n, err := c.RefreshRoutes(ctx, time.Now().UTC())
	switch {
	case err != nil && ctx.Err() == nil:
		slog.Warn("season routes", "err", err)
	case n > 0:
		slog.Info("season routes", "worked_out", n)
	}
}

func (c *Calendar) seasonRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/calendar/routes", func(w http.ResponseWriter, r *http.Request) {
		out := SeasonRoutes{Seasons: []SeasonRouteSummary{}}
		rows, err := c.pool.Query(r.Context(), `select result from ref.season_routes order by season`)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		res, err := pgx.CollectRows(rows, pgx.RowTo[[]byte])
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		for _, b := range res {
			var s SeasonRouteSummary
			if err := json.Unmarshal(b, &s); err != nil {
				web.Fail(w, r, err)
				return
			}
			out.Seasons = append(out.Seasons, s)
		}
		w.Header().Set("Cache-Control", "public, max-age=300")
		web.JSON(w, http.StatusOK, out)
	})
	mux.HandleFunc("GET /api/v1/seasons/{season}/calendar/route", func(w http.ResponseWriter, r *http.Request) {
		season, err := strconv.Atoi(r.PathValue("season"))
		if err != nil || season < 1950 || season > 2100 {
			web.Fail(w, r, web.Errorf(http.StatusUnprocessableEntity, "invalid_season", "season must be a year from 1950"))
			return
		}
		var b []byte
		err = c.pool.QueryRow(r.Context(), `select result from ref.season_routes where season = $1`, season).Scan(&b)
		if errors.Is(err, pgx.ErrNoRows) {
			web.Fail(w, r, web.Errorf(http.StatusNotFound, "not_found", "the %d route is not worked out yet", season))
			return
		}
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		var out SeasonRoute
		if err := json.Unmarshal(b, &out); err != nil {
			web.Fail(w, r, err)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=300")
		web.JSON(w, http.StatusOK, out)
	})
}
