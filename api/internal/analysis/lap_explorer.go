package analysis

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
	"github.com/jackc/pgx/v5"
)

// The lap explorer: a weekend's laps laid every 10 m of their session's reference lap with speed, throttle, brake, gear,
// time and height. Qualifying and sprint qualifying: each driver's quickest clean lap in free air and each run's quickest
// lap (also in wet sessions, where the corner speeds themselves are not compared). Race and sprint (2025 on): every lap
// with car telemetry.

// ExplorerSeason lists a season's weekends and, per session, whether its laps can be explored.
type ExplorerSeason struct {
	Season   int               `json:"season"`
	Weekends []ExplorerWeekend `json:"weekends"`
}

type ExplorerWeekend struct {
	EventKey string                `json:"event_key"`
	Round    int                   `json:"round"`
	Name     string                `json:"name"`
	Sessions []ExplorerSessionInfo `json:"sessions"`
}

// ExplorerSessionInfo: qualifying, sprint_qualifying, sprint or race.
type ExplorerSessionInfo struct {
	Session string `json:"session"`
	// the session's laps were laid on a reference lap and can be explored
	Available bool `json:"available"`
	// wet running in the session (laps on intermediate or wet tyres can be explored; corner speeds are not compared)
	Wet bool `json:"wet"`
	// why the laps cannot be explored (no telemetry, too few drivers...)
	Reason *string `json:"reason"`
}

// ExplorerSession is an explorable session of the weekend with its reference lap.
type ExplorerSession struct {
	Session  string   `json:"session"`
	LengthM  float64  `json:"length_m"`
	Sector1M *float64 `json:"sector1_m"`
	Sector2M *float64 `json:"sector2_m"`
	Wet      bool     `json:"wet"`
	// drivers or laps left out, with the reason
	LeftOut []string `json:"left_out"`
}

// ExplorerDriver is a driver of the weekend, with the qualifying and race classification.
type ExplorerDriver struct {
	Driver LapDriver `json:"driver"`
	// the driver's full name (the code when unknown)
	Name          string `json:"name"`
	QualiPosition *int   `json:"quali_position"`
	RacePosition  *int   `json:"race_position"`
}

// ExplorerLap is a lap that can be explored. Its id starts with the session (q, sq, s, r): q:B<car> = the driver's quickest
// clean lap in free air; q:R<car>.<part>.<run> = a run's quickest lap (part Q1-Q3, SQ1-SQ3, or x when not known); r:<car>.<lap>
// = a race lap (s: for the sprint).
type ExplorerLap struct {
	ID      string `json:"id"`
	Session string `json:"session"`
	// the driver's car number (see drivers)
	Number string `json:"number"`
	// best, run or race
	Kind     string  `json:"kind"`
	Segment  *string `json:"segment"`
	Run      *int    `json:"run"`
	Lap      *int    `json:"lap"`
	LapTimeS float64 `json:"lap_time_s"`
	Compound *string `json:"compound"`
	// laps on these tyres at the end of the lap (race laps)
	TyreLife *int `json:"tyre_life"`
	Stint    *int `json:"stint"`
	// another car within 2 s ahead at a timing line (qualifying run laps only)
	Traffic bool `json:"traffic"`
	// qualifying: the driver's classification; race: the running position at the end of the lap
	Position *int `json:"position"`
	PitIn    bool `json:"pit_in"`
	PitOut   bool `json:"pit_out"`
	// the feed's track status codes during the lap (1 green, 2 yellow, 4 safety car, 5 red, 6/7 virtual safety car)
	TrackStatus *string `json:"track_status"`
}

// ExplorerTrace is an explored lap every StepM metres of its session's reference lap (LengthM long).
type ExplorerTrace struct {
	ID       string     `json:"id"`
	LengthM  float64    `json:"length_m"`
	StepM    float64    `json:"step_m"`
	Speed    []float64  `json:"speed"`
	Throttle []float64  `json:"throttle"`
	TimeS    []float64  `json:"time_s"`
	Brake    []*float64 `json:"brake"`
	Gear     []*int     `json:"gear"`
	HeightM  []*float64 `json:"height_m"`
}

