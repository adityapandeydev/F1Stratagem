package calendar

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/aditya/f1stratagem/api/internal/circuits"
	"github.com/aditya/f1stratagem/api/internal/clock"
	"log/slog"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

type Calendar struct {
	pool *pgxpool.Pool
	src  Sources
	mu   sync.Mutex
	// the seasons found for fan calendars, by their slots
	smu      sync.Mutex
	searches map[string]OrderResponse
	// the searches running now for visitors, and how many new ones each address may start
	searching  chan struct{}
	perAddress *web.Limiter
	rain       rainCache
	// the years of fan calendars added up already, and those being added up now
	ymu    sync.Mutex
	years  map[string]SimulatedYear
	adding chan struct{}
}

func New(pool *pgxpool.Pool, src Sources) *Calendar {
	return &Calendar{pool: pool, src: src, searching: make(chan struct{}, searchesAtOnce), perAddress: web.NewLimiter(searchEvery, searchBurst),
		adding: make(chan struct{}, yearsAtOnce)}
}

// ---- responses -----------------------------------------------------------------------

// SeasonCalendar is a season's calendar: every weekend planned or added, each with its
// status. Rounds counts the weekends not cancelled ("Round 5 of 23").
type SeasonCalendar struct {
	Season int `json:"season"`
	// weekends in the season's first calendar
	Planned int `json:"planned"`
	// weekends not cancelled
	Rounds int `json:"rounds"`
	// the last successful calendar check
	CheckedAt *time.Time `json:"checked_at"`
	Weekends  []Weekend  `json:"weekends"`
}

type Weekend struct {
	// the round in the season's first calendar; null when added later
	PlannedRound *int `json:"planned_round"`
	// the championship round; null when not on the official schedule
	Round *int `json:"round"`
	// season-round, when the weekend has a round
	EventKey *string `json:"event_key"`
	Name     string  `json:"name"`
	Circuit  Circuit `json:"circuit"`
	// race date, YYYY-MM-DD
	Date string `json:"date"`
	// session start times (UTC); empty for seasons known only from their results
	Sessions []Session `json:"sessions"`
	// planned or added
	Origin string `json:"origin"`
	// run, upcoming or cancelled
	Status string `json:"status"`
}

type Session struct {
	Name     string    `json:"name"`
	StartUTC time.Time `json:"start_utc"`
}

type Circuit struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Locality    string `json:"locality"`
	Country     string `json:"country"`
	CountryCode string `json:"country_code"`
	// the circuit's three-letter code (SIL)
	Code      string   `json:"code"`
	Latitude  *float64 `json:"latitude"`
	Longitude *float64 `json:"longitude"`
	// the circuit's id in bacinger/f1-circuits, when it has one
	BacingerID *string `json:"bacinger_id"`
	// its time zone (Europe/London); null for a circuit without a weather record
	Timezone *string `json:"timezone"`
	// the drawing of the layout last raced there; null when it never was
	Drawing *string `json:"drawing"`
}

// CheckResult answers the admin's "check the calendar now".
type CheckResult struct {
	Summary string `json:"summary"`
}

// Contracts are the published response schemas of the calendar routes.
var Contracts = map[string]any{
	"season-calendar":             SeasonCalendar{},
	"calendar-check":              CheckResult{},
	"calendar-venues":             VenuesResponse{},
	"calendar-build":              BuildResponse{},
	"calendar-build-request":      BuildRequest{},
	"calendar-order":              OrderResponse{},
	"calendar-order-request":      OrderRequest{},
	"calendar-saved":              SavedCalendar{},
	"calendar-list":               CalendarList{},
	"calendar-saved-ref":          SavedRef{},
	"calendar-document":           Document{},
	"circuit-rain":                Rain{},
	"calendar-simulation":         Simulation{},
	"calendar-simulation-request": SimulationRequest{},
	"calendar-routes":             SeasonRoutes{},
	"calendar-season-route":       SeasonRoute{},
}

// ---- reading -------------------------------------------------------------------------

