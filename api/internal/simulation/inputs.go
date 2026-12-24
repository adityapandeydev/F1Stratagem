// Package simulation writes the files the prediction engine reads to simulate fan calendars and driver swaps. It reads files
// only, never the database; the season files of the swap come from the analysis package.
package simulation

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aditya/f1stratagem/api/internal/calendar"
	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// FirstSeason has the first measured race pace: nothing before it can be replayed.
const FirstSeason = 2018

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
	return File[T]{schema, asOf, hex.EncodeToString(sum[:]), sealed.Events, rows}, nil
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

// Retirement is a car that did not see the end of a race or sprint. Cause: "mechanical", "collision", "crash alone" (no other car
// named; not always the driver's mistake) or "other" (tyres, withdrawn, unwell, not known). Started false: it never took the start.
type Retirement struct {
	Event   string `json:"event_key"`
	Session string `json:"session"`
	Driver  string `json:"driver_id"`
	Team    string `json:"team_id"`
	Started bool   `json:"started"`
	Laps    int    `json:"laps_completed"`
	Cause   string `json:"cause"`
	Words   string `json:"cause_words"`
	Source  string `json:"source"`
}

// Penalty is a drop on the grid. BelongsTo "car": parts, settings, work on it. "driver": an offence.
type Penalty struct {
	Event      string `json:"event_key"`
	Session    string `json:"session"`
	Driver     string `json:"driver_id"`
	Team       string `json:"team_id"`
	Places     *int   `json:"places"`
	BackOfGrid bool   `json:"back_of_grid"`
	PitLane    bool   `json:"pit_lane"`
	BelongsTo  string `json:"belongs_to"`
	Reason     string `json:"reason"`
	Source     string `json:"source"`
}

// causesSource: where the causes of the retirements come from.
const causesSource = "F1DB race and sprint results, corrected from reports (f1data config/retirements)"

// cause names what ended a race, from the group its words belong to and the words.
func cause(group, words string) string {
	switch {
	case group == "broke":
		return "mechanical"
	case group == "crash" && strings.Contains(strings.ToLower(words), "collision"):
		return "collision"
	case group == "crash":
		return "crash alone"
	}
	return "other"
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

// Retirements of every Grand Prix and sprint. A sprint has the words of its causes only: they mean what they mean in the Grands Prix,
// and one never used there is "other".
func Retirements(ctx context.Context, pool *pgxpool.Pool) ([]Retirement, error) {
	rows, err := pool.Query(ctx, `
		with groups as (select lower(cause) words, min(outcome) outcome from analysis.reliability_current where cause is not null group by 1)
		select r.event_key, 'race', r.driver_id, r.constructor_id, r.started, coalesce(e.laps, 0)::int, r.outcome, coalesce(r.cause, ''), $3::text
		from analysis.reliability_current r
		left join analysis.event_results_current e on e.event_key = r.event_key and e.driver_id = r.driver_id and e.session = 'race'
		where r.season >= $1 and r.outcome <> 'ran' and not (r.event_key = any($2))
		union all
		select e.event_key, 'sprint', e.driver_id, e.constructor_id, e.position_text <> 'W', coalesce(e.laps, 0)::int,
		       coalesce(g.outcome, h.outcome, 'other'), coalesce(d.cause, ''), $3::text
		from analysis.event_results_current e
		left join analysis.race_event_drivers_current d on d.driver_id = e.driver_id and d.session_id like e.event_key || '-%' and right(d.session_id, 1) <> '5'
		left join groups g on g.words = lower(d.cause)
		left join groups h on h.words = lower(d.status)
		where e.season >= $1 and e.session = 'sprint' and e.position_text in ('R', 'W') and not (e.event_key = any($2))
		order by 1, 2, 4, 3`, FirstSeason, sealed.Events, causesSource)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Retirement])
	for i := range out {
		out[i].Cause = cause(out[i].Cause, out[i].Words)
	}
	return out, err
}

func Penalties(ctx context.Context, pool *pgxpool.Pool) ([]Penalty, error) {
	rows, err := pool.Query(ctx, `select event_key, session, driver_id, team_id, places, back_of_grid, pit_lane, whose, reason, source
		from analysis.grid_penalties_current where season >= $1 and not (event_key = any($2))
		order by event_key, session, team_id, driver_id, whose, reason, source`, FirstSeason, sealed.Events)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Penalty])
}

// Files: the four inputs beside the swap's season files, by file name.
func Files(ctx context.Context, pool *pgxpool.Pool) (map[string]any, error) {
	var asOf string
	if err := pool.QueryRow(ctx, `select max(event_key) from analysis.event_results_current where session = 'race' and not (event_key = any($1))`, sealed.Events).
		Scan(&asOf); err != nil {
		return nil, err
	}
	out := map[string]any{}
	if err := add(ctx, pool, out, "venues.json", "simulation-venues/1", asOf, Venues); err != nil {
		return nil, err
	}
	if err := add(ctx, pool, out, "climate.json", "simulation-climate/1", asOf, Climate); err != nil {
		return nil, err
	}
	if err := add(ctx, pool, out, "retirements.json", "simulation-retirements/1", asOf, Retirements); err != nil {
		return nil, err
	}
	return out, add(ctx, pool, out, "grid-penalties.json", "simulation-grid-penalties/1", asOf, Penalties)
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