type LapExplorerResponse struct {
	Event    history.Event     `json:"event"`
	Sessions []ExplorerSession `json:"sessions"`
	Drivers  []ExplorerDriver  `json:"drivers"`
	Laps     []ExplorerLap     `json:"laps"`
	// the asked laps' traces (by default the two quickest qualifiers' quickest laps)
	Traces []ExplorerTrace `json:"traces"`
}

var explorerLapRe = regexp.MustCompile(`^((q|sq):(B[0-9]{1,3}|R[0-9]{1,3}\.[A-Za-z0-9]{1,3}\.[0-9]{1,2})|(r|s):[0-9]{1,3}\.[0-9]{1,3})$`)

var sessionCodes = map[string]string{"qualifying": "q", "sprint_qualifying": "sq", "sprint": "s", "race": "r"}
var sessionOrder = map[string]int{"qualifying": 0, "sprint_qualifying": 1, "sprint": 2, "race": 3}

func sessionOfCode(code string) string {
	for s, c := range sessionCodes {
		if c == code {
			return s
		}
	}
	return ""
}

// raceWet: a race or sprint session (alias r) had laps on intermediate or wet tyres.
const raceWet = `exists (select 1 from analysis.race_lap_traces t where t.output_id = r.output_id and t.compound in ('INTERMEDIATE', 'WET'))`

// LapExplorerSeason: the season's weekends and their sessions' laps.
func (s *Store) LapExplorerSeason(ctx context.Context, season int) (ExplorerSeason, error) {
	out := ExplorerSeason{Season: season, Weekends: []ExplorerWeekend{}}
	rows, err := s.pool.Query(ctx, `with x as (
			select event_key, round, session, length_m is not null as available, coalesce(reason, '') like 'wet running%' as wet,
				nullif(reason, '') as reason from analysis.corner_sessions_current where season = $1
			union all
			select event_key, round, session, reason is null, `+raceWet+`, reason from analysis.race_lap_sessions_current r where season = $1)
		select x.event_key, x.round, coalesce(e.name, x.event_key), x.session, x.available, x.wet, x.reason
		from x left join lateral (select race_name as name from analysis.event_results_current r where r.event_key = x.event_key limit 1) e on true
		order by x.round`, season)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	at := map[string]int{}
	for rows.Next() {
		var (
			w ExplorerWeekend
			x ExplorerSessionInfo
		)
		if err := rows.Scan(&w.EventKey, &w.Round, &w.Name, &x.Session, &x.Available, &x.Wet, &x.Reason); err != nil {
			return out, err
		}
		if sealed.Is(w.EventKey) {
			continue
		}
		if x.Available {
			x.Reason = nil
		}
		k, ok := at[w.EventKey]
		if !ok {
			k = len(out.Weekends)
			at[w.EventKey] = k
			w.Sessions = []ExplorerSessionInfo{}
			out.Weekends = append(out.Weekends, w)
		}
		out.Weekends[k].Sessions = append(out.Weekends[k].Sessions, x)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	for _, w := range out.Weekends {
		sort.SliceStable(w.Sessions, func(i, j int) bool { return sessionOrder[w.Sessions[i].Session] < sessionOrder[w.Sessions[j].Session] })
	}
	if len(out.Weekends) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no explorable laps in %d", season)
	}
	return out, nil
}