func (c *Calendar) Season(ctx context.Context, season int, now time.Time) (SeasonCalendar, error) {
	out := SeasonCalendar{Season: season, Weekends: []Weekend{}}
	rows, err := c.pool.Query(ctx, `
		select e.planned_round, e.round, e.name, e.race_date, e.sessions, e.origin, e.on_schedule,
		       c.id, c.name, c.locality, c.country, c.country_code, c.latitude, c.longitude, c.bacinger_id,
		       (select min(w.timezone) from analysis.circuit_climate_current w where w.circuit_id = c.id),
		       (select nullif(l.f1db_layout, '') from analysis.event_circuits_current l where l.circuit_id = c.id order by l.event_key desc limit 1)
		from ref.calendar_events e join ref.circuits c on c.id = e.circuit_id
		where e.season = $1 order by e.race_date, e.id`, season)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var rs []row
	for rows.Next() {
		var w Weekend
		var date time.Time
		var sessions []byte
		var onSchedule bool
		ci := &w.Circuit
		if err := rows.Scan(&w.PlannedRound, &w.Round, &w.Name, &date, &sessions, &w.Origin, &onSchedule,
			&ci.ID, &ci.Name, &ci.Locality, &ci.Country, &ci.CountryCode, &ci.Latitude, &ci.Longitude, &ci.BacingerID, &ci.Timezone, &ci.Drawing); err != nil {
			return out, err
		}
		ci.Code = circuits.Code(ci.ID)
		if err := json.Unmarshal(sessions, &w.Sessions); err != nil {
			return out, err
		}
		w.Date = date.Format(time.DateOnly)
		if w.Round != nil {
			k := fmt.Sprintf("%d-%02d", season, *w.Round)
			w.EventKey = &k
		}
		out.Weekends = append(out.Weekends, w)
		rs = append(rs, row{Round: w.Round, RaceDate: date, OnSchedule: onSchedule})
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Weekends) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no calendar for %d", season)
	}
	results := map[string]bool{}
	keys, err := c.pool.Query(ctx, `
		select distinct event_key from analysis.event_results_current where season = $1 and session = 'race'`, season)
	if err != nil {
		return out, err
	}
	for keys.Next() {
		var k string
		if err := keys.Scan(&k); err != nil {
			return out, err
		}
		if !sealed.Is(k) {
			results[k] = true
		}
	}
	if err := keys.Err(); err != nil {
		return out, err
	}
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	for i, s := range statuses(season, rs, results, sealed.Is, today) {
		out.Weekends[i].Status = s
		if out.Weekends[i].Origin == "planned" {
			out.Planned++
		}
		if s != Cancelled {
			out.Rounds++
		}
	}
	err = c.pool.QueryRow(ctx, `select max(finished_at) from ref.calendar_checks where ok`).Scan(&out.CheckedAt)
	return out, err
}

// ---- routes and the weekly check -----------------------------------------------------

func (c *Calendar) Routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/seasons/{season}/calendar", func(w http.ResponseWriter, r *http.Request) {
		season, err := strconv.Atoi(r.PathValue("season"))
		if err != nil || season < 1950 || season > 2100 {
			web.Fail(w, r, web.Errorf(http.StatusUnprocessableEntity, "invalid_season", "season must be a year from 1950"))
			return
		}
		out, err := c.Season(r.Context(), season, clock.Now())
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=300")
		web.JSON(w, http.StatusOK, out)
	})
	c.buildRoute(mux)
	c.orderRoute(mux)
	c.savedRoutes(mux)
	c.simulateRoute(mux)
	c.rainRoute(mux)
	c.seasonRoutes(mux)
	c.icsRoutes(mux)
	// the builder's venues with their climate by weekend and the rules
	mux.HandleFunc("GET /api/v1/calendar/venues", func(w http.ResponseWriter, r *http.Request) {
		out, err := c.Venues(r.Context(), clock.Now())
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=300")
		web.JSON(w, http.StatusOK, out)
	})
	// the admin's "add calendar": check the official schedule now (a new season's first
	// import is its planned calendar)
	mux.Handle("POST /api/v1/admin/calendar/check", web.NoStore(auth.RequireAdmin(func(w http.ResponseWriter, r *http.Request) {
		summary, err := c.Check(r.Context(), clock.Now())
		if err != nil {
			web.Fail(w, r, web.Errorf(http.StatusBadGateway, "calendar_check_failed", "%s", err.Error()))
			return
		}
		web.JSON(w, http.StatusOK, CheckResult{Summary: summary})
	})))
}

// checkEvery: the calendar is checked at every start, then once this long after the last
// successful check (looked at hourly, so a laptop that sleeps catches up when it wakes).
const checkEvery = 7 * 24 * time.Hour

// Keep checks the calendar now and then weekly until ctx ends, and keeps the season routes up to date hourly. A failed
// check is retried at the next hourly look.
func (c *Calendar) Keep(ctx context.Context) {
	if clock.Replay() {
		return // its calendar is the one it was made with
	}
	run := func() {
		summary, err := c.Check(ctx, clock.Now())
		if err != nil {
			if ctx.Err() == nil {
				slog.Warn("calendar check", "err", err, "summary", summary)
			}
			return
		}
		slog.Info("calendar check", "summary", summary)
	}
	run()
	c.keepRoutes(ctx)
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		var last *time.Time
		if err := c.pool.QueryRow(ctx, `select max(finished_at) from ref.calendar_checks where ok`).Scan(&last); err != nil {
			continue
		}
		if last == nil || time.Since(*last) >= checkEvery {
			run()
		}
		// the climate behind the rules can change with any analysis run: seasons whose inputs did not change are skipped
		c.keepRoutes(ctx)
	}
}
