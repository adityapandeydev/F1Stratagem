package calendar

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/clock"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// The chance of rain at a circuit for a session: from a week before the weekend the forecast for the session's hours, before
// that the 30-year record of the time of year.

const (
	// the forecast is used from this long before the session: a week before a weekend's first day for its race
	forecastFrom = 9 * 24 * time.Hour
	// the hours of a session that count (a race is at most 2 hours of running)
	sessionHours = 2 * time.Hour
	// a circuit's forecast is fetched again after this long, and still used this long when the fetch fails
	forecastFresh = time.Hour
	forecastStale = 6 * time.Hour
	// after a failed fetch, the next try
	forecastRetry = 5 * time.Minute
)

// Rain is the chance of rain at a circuit for one session.
type Rain struct {
	Circuit string `json:"circuit"`
	// the session's start (UTC)
	At time.Time `json:"at"`
	// percent: the forecast's highest hourly chance in the session's hours, or the share of days with 1 mm or more
	Chance int `json:"chance"`
	// forecast or climate
	Source string `json:"source"`
	// when the forecast was fetched; null for the climate
	FetchedAt *time.Time `json:"fetched_at"`
}

type rainHour struct {
	// the end of the hour the chance is for
	end    time.Time
	chance float64
}

type rainForecast struct {
	hours          []rainHour
	fetched, tried time.Time
}

// rainCache: every circuit's forecast behind its own lock, so a slow fetch holds up only the readers of that circuit.
type rainCache struct {
	mu sync.Mutex
	by map[string]*rainEntry
}

type rainEntry struct {
	mu sync.Mutex
	f  rainForecast
}

func (c *rainCache) entry(circuit string) *rainEntry {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.by[circuit]
	if !ok {
		if c.by == nil {
			c.by = map[string]*rainEntry{}
		}
		e = &rainEntry{}
		c.by[circuit] = e
	}
	return e
}

// chanceIn: the highest hourly chance of the hours that overlap from..to; false when the forecast does not cover them all.
func chanceIn(hours []rainHour, from, to time.Time) (int, bool) {
	best, covered := -1.0, from
	for _, h := range hours {
		if start := h.end.Add(-time.Hour); h.end.After(from) && start.Before(to) {
			if start.After(covered) {
				return 0, false
			}
			best, covered = math.Max(best, h.chance), h.end
		}
	}
	if best < 0 || covered.Before(to) {
		return 0, false
	}
	return int(math.Round(best)), true
}

// forecast: the circuit's hourly chance of rain, fetched at most once an hour for everyone. The fetch goes on when the visitor
// who started it leaves: its answer is for everyone.
func (c *Calendar) forecast(ctx context.Context, circuit string, lat, lon float64, now time.Time) (rainForecast, error) {
	e := c.rain.entry(circuit)
	e.mu.Lock()
	defer e.mu.Unlock()
	f := e.f
	if now.Sub(f.fetched) < forecastFresh {
		return f, nil
	}
	usable := now.Sub(f.fetched) < forecastStale
	if now.Sub(f.tried) < forecastRetry {
		if usable {
			return f, nil
		}
		return f, errors.New("the last fetch failed")
	}
	q := url.Values{"latitude": {fmt.Sprintf("%.4f", lat)}, "longitude": {fmt.Sprintf("%.4f", lon)}, "hourly": {"precipitation_probability"},
		"forecast_days": {"11"}, "timezone": {"UTC"}, "timeformat": {"unixtime"}}
	var body struct {
		Hourly struct {
			Time   []int64    `json:"time"`
			Chance []*float64 `json:"precipitation_probability"`
		} `json:"hourly"`
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	err := c.get(ctx, c.src.Forecast+"?"+q.Encode(), &body)
	if err == nil && (len(body.Hourly.Time) == 0 || len(body.Hourly.Time) != len(body.Hourly.Chance)) {
		err = errors.New("the forecast has no hours")
	}
	if err != nil {
		slog.Warn("rain forecast", "circuit", circuit, "err", err)
		f.tried = now
		e.f = f
		if usable {
			return f, nil
		}
		return f, err
	}
	f = rainForecast{fetched: now, tried: now}
	for i, t := range body.Hourly.Time {
		if p := body.Hourly.Chance[i]; p != nil {
			f.hours = append(f.hours, rainHour{end: time.Unix(t, 0).UTC(), chance: *p})
		}
	}
	e.f = f
	return f, nil
}

// Rain: the chance of rain at a circuit for the session starting at `at`.
func (c *Calendar) Rain(ctx context.Context, circuit string, at, now time.Time) (Rain, error) {
	out := Rain{Circuit: circuit, At: at}
	if !at.Add(sessionHours).After(now) || at.After(now.AddDate(2, 0, 0)) {
		return out, web.Errorf(http.StatusUnprocessableEntity, "invalid_at", "at must be a session that is not over, at most two years ahead")
	}
	var lat, lon *float64
	err := c.pool.QueryRow(ctx, `select latitude, longitude from ref.circuits where id = $1`, circuit).Scan(&lat, &lon)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no circuit %q", circuit)
	}
	if err != nil {
		return out, err
	}
	// a replay of a past weekend has no forecast to ask for: today's knows nothing of those hours
	if !clock.Replay() && at.Sub(now) <= forecastFrom && lat != nil && lon != nil {
		if f, err := c.forecast(ctx, circuit, *lat, *lon, now); err == nil {
			from := at
			if now.After(from) {
				from = now
			}
			if chance, ok := chanceIn(f.hours, from, at.Add(sessionHours)); ok {
				out.Chance, out.Source, out.FetchedAt = chance, "forecast", &f.fetched
				return out, nil
			}
		}
	}
	var share float64
	err = c.pool.QueryRow(ctx, `select rain_day_share from analysis.circuit_climate_current where circuit_id = $1 and weekend = $2`, circuit, weekendOf(at)).Scan(&share)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no climate for %s at that time of year", circuit)
	}
	if err != nil {
		return out, err
	}
	out.Chance, out.Source = int(math.Round(share*100)), "climate"
	return out, nil
}

func (c *Calendar) rainRoute(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/circuits/{circuit}/rain", func(w http.ResponseWriter, r *http.Request) {
		at, err := time.Parse(time.RFC3339, r.URL.Query().Get("at"))
		if err != nil {
			web.Fail(w, r, web.Errorf(http.StatusUnprocessableEntity, "invalid_at", "at must be a session start like 2027-03-14T15:00:00Z"))
			return
		}
		out, err := c.Rain(r.Context(), r.PathValue("circuit"), at.UTC(), clock.Now())
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=300")
		web.JSON(w, http.StatusOK, out)
	})
}