// LapExplorer: the weekend's drivers, sessions and laps, and the traces of the asked lap ids (at most 3).
func (s *Store) LapExplorer(ctx context.Context, event string, ids []string) (LapExplorerResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return LapExplorerResponse{}, err
	}
	out := LapExplorerResponse{Event: ev, Sessions: []ExplorerSession{}, Drivers: []ExplorerDriver{}, Laps: []ExplorerLap{}, Traces: []ExplorerTrace{}}
	// the sessions with a reference lap
	rows, err := s.pool.Query(ctx, `select session, length_m, sector1_m, sector2_m, coalesce(reason, '') like 'wet running%', coalesce(left_out, '{}')
			from analysis.corner_sessions_current where event_key = $1 and length_m is not null
		union all
		select session, length_m, sector1_m, sector2_m, `+raceWet+`, left_out from analysis.race_lap_sessions_current r where event_key = $1 and reason is null`, event)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var x ExplorerSession
		if err := rows.Scan(&x.Session, &x.LengthM, &x.Sector1M, &x.Sector2M, &x.Wet, &x.LeftOut); err != nil {
			rows.Close()
			return out, err
		}
		out.Sessions = append(out.Sessions, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Sessions) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no explorable laps for %s", event)
	}
	sort.SliceStable(out.Sessions, func(i, j int) bool {
		return sessionOrder[out.Sessions[i].Session] < sessionOrder[out.Sessions[j].Session]
	})
	lengthOf := map[string]float64{}
	for _, x := range out.Sessions {
		lengthOf[x.Session] = x.LengthM
	}

	// full names, and the qualifying and race classification, by driver id
	names := map[string]string{}
	racePos, qualiPos := map[string]int{}, map[string]int{}
	nrows, err := s.pool.Query(ctx, `select driver_id, driver_given_name || ' ' || driver_family_name, position, session
		from analysis.event_results_current where event_key = $1 and driver_given_name is not null`, event)
	if err != nil {
		return out, err
	}
	for nrows.Next() {
		var d, n, sess string
		var p *int
		if err := nrows.Scan(&d, &n, &p, &sess); err != nil {
			nrows.Close()
			return out, err
		}
		names[d] = n
		if p != nil && sess == "race" {
			racePos[d] = *p
		}
	}
	nrows.Close()
	qrows, err := s.pool.Query(ctx, `select driver_id, position, driver_given_name || ' ' || driver_family_name from analysis.qualifying_results_current
		where event_key = $1 and position is not null`, event)
	if err != nil {
		return out, err
	}
	for qrows.Next() {
		var d string
		var p int
		var n *string
		if err := qrows.Scan(&d, &p, &n); err != nil {
			qrows.Close()
			return out, err
		}
		qualiPos[d] = p
		if _, ok := names[d]; !ok && n != nil {
			names[d] = *n
		}
	}
	qrows.Close()
	drivers := map[string]int{}
	addDriver := func(d LapDriver) {
		if _, ok := drivers[d.Number]; ok {
			return
		}
		x := ExplorerDriver{Driver: d, Name: d.Code}
		if n, ok := names[d.ID]; ok {
			x.Name = n
		}
		if p, ok := qualiPos[d.ID]; ok {
			x.QualiPosition = &p
		}
		if p, ok := racePos[d.ID]; ok {
			x.RacePosition = &p
		}
		drivers[d.Number] = len(out.Drivers)
		out.Drivers = append(out.Drivers, x)
	}

	// qualifying: each driver's quickest clean lap, then each run's quickest lap
	rows, err = s.pool.Query(ctx, `select c.session, coalesce(t.driver_id, t.driver_code), t.driver_code, t.driver_number, coalesce(t.team_id, ''), t.team_name,
		t.lap_time_s from analysis.corner_driver_traces_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
		where c.event_key = $1 order by c.session, t.lap_time_s`, event)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var l ExplorerLap
		var d LapDriver
		if err := rows.Scan(&l.Session, &d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &l.LapTimeS); err != nil {
			rows.Close()
			return out, err
		}
		addDriver(d)
		l.ID, l.Kind, l.Number = sessionCodes[l.Session]+":B"+d.Number, "best", d.Number
		if p, ok := qualiPos[d.ID]; ok && l.Session == "qualifying" {
			l.Position = &p
		}
		out.Laps = append(out.Laps, l)
	}
	rows.Close()
	rows, err = s.pool.Query(ctx, `select c.session, coalesce(t.driver_id, t.driver_code), t.driver_code, t.driver_number, coalesce(t.team_id, ''), t.team_name,
		t.segment, t.run, t.lap_time_s, t.compound, not t.free
		from analysis.corner_run_laps_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
		where c.event_key = $1 order by c.session, t.driver_number, t.started_s`, event)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var l ExplorerLap
		var d LapDriver
		var run int
		if err := rows.Scan(&l.Session, &d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &l.Segment, &run, &l.LapTimeS, &l.Compound, &l.Traffic); err != nil {
			rows.Close()
			return out, err
		}
		addDriver(d)
		seg := "x"
		if l.Segment != nil {
			seg = *l.Segment
		}
		l.ID, l.Kind, l.Run, l.Number = fmt.Sprintf("%s:R%s.%s.%d", sessionCodes[l.Session], d.Number, seg, run), "run", &run, d.Number
		out.Laps = append(out.Laps, l)
	}
	rows.Close()
	// race and sprint: every lap
	rows, err = s.pool.Query(ctx, `select c.session, coalesce(t.driver_id, t.driver_code), t.driver_code, t.driver_number, coalesce(t.team_id, ''), t.team_name,
		t.lap, t.position, t.lap_time_s, t.compound, t.tyre_life, t.stint, t.pit_in, t.pit_out, t.track_status
		from analysis.race_lap_traces_current t join analysis.race_lap_sessions_current c on c.session_id = t.session_id and c.output_id = t.output_id
		where c.event_key = $1 order by c.session desc, t.driver_number, t.lap`, event)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var l ExplorerLap
		var d LapDriver
		var lap int
		var status string
		if err := rows.Scan(&l.Session, &d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &lap, &l.Position, &l.LapTimeS, &l.Compound,
			&l.TyreLife, &l.Stint, &l.PitIn, &l.PitOut, &status); err != nil {
			rows.Close()
			return out, err
		}
		addDriver(d)
		l.ID, l.Kind, l.Lap, l.Number, l.TrackStatus = fmt.Sprintf("%s:%s.%d", sessionCodes[l.Session], d.Number, lap), "race", &lap, d.Number, &status
		out.Laps = append(out.Laps, l)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// drivers in qualifying order, then by race result, then by number
	rank := func(x ExplorerDriver) int {
		if x.QualiPosition != nil {
			return *x.QualiPosition
		}
		if x.RacePosition != nil {
			return 100 + *x.RacePosition
		}
		return 1000
	}
	sort.SliceStable(out.Drivers, func(i, j int) bool { return rank(out.Drivers[i]) < rank(out.Drivers[j]) })

	// asked laps the weekend does not have (an old link, a lap without telemetry) are left out; none left = the default laps
	known := map[string]bool{}
	for _, l := range out.Laps {
		known[l.ID] = true
	}
	asked := []string{}
	for _, id := range ids {
		if known[id] {
			asked = append(asked, id)
		}
	}
	if len(asked) == 0 {
		asked = defaultExplorerLaps(out.Laps)
	}
	for _, id := range asked {
		t, err := s.explorerTrace(ctx, event, id, lengthOf)
		if err != nil {
			return out, err
		}
		out.Traces = append(out.Traces, t)
	}
	return out, nil
}

