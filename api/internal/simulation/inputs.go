// Package simulation writes the files the prediction engine reads to simulate fan calendars. It reads files only, never the database.
package simulation

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/calendar"
	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// File is one input: the same rows give the same fingerprint.
type File[T any] struct {
	Schema      string   `json:"schema"`
	AsOf        string   `json:"as_of_event"`
	Fingerprint string   `json:"fingerprint"`
	Sealed      []string `json:"sealed_excluded"`
	Rows        []T      `json:"rows"`
}

func file[T any](schema, asOf string, rows []T) (File[T], error) {
	if rows == nil {
		rows = []T{}
	}
	body, err := json.Marshal(rows)
	if err != nil {
		return File[T]{}, err
	}
	sum := sha256.Sum256(append([]byte(schema+"\n"), body...))
	return File[T]{schema, asOf, hex.EncodeToString(sum[:]), sealed.Events(), rows}, nil
}

// Venue is a Grand Prix as it would be at a circuit today, on the layout last raced on. LapBasis "measured": race laps since 2018;
// "estimated": from its qualifying times. The lap is a typical clean dry race lap of the cars of CarsOf; the SD is that of the lap
// against the truth, from races and circuits the figure did not know.
type Venue struct {
	Circuit    string  `json:"circuit_id"`
	Layout     string  `json:"layout"`
	LastSeason int     `json:"last_season"`
	LapKm      float64 `json:"lap_km"`
	RaceLaps   int     `json:"race_laps"`
	LapsBasis  string  `json:"race_laps_basis"`
	LapSeconds float64 `json:"lap_seconds"`
	LapBasis   string  `json:"lap_basis"`
	LapSD      float64 `json:"lap_seconds_sd"`
	CarsOf     int     `json:"cars_of"`
}

// ClimateWeekend is one circuit on one weekend of the calendar builder. RainDay: the share of days with 1 mm of rain or more.
type ClimateWeekend struct {
	Circuit string  `json:"circuit_id"`
	Weekend int     `json:"weekend"`
	RainDay float64 `json:"rain_day_chance"`
	Blocked bool    `json:"blocked"`
	Reason  string  `json:"reason,omitempty"`
}

// within90 is the number of SDs either way that hold 90 % of a normal spread.
const within90 = 1.645

// Venues: every circuit of the calendar builder.
func Venues(ctx context.Context, pool *pgxpool.Pool) ([]Venue, error) {
	rows, err := pool.Query(ctx, `select circuit_id, layout, last_season, length_km, laps, laps_basis, lap_s, lap_basis,
		lap_s * lap_error_pct / 100 / $1, cars_of from analysis.circuit_race_laps_current order by circuit_id`, within90)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Venue])
}

// Climate: every circuit on every weekend, with the builder's own rule for a closed one.
func Climate(ctx context.Context, pool *pgxpool.Pool) ([]ClimateWeekend, error) {
	v, err := calendar.New(pool, calendar.DefaultSources()).Venues(ctx, time.Now().UTC())
	if err != nil {
		return nil, err
	}
	out := []ClimateWeekend{}
	for _, c := range v.Venues {
		if c.Unavailable != nil {
			return nil, fmt.Errorf("%s: %s", c.ID, *c.Unavailable)
		}
		for _, w := range c.Climate {
			x := ClimateWeekend{Circuit: c.ID, Weekend: w.Weekend, RainDay: w.RainDays, Blocked: w.Status == "blocked"}
			if x.Blocked {
				x.Reason = w.Why[0]
			}
			out = append(out, x)
		}
	}
	return out, nil
}

// Files: both inputs, by file name.
func Files(ctx context.Context, pool *pgxpool.Pool) (map[string]any, error) {
	var asOf string
	if err := pool.QueryRow(ctx, `select max(event_key) from analysis.event_results_current where session = 'race' and not (event_key = any($1))`, sealed.Events()).
		Scan(&asOf); err != nil {
		return nil, err
	}
	out := map[string]any{}
	if err := add(ctx, pool, out, "venues.json", "simulation-venues/1", asOf, Venues); err != nil {
		return nil, err
	}
	return out, add(ctx, pool, out, "climate.json", "simulation-climate/1", asOf, Climate)
}

func add[T any](ctx context.Context, pool *pgxpool.Pool, out map[string]any, name, schema, asOf string, read func(context.Context, *pgxpool.Pool) ([]T, error)) error {
	rows, err := read(ctx, pool)
	if err != nil {
		return fmt.Errorf("%s: %w", name, err)
	}
	if len(rows) == 0 {
		return fmt.Errorf("%s: nothing measured yet", name)
	}
	out[name], err = file(schema, asOf, rows)
	return err
}
