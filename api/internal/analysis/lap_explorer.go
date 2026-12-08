package analysis

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
	"github.com/jackc/pgx/v5"
)

// The lap explorer: every measured qualifying lap of a session (each driver's quickest clean lap in free air, and each run's
// quickest lap), laid every 10 m of the session's reference lap with speed, throttle, brake, gear, time and height.

// ExplorerSeason lists a season's qualifying and sprint qualifying sessions and whether their laps were measured.
type ExplorerSeason struct {
	Season   int                   `json:"season"`
	Sessions []ExplorerSessionInfo `json:"sessions"`
}

type ExplorerSessionInfo struct {
	EventKey string `json:"event_key"`
	Round    int    `json:"round"`
	Name     string `json:"name"`
	Session  string `json:"session"`
	Measured bool   `json:"measured"`
	// why the session's laps were not measured (wet running, no telemetry...)
	Reason *string `json:"reason"`
}

// ExplorerLap is a lap that can be explored: B<car number> = the driver's quickest clean lap in free air; R<car number>.<part>.<run>
// = a run's quickest lap (part Q1-Q3, SQ1-SQ3, or x when the part is not known).
type ExplorerLap struct {
	ID     string    `json:"id"`
	Driver LapDriver `json:"driver"`
	// the driver's full name (the code when unknown)
	Name     string  `json:"name"`
	Kind     string  `json:"kind"`
	Segment  *string `json:"segment"`
	Run      *int    `json:"run"`
	LapTimeS float64 `json:"lap_time_s"`
	Compound *string `json:"compound"`
	// another car within 2 s ahead at a timing line (run laps only)
	Traffic bool `json:"traffic"`
	// qualifying classification of the driver (qualifying only)
	Position *int `json:"position"`
}

// ExplorerTrace is an explored lap every StepM metres of the reference lap.
type ExplorerTrace struct {
	ID       string     `json:"id"`
	StepM    float64    `json:"step_m"`
	Speed    []float64  `json:"speed"`
	Throttle []float64  `json:"throttle"`
	TimeS    []float64  `json:"time_s"`
	Brake    []*float64 `json:"brake"`
	Gear     []*int     `json:"gear"`
	HeightM  []*float64 `json:"height_m"`
}

type LapExplorerResponse struct {
	Event    history.Event `json:"event"`
	Session  string        `json:"session"`
	LengthM  float64       `json:"length_m"`
	Sector1M *float64      `json:"sector1_m"`
	Sector2M *float64      `json:"sector2_m"`
	Laps     []ExplorerLap `json:"laps"`
	// the asked laps' traces (by default the two quickest drivers' laps)
	Traces []ExplorerTrace `json:"traces"`
	// drivers left out of the measurement, with the reason
	LeftOut []string `json:"left_out"`
}

var explorerLapRe = regexp.MustCompile(`^(B[0-9]{1,3}|R[0-9]{1,3}\.[A-Za-z0-9]{1,3}\.[0-9]{1,2})$`)

// LapExplorerSeason: the season's measured and unmeasured qualifying sessions.
func (s *Store) LapExplorerSeason(ctx context.Context, season int) (ExplorerSeason, error) {
	out := ExplorerSeason{Season: season, Sessions: []ExplorerSessionInfo{}}
	rows, err := s.pool.Query(ctx, `select c.event_key, c.round, coalesce(e.name, c.event_key), c.session, c.measured, c.reason
		from analysis.corner_sessions_current c
		left join lateral (select race_name as name from analysis.event_results_current r where r.event_key = c.event_key limit 1) e on true
		where c.season = $1 order by c.round, c.session desc`, season)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var x ExplorerSessionInfo
		if err := rows.Scan(&x.EventKey, &x.Round, &x.Name, &x.Session, &x.Measured, &x.Reason); err != nil {
			return out, err
		}
		if sealed.Is(x.EventKey) {
			continue
		}
		out.Sessions = append(out.Sessions, x)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Sessions) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no measured qualifying laps in %d", season)
	}
	return out, nil
}

