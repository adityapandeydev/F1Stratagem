package analysis

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// QualiRun is one qualifying run's quickest lap: its part of qualifying (Q1-Q3, SQ1-SQ3; null when not established), its
// run number within that part, when it started (s from the session start), lap and sector times, tyre, and whether another
// car was within 2 s ahead at a timing line (free = no).
type QualiRun struct {
	Segment  *string  `json:"segment"`
	Run      int      `json:"run"`
	StartedS float64  `json:"started_s"`
	LapTimeS float64  `json:"lap_time_s"`
	S1S      *float64 `json:"s1_s"`
	S2S      *float64 `json:"s2_s"`
	S3S      *float64 `json:"s3_s"`
	Compound string   `json:"compound"`
	Free     bool     `json:"free"`
}

// QualiRunDriver lists a driver's runs in the order they were run.
type QualiRunDriver struct {
	Driver LapDriver  `json:"driver"`
	Runs   []QualiRun `json:"runs"`
}

// QualiRunTrace is one run lap of the chosen driver every StepM metres of the session's reference lap (the same as the
// measured laps): speed (km/h), throttle (%), time from the line (s).
type QualiRunTrace struct {
	Segment  *string   `json:"segment"`
	Run      int       `json:"run"`
	StepM    float64   `json:"step_m"`
	Speed    []float64 `json:"speed"`
	Throttle []float64 `json:"throttle"`
	TimeS    []float64 `json:"time_s"`
}

type QualiRunsResponse struct {
	Event   history.Event    `json:"event"`
	Session string           `json:"session"`
	Drivers []QualiRunDriver `json:"drivers"`
	Traces  []QualiRunTrace  `json:"traces"`
	// LeftOut: runs whose lap is not shown, each with its reason ("RUS Q1 run 1: ...").
	LeftOut []string `json:"left_out"`
}

// QualiRuns: every driver's runs in a qualifying session, and the run laps' traces of one driver (id or code) when given.
func (s *Store) QualiRuns(ctx context.Context, event, session, driver string) (QualiRunsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return QualiRunsResponse{}, err
	}
	out := QualiRunsResponse{Event: ev, Session: session, Drivers: []QualiRunDriver{}, Traces: []QualiRunTrace{}, LeftOut: []string{}}
	if err := s.pool.QueryRow(ctx, `select coalesce(run_left_out, '{}') from analysis.corner_sessions_current where event_key = $1 and session = $2 and measured`,
		event, session).Scan(&out.LeftOut); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `select coalesce(t.driver_id, t.driver_code), t.driver_code, t.driver_number, coalesce(t.team_id, ''),
		t.team_name, t.segment, t.run, t.started_s, t.lap_time_s, t.s1_s, t.s2_s, t.s3_s, t.compound, t.free, t.step_m,
		case when $3 <> '' and (lower(t.driver_code) = $3 or t.driver_id = $3) then t.speed::float8[] end,
		case when $3 <> '' and (lower(t.driver_code) = $3 or t.driver_id = $3) then t.throttle::float8[] end,
		case when $3 <> '' and (lower(t.driver_code) = $3 or t.driver_id = $3) then t.time_s::float8[] end
		from analysis.corner_run_laps_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
		where c.event_key = $1 and c.session = $2 and c.measured
		order by t.driver_number, t.started_s`, event, session, driver)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	idx := map[string]int{}
	order := []string{}
	for rows.Next() {
		var (
			d                      LapDriver
			q                      QualiRun
			step                   float64
			speed, throttle, timeS []float64
		)
		if err := rows.Scan(&d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &q.Segment, &q.Run, &q.StartedS, &q.LapTimeS,
			&q.S1S, &q.S2S, &q.S3S, &q.Compound, &q.Free, &step, &speed, &throttle, &timeS); err != nil {
			return out, err
		}
		k, ok := idx[d.Number]
		if !ok {
			k = len(out.Drivers)
			idx[d.Number] = k
			order = append(order, d.Number)
			out.Drivers = append(out.Drivers, QualiRunDriver{Driver: d, Runs: []QualiRun{}})
		}
		out.Drivers[k].Runs = append(out.Drivers[k].Runs, q)
		if speed != nil {
			out.Traces = append(out.Traces, QualiRunTrace{Segment: q.Segment, Run: q.Run, StepM: step, Speed: speed, Throttle: throttle, TimeS: timeS})
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Drivers) == 0 && len(out.LeftOut) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no measured %s runs for %s", session, event)
	}
	return out, nil
}