// defaultExplorerLaps: the two quickest qualifying laps of different drivers (sprint qualifying, then the race's quickest
// green laps when there is no qualifying).
func defaultExplorerLaps(laps []ExplorerLap) []string {
	for _, pick := range []func(ExplorerLap) bool{
		func(l ExplorerLap) bool { return l.Session == "qualifying" && l.Kind == "best" },
		func(l ExplorerLap) bool { return l.Session == "sprint_qualifying" && l.Kind == "best" },
		func(l ExplorerLap) bool {
			return l.Session == "race" && !l.PitIn && !l.PitOut && l.TrackStatus != nil && *l.TrackStatus == "1" && l.Lap != nil && *l.Lap > 1
		},
	} {
		c := []ExplorerLap{}
		for _, l := range laps {
			if pick(l) {
				c = append(c, l)
			}
		}
		sort.SliceStable(c, func(i, j int) bool { return c[i].LapTimeS < c[j].LapTimeS })
		ids, seen := []string{}, map[string]bool{}
		for _, l := range c {
			if !seen[l.Number] && len(ids) < 2 {
				seen[l.Number] = true
				ids = append(ids, l.ID)
			}
		}
		if len(ids) == 2 {
			return ids
		}
	}
	return []string{}
}

func (s *Store) explorerTrace(ctx context.Context, event, id string, lengthOf map[string]float64) (ExplorerTrace, error) {
	t := ExplorerTrace{ID: id}
	code, rest, _ := strings.Cut(id, ":")
	session := sessionOfCode(code)
	var row pgx.Row
	switch {
	case code == "r" || code == "s":
		number, lap, _ := strings.Cut(rest, ".")
		n, _ := strconv.Atoi(lap)
		var (
			gear   []int16
			brake  []bool
			height []*int16
			speed  []int16
			thr    []int16
			timeS  []float32
		)
		err := s.pool.QueryRow(ctx, `select t.step_m, t.speed, t.throttle, t.time_s, t.brake, t.gear, t.height_dm
			from analysis.race_lap_traces_current t join analysis.race_lap_sessions_current c on c.session_id = t.session_id and c.output_id = t.output_id
			where c.event_key = $1 and c.session = $2 and t.driver_number = $3 and t.lap = $4`, event, session, number, n).
			Scan(&t.StepM, &speed, &thr, &timeS, &brake, &gear, &height)
		if errors.Is(err, pgx.ErrNoRows) {
			return t, web.Errorf(http.StatusNotFound, "not_found", "no lap %s in %s", id, event)
		}
		if err != nil {
			return t, err
		}
		t.LengthM = lengthOf[session]
		t.Speed, t.Throttle, t.TimeS = make([]float64, len(speed)), make([]float64, len(thr)), make([]float64, len(timeS))
		for k, v := range speed {
			t.Speed[k] = float64(v)
		}
		for k, v := range thr {
			t.Throttle[k] = float64(v)
		}
		for k, v := range timeS {
			t.TimeS[k] = float64(v)
		}
		t.Brake, t.Gear, t.HeightM = make([]*float64, len(brake)), make([]*int, len(gear)), make([]*float64, len(height))
		for k, b := range brake {
			v := 0.0
			if b {
				v = 1
			}
			t.Brake[k] = &v
		}
		for k, g := range gear {
			if g > 0 {
				v := int(g)
				t.Gear[k] = &v
			}
		}
		for k, h := range height {
			if h != nil {
				v := float64(*h) / 10
				t.HeightM[k] = &v
			}
		}
		return t, nil
	case strings.HasPrefix(rest, "B"):
		row = s.pool.QueryRow(ctx, `select t.step_m, t.speed, t.throttle, t.time_s, t.brake::float8[], t.gear::int[], t.height_m::float8[]
			from analysis.corner_driver_traces_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
			where c.event_key = $1 and c.session = $2 and t.driver_number = $3`, event, session, rest[1:])
	default:
		p := strings.Split(rest[1:], ".")
		run, _ := strconv.Atoi(p[2])
		row = s.pool.QueryRow(ctx, `select t.step_m, t.speed::float8[], t.throttle::float8[], t.time_s::float8[], t.brake::float8[], t.gear::int[], t.height_m::float8[]
			from analysis.corner_run_laps_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
			where c.event_key = $1 and c.session = $2 and t.driver_number = $3 and coalesce(t.segment, 'x') = $4 and t.run = $5`,
			event, session, p[0], p[1], run)
	}
	err := row.Scan(&t.StepM, &t.Speed, &t.Throttle, &t.TimeS, &t.Brake, &t.Gear, &t.HeightM)
	if errors.Is(err, pgx.ErrNoRows) {
		return t, web.Errorf(http.StatusNotFound, "not_found", "no lap %s in %s", id, event)
	}
	t.LengthM = lengthOf[session]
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