// LapExplorer: the session's laps, and the traces of the asked lap ids (at most 3).
func (s *Store) LapExplorer(ctx context.Context, event, session string, ids []string) (LapExplorerResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return LapExplorerResponse{}, err
	}
	out := LapExplorerResponse{Event: ev, Session: session, Laps: []ExplorerLap{}, Traces: []ExplorerTrace{}, LeftOut: []string{}}
	var (
		measured bool
		reason   *string
		length   *float64
	)
	err = s.pool.QueryRow(ctx, `select measured, reason, length_m, sector1_m, sector2_m, coalesce(left_out, '{}')
		from analysis.corner_sessions_current where event_key = $1 and session = $2`, event, session).
		Scan(&measured, &reason, &length, &out.Sector1M, &out.Sector2M, &out.LeftOut)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s laps measured for %s", strings.ReplaceAll(session, "_", " "), event)
	}
	if err != nil {
		return out, err
	}
	if !measured {
		why := "not measured"
		if reason != nil {
			why = *reason
		}
		return out, web.Errorf(http.StatusNotFound, "not_measured", "%s", why)
	}
	if length != nil {
		out.LengthM = *length
	}
	// full names by driver id
	names := map[string]string{}
	nrows, err := s.pool.Query(ctx, `select distinct driver_id, driver_given_name || ' ' || driver_family_name from analysis.event_results_current
		where season = $1 and driver_given_name is not null`, ev.Season)
	if err != nil {
		return out, err
	}
	for nrows.Next() {
		var d, n string
		if err := nrows.Scan(&d, &n); err != nil {
			nrows.Close()
			return out, err
		}
		names[d] = n
	}
	nrows.Close()
	name := func(d LapDriver) string {
		if n, ok := names[d.ID]; ok {
			return n
		}
		return d.Code
	}
	// qualifying classification by driver id
	pos := map[string]int{}
	if session == "qualifying" {
		rows, err := s.pool.Query(ctx, `select driver_id, position from analysis.qualifying_results_current where event_key = $1 and position is not null`, event)
		if err != nil {
			return out, err
		}
		for rows.Next() {
			var d string
			var p int
			if err := rows.Scan(&d, &p); err != nil {
				rows.Close()
				return out, err
			}
			pos[d] = p
		}
		rows.Close()
	}
	// each driver's quickest clean lap
	rows, err := s.pool.Query(ctx, `select coalesce(t.driver_id, t.driver_code), t.driver_code, t.driver_number, coalesce(t.team_id, ''), t.team_name,
		t.lap_time_s from analysis.corner_driver_traces_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
		where c.event_key = $1 and c.session = $2 order by t.lap_time_s`, event, session)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var l ExplorerLap
		d := &l.Driver
		if err := rows.Scan(&d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &l.LapTimeS); err != nil {
			rows.Close()
			return out, err
		}
		l.ID, l.Kind, l.Name = "B"+d.Number, "best", name(*d)
		if p, ok := pos[d.ID]; ok {
			l.Position = &p
		}
		out.Laps = append(out.Laps, l)
	}
	rows.Close()
	// each run's quickest lap
	rows, err = s.pool.Query(ctx, `select coalesce(t.driver_id, t.driver_code), t.driver_code, t.driver_number, coalesce(t.team_id, ''), t.team_name,
		t.segment, t.run, t.lap_time_s, t.compound, not t.free
		from analysis.corner_run_laps_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
		where c.event_key = $1 and c.session = $2 order by t.driver_number, t.started_s`, event, session)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var l ExplorerLap
		var run int
		d := &l.Driver
		if err := rows.Scan(&d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &l.Segment, &run, &l.LapTimeS, &l.Compound, &l.Traffic); err != nil {
			rows.Close()
			return out, err
		}
		seg := "x"
		if l.Segment != nil {
			seg = *l.Segment
		}
		l.ID, l.Kind, l.Run, l.Name = fmt.Sprintf("R%s.%s.%d", d.Number, seg, run), "run", &run, name(*d)
		out.Laps = append(out.Laps, l)
	}
	rows.Close()
	if len(ids) == 0 {
		for _, l := range out.Laps {
			if l.Kind == "best" && len(ids) < 2 {
				ids = append(ids, l.ID)
			}
		}
	}
	for _, id := range ids {
		t, err := s.explorerTrace(ctx, event, session, id)
		if err != nil {
			return out, err
		}
		out.Traces = append(out.Traces, t)
	}
	return out, nil
}

func (s *Store) explorerTrace(ctx context.Context, event, session, id string) (ExplorerTrace, error) {
	t := ExplorerTrace{ID: id}
	var row pgx.Row
	if strings.HasPrefix(id, "B") {
		row = s.pool.QueryRow(ctx, `select t.step_m, t.speed, t.throttle, t.time_s, t.brake::float8[], t.gear::int[], t.height_m::float8[]
			from analysis.corner_driver_traces_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
			where c.event_key = $1 and c.session = $2 and t.driver_number = $3`, event, session, id[1:])
	} else {
		p := strings.Split(id[1:], ".")
		run, _ := strconv.Atoi(p[2])
		seg := p[1]
		row = s.pool.QueryRow(ctx, `select t.step_m, t.speed::float8[], t.throttle::float8[], t.time_s::float8[], t.brake::float8[], t.gear::int[], t.height_m::float8[]
			from analysis.corner_run_laps_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
			where c.event_key = $1 and c.session = $2 and t.driver_number = $3 and coalesce(t.segment, 'x') = $4 and t.run = $5`,
			event, session, p[0], seg, run)
	}
	err := row.Scan(&t.StepM, &t.Speed, &t.Throttle, &t.TimeS, &t.Brake, &t.Gear, &t.HeightM)
	if errors.Is(err, pgx.ErrNoRows) {
		return t, web.Errorf(http.StatusNotFound, "not_found", "no lap %s in %s %s", id, event, strings.ReplaceAll(session, "_", " "))
	}
	if t.Brake == nil {
		t.Brake = []*float64{}
	}
	if t.Gear == nil {
		t.Gear = []*int{}
	}
	if t.HeightM == nil {
		t.HeightM = []*float64{}
	}
	return t, err
}
