package analysis

import (
	"context"
	"errors"
	"math"
	"net/http"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
	"github.com/jackc/pgx/v5"
)

// The kind of a corner by its lowest speed (km/h): slow, medium from the first, fast from the second. The same on every page, and as the
// products have them (services/analysis corners.rs).
const (
	mediumFrom = 120
	fastFrom   = 200
)

// sectionKinds in display order: straights (full throttle for at least 200 m on the session's reference lap), then the
// corner sections between them by their lowest speed.
var sectionKinds = []string{"straight", "slow", "medium", "fast"}

func sectionKind(straight bool, minSpeed float64) string {
	switch {
	case straight:
		return "straight"
	case minSpeed < mediumFrom:
		return "slow"
	case minSpeed < fastFrom:
		return "medium"
	default:
		return "fast"
	}
}

// CornerSection is a stretch of the lap: a straight or the corner section between two straights, with the numbered
// turns in it (a turn on a straight is taken flat out) and the reference lap's lowest and highest speed.
type CornerSection struct {
	Index    int      `json:"index"`
	Kind     string   `json:"kind"`
	StartM   float64  `json:"start_m"`
	EndM     float64  `json:"end_m"`
	Turns    []string `json:"turns"`
	MinSpeed float64  `json:"min_speed"`
	MaxSpeed float64  `json:"max_speed"`
	// Best: the numbers of the drivers quickest here, the quickest first: everybody within LevelS of it, for closer than that the
	// measurement cannot tell them apart. Empty outside one session.
	Best []string `json:"best"`
}

// levelS: two times through a section closer than this (s) are level.
const levelS = 0.03

// CornerDriver is a driver's fastest clean lap in free air: time per section (same order as the sections), the gap to
// the quickest in each section, and per kind the gap of the driver's summed time to the quickest sum of that kind.
type CornerDriver struct {
	Driver   LapDriver          `json:"driver"`
	LapTimeS float64            `json:"lap_time_s"`
	GapS     float64            `json:"gap_s"`
	TimesS   []float64          `json:"times_s"`
	GapsS    []float64          `json:"gaps_s"`
	ByKind   map[string]float64 `json:"by_kind"`
}

// CornerTurn is a numbered turn: each driver's lowest speed within 60 m of it, the mean of their laps within 1 % of their best with the
// track as it was in the last part of the session (same order as the drivers; null when not measured), and the highest of them. Kind
// "flat" when the turn sits on a straight, else slow, medium or fast by the field's own speed there (product telemetry.corner_speeds).
type CornerTurn struct {
	Turn      string     `json:"turn"`
	DistanceM float64    `json:"distance_m"`
	Kind      string     `json:"kind"`
	Best      float64    `json:"best"`
	Speeds    []*float64 `json:"speeds"`
	// Seasons: the fastest through the turn in each season's dry qualifying and sprint qualifying on this layout, up to
	// and including this weekend; Record: the fastest of them.
	Seasons []TurnBest `json:"seasons"`
	Record  *TurnBest  `json:"record"`
	// Braking, the middle one of the same laps (same order as the drivers): metres before the turn where it began, and the speed
	// there; null when under half of the laps took 30 km/h or more off (or not measured). BrakeBest: the number of the driver who
	// brakes latest, and of those too close to call with them.
	BrakeM    []*float64 `json:"brake_m"`
	Entry     []*float64 `json:"entry_speed"`
	BrakeBest []string   `json:"brake_best"`
}

// TurnBest is the highest speed through a turn in a set of sessions, and whose it was.
type TurnBest struct {
	Season   int     `json:"season"`
	EventKey string  `json:"event_key"`
	Session  string  `json:"session"`
	Code     string  `json:"code"`
	Team     TeamRef `json:"team"`
	Speed    float64 `json:"speed"`
}

type EventCornersResponse struct {
	Event    history.Event `json:"event"`
	Session  string        `json:"session"`
	Layout   string        `json:"layout"`
	Measured bool          `json:"measured"`
	Reason   string        `json:"reason"`
	LengthM  *float64      `json:"length_m"`
	// LeftOut: drivers not measured, each "CODE: why" (e.g. the car's speed feed froze on their clean laps)
	LeftOut []string `json:"left_out"`
	// Sector lines on the reference lap (m), where the measured laps crossed them.
	Sector1M *float64        `json:"sector1_m"`
	Sector2M *float64        `json:"sector2_m"`
	Sections []CornerSection `json:"sections"`
	// LevelS: drivers closer than this in a section (s) share it.
	LevelS float64 `json:"level_s"`
	// BrakeLevelM: drivers braking within this of the latest at a turn (m) are level with them.
	BrakeLevelM float64        `json:"brake_level_m"`
	Drivers     []CornerDriver `json:"drivers"`
	Turns       []CornerTurn   `json:"turns"`
}

func (s *Store) EventCorners(ctx context.Context, event, session string) (EventCornersResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventCornersResponse{}, err
	}
	out := EventCornersResponse{Event: ev, Session: session, LevelS: levelS, BrakeLevelM: brakeLevelM, Sections: []CornerSection{}, Drivers: []CornerDriver{}, Turns: []CornerTurn{}}
	var sessionID string
	err = s.pool.QueryRow(ctx, `select session_id, layout_id, measured, reason, length_m, left_out, sector1_m, sector2_m from analysis.corner_sessions_current
		where event_key = $1 and session = $2`, event, session).Scan(&sessionID, &out.Layout, &out.Measured, &out.Reason, &out.LengthM, &out.LeftOut,
		&out.Sector1M, &out.Sector2M)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return out, web.Errorf(http.StatusNotFound, "not_found", "no %s corners for %s", session, event)
		}
		return out, err
	}
	if out.LeftOut == nil {
		out.LeftOut = []string{}
	}
	if !out.Measured {
		return out, nil
	}
	secs, err := cornerSections(ctx, s, []string{sessionID})
	if err != nil {
		return out, err
	}
	out.Sections = secs[sessionID]
	laps, err := cornerLaps(ctx, s, []string{sessionID})
	if err != nil {
		return out, err
	}
	out.Drivers = cornerDrivers(out.Sections, laps[sessionID])
	markBest(out.Sections, out.Drivers)
	rows, err := s.pool.Query(ctx, `select turn, distance_m from analysis.corner_turns_current where session_id = $1 order by turn_order`, sessionID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		n := len(out.Drivers)
		t := CornerTurn{Speeds: make([]*float64, n), BrakeM: make([]*float64, n), Entry: make([]*float64, n), BrakeBest: []string{}}
		if err := rows.Scan(&t.Turn, &t.DistanceM); err != nil {
			return out, err
		}
		out.Turns = append(out.Turns, t)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if err := s.turnSpeeds(ctx, sessionID, &out); err != nil {
		return out, err
	}
	markLatest(out.Turns, out.Drivers)
	if err := s.turnRecords(ctx, &out); err != nil {
		return out, err
	}
	return out, nil
}

// turnSpeeds fills each turn's kind and every driver's speed through it and braking for it.
func (s *Store) turnSpeeds(ctx context.Context, session string, out *EventCornersResponse) error {
	turns, drivers := map[string]*CornerTurn{}, map[string]int{}
	for i := range out.Turns {
		out.Turns[i].Kind = "flat"
		turns[out.Turns[i].Turn] = &out.Turns[i]
	}
	for i, d := range out.Drivers {
		drivers[d.Driver.ID] = i
	}
	rows, err := s.pool.Query(ctx, `select turn, kind, coalesce(driver_id, driver_code), speed, brake_m, brake_speed
		from analysis.corner_turn_speeds_current where session_id = $1`, session)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var turn, kind, driver string
		var speed float64
		var brake, entry *float64
		if err := rows.Scan(&turn, &kind, &driver, &speed, &brake, &entry); err != nil {
			return err
		}
		t := turns[turn]
		if t == nil {
			continue
		}
		t.Kind = kind
		if i, ok := drivers[driver]; ok {
			t.Speeds[i], t.Best = &speed, math.Max(t.Best, speed)
			t.BrakeM[i], t.Entry[i] = brake, entry
		}
	}
	return rows.Err()
}

// turnRecords fills each turn's fastest per season on the layout, up to and including this weekend (published weekends
// only), and the record among them.
func (s *Store) turnRecords(ctx context.Context, out *EventCornersResponse) error {
	at := map[string]int{}
	for i, t := range out.Turns {
		at[t.Turn] = i
		out.Turns[i].Seasons = []TurnBest{}
	}
	rows, err := s.pool.Query(ctx, `select distinct on (t.turn, c.season) t.turn, c.season, c.event_key, c.session, t.driver_code,
		coalesce(t.team_id, ''), t.team_name, t.speed
		from analysis.corner_turn_speeds_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
		where c.layout_id = $1 and c.event_key <= $2 and not (c.event_key = any($3))
		order by t.turn, c.season, t.speed desc, c.event_key`, out.Layout, out.Event.EventKey, sealed.Events)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var turn string
		var b TurnBest
		if err := rows.Scan(&turn, &b.Season, &b.EventKey, &b.Session, &b.Code, &b.Team.ID, &b.Team.Name, &b.Speed); err != nil {
			return err
		}
		i, ok := at[turn]
		if !ok {
			continue
		}
		t := &out.Turns[i]
		t.Seasons = append(t.Seasons, b)
		if t.Record == nil || b.Speed > t.Record.Speed {
			r := b
			t.Record = &r
		}
	}
	return rows.Err()
}

// cornerLap is a driver's lap: section times in section order.
type cornerLap struct {
	driver LapDriver
	lapS   float64
	times  []float64
}

func cornerSections(ctx context.Context, s *Store, sessions []string) (map[string][]CornerSection, error) {
	rows, err := s.pool.Query(ctx, `select session_id, section, straight, start_m, end_m, turns, min_speed, max_speed
		from analysis.corner_sections_current where session_id = any($1) order by session_id, section`, sessions)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]CornerSection{}
	for rows.Next() {
		var id string
		var c CornerSection
		var straight bool
		if err := rows.Scan(&id, &c.Index, &straight, &c.StartM, &c.EndM, &c.Turns, &c.MinSpeed, &c.MaxSpeed); err != nil {
			return nil, err
		}
		if c.Turns == nil {
			c.Turns = []string{}
		}
		c.Best = []string{}
		c.Kind = sectionKind(straight, c.MinSpeed)
		out[id] = append(out[id], c)
	}
	return out, rows.Err()
}

func cornerLaps(ctx context.Context, s *Store, sessions []string) (map[string][]cornerLap, error) {
	rows, err := s.pool.Query(ctx, `select session_id, coalesce(driver_id, driver_code), driver_code, driver_number, coalesce(team_id, ''),
		team_name, lap_time_s, array_agg(time_s order by section) from analysis.corner_driver_sections_current
		where session_id = any($1) group by 1, 2, 3, 4, 5, 6, 7 order by session_id, lap_time_s`, sessions)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]cornerLap{}
	for rows.Next() {
		var id string
		var l cornerLap
		d := &l.driver
		if err := rows.Scan(&id, &d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &l.lapS, &l.times); err != nil {
			return nil, err
		}
		out[id] = append(out[id], l)
	}
	return out, rows.Err()
}

// kindTimes sums a lap's section times by kind (kinds the lap has no section of are absent).
func kindTimes(sections []CornerSection, times []float64) map[string]float64 {
	out := map[string]float64{}
	for i, sec := range sections {
		if i < len(times) {
			out[sec.Kind] += times[i]
		}
	}
	return out
}

// brakeLevelM: a driver's braking point is good to about 4 m (the brake is known about four times a second), so two within this of
// each other cannot be told apart.
const brakeLevelM = 5.0

// markLatest names the drivers who brake latest at each turn, in the order of their braking points.
func markLatest(turns []CornerTurn, drivers []CornerDriver) {
	for k := range turns {
		t := &turns[k]
		var who []int
		for i, m := range t.BrakeM {
			if m != nil {
				who = append(who, i)
			}
		}
		sort.SliceStable(who, func(a, b int) bool { return *t.BrakeM[who[a]] < *t.BrakeM[who[b]] })
		for _, i := range who {
			if math.Round(*t.BrakeM[i]-*t.BrakeM[who[0]]) <= brakeLevelM { // to the metre, as it is shown
				t.BrakeBest = append(t.BrakeBest, drivers[i].Driver.Number)
			}
		}
	}
}

// markBest names the drivers who share each section.
func markBest(sections []CornerSection, drivers []CornerDriver) {
	for i := range sections {
		var level []CornerDriver
		for _, d := range drivers {
			if i < len(d.GapsS) && d.GapsS[i] < levelS {
				level = append(level, d)
			}
		}
		sort.SliceStable(level, func(a, b int) bool { return level[a].GapsS[i] < level[b].GapsS[i] })
		for _, d := range level {
			sections[i].Best = append(sections[i].Best, d.Driver.Number)
		}
	}
}

func cornerDrivers(sections []CornerSection, laps []cornerLap) []CornerDriver {
	out := []CornerDriver{}
	if len(laps) == 0 {
		return out
	}
	best := make([]float64, len(sections))
	for i := range best {
		best[i] = math.Inf(1)
		for _, l := range laps {
			if i < len(l.times) {
				best[i] = math.Min(best[i], l.times[i])
			}
		}
	}
	bestKind := map[string]float64{}
	for _, l := range laps {
		for k, v := range kindTimes(sections, l.times) {
			if b, ok := bestKind[k]; !ok || v < b {
				bestKind[k] = v
			}
		}
	}
	for _, l := range laps {
		d := CornerDriver{Driver: l.driver, LapTimeS: l.lapS, GapS: l.lapS - laps[0].lapS, TimesS: l.times, GapsS: make([]float64, len(l.times)), ByKind: map[string]float64{}}
		for i, t := range l.times {
			if i < len(best) {
				d.GapsS[i] = t - best[i]
			}
		}
		for k, v := range kindTimes(sections, l.times) {
			d.ByKind[k] = v - bestKind[k]
		}
		out = append(out, d)
	}
	return out
}

// CircuitProfile is one session's lap: share of the quickest lap's time on straights and the corner sections by kind.
type CircuitProfile struct {
	EventKey string             `json:"event_key"`
	Round    int                `json:"round"`
	Session  string             `json:"session"`
	Layout   string             `json:"layout"`
	Measured bool               `json:"measured"`
	Reason   string             `json:"reason"`
	Share    map[string]float64 `json:"share"`
	Sections map[string]int     `json:"sections"`
	// CornerKmh: the quickest lap's average speed through all its corner sections; null when not measured
	CornerKmh *float64 `json:"corner_kmh"`
	// Outline: the layout in a box from -100 to 100, turned like the official map, each stretch by its kind of section;
	// empty when not measured or without a map
	Outline []OutlinePart `json:"outline"`
	// Like: the season's three other layouts whose laps are made up most alike (their events)
	Like []string `json:"like"`
}

type SeasonCornersResponse struct {
	Season   int              `json:"season"`
	Circuits []CircuitProfile `json:"circuits"`
}

func cornerTeamKey(t TeamRef) string {
	if t.ID != "" {
		return t.ID
	}
	return t.Name
}

func medianOf(v []float64) float64 {
	sort.Float64s(v)
	n := len(v)
	if n%2 == 1 {
		return v[n/2]
	}
	return (v[n/2-1] + v[n/2]) / 2
}

func (s *Store) SeasonCorners(ctx context.Context, season int) (SeasonCornersResponse, error) {
	out := SeasonCornersResponse{Season: season, Circuits: []CircuitProfile{}}
	rows, err := s.pool.Query(ctx, `select session_id, event_key, round, session, layout_id, measured, reason from analysis.corner_sessions_current
		where season = $1 and not (event_key = any($2)) order by round, session`, season, sealed.Events)
	if err != nil {
		return out, err
	}
	var ids []string
	for rows.Next() {
		var c CircuitProfile
		var id string
		if err := rows.Scan(&id, &c.EventKey, &c.Round, &c.Session, &c.Layout, &c.Measured, &c.Reason); err != nil {
			rows.Close()
			return out, err
		}
		c.Share, c.Sections, c.Outline, c.Like = map[string]float64{}, map[string]int{}, []OutlinePart{}, []string{}
		out.Circuits = append(out.Circuits, c)
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(ids) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no corners for %d", season)
	}
	secs, err := cornerSections(ctx, s, ids)
	if err != nil {
		return out, err
	}
	laps, err := cornerLaps(ctx, s, ids)
	if err != nil {
		return out, err
	}
	maps, err := s.outlines(ctx, out.Circuits)
	if err != nil {
		return out, err
	}
	for i, id := range ids {
		sec, ls := secs[id], laps[id]
		if !out.Circuits[i].Measured || len(ls) == 0 {
			continue
		}
		for k, v := range kindTimes(sec, ls[0].times) {
			out.Circuits[i].Share[k] = v / ls[0].lapS
		}
		for _, c := range sec {
			out.Circuits[i].Sections[c.Kind]++
		}
		out.Circuits[i].CornerKmh = cornerSpeed(sec, ls[0].times)
		if m, ok := maps[out.Circuits[i].Layout]; ok {
			out.Circuits[i].Outline = m.parts(sec)
		}
	}
	mostAlike(out.Circuits)
	return out, nil
}

// LapTrace is a driver's measured lap every StepM metres of the session's reference lap: speed (km/h), throttle (%),
// time from the line (s), and the lap's top speed with the gear and engine speed there.
type LapTrace struct {
	Driver   LapDriver `json:"driver"`
	LapTimeS float64   `json:"lap_time_s"`
	StepM    float64   `json:"step_m"`
	Speed    []float64 `json:"speed"`
	Throttle []float64 `json:"throttle"`
	TimeS    []float64 `json:"time_s"`
	TopSpeed float64   `json:"top_speed"`
	TopGear  *int      `json:"top_gear"`
	TopRPM   *float64  `json:"top_rpm"`
}

type LapTracesResponse struct {
	Event   history.Event `json:"event"`
	Session string        `json:"session"`
	Traces  []LapTrace    `json:"traces"`
}

// LapTraces: the measured laps of the given drivers (ids or codes), or every driver's when none are given.
func (s *Store) LapTraces(ctx context.Context, event, session string, drivers []string) (LapTracesResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return LapTracesResponse{}, err
	}
	out := LapTracesResponse{Event: ev, Session: session, Traces: []LapTrace{}}
	rows, err := s.pool.Query(ctx, `select coalesce(t.driver_id, t.driver_code), t.driver_code, t.driver_number, coalesce(t.team_id, ''), t.team_name,
		t.lap_time_s, t.step_m, t.speed, t.throttle, t.time_s, t.top_speed, t.top_gear, t.top_rpm
		from analysis.corner_driver_traces_current t join analysis.corner_sessions_current c on c.session_id = t.session_id
		where c.event_key = $1 and c.session = $2 and c.measured
		  and (cardinality($3::text[]) = 0 or lower(t.driver_code) = any($3) or t.driver_id = any($3))
		order by t.lap_time_s`, event, session, drivers)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var t LapTrace
		d := &t.Driver
		if err := rows.Scan(&d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &t.LapTimeS, &t.StepM, &t.Speed, &t.Throttle, &t.TimeS,
			&t.TopSpeed, &t.TopGear, &t.TopRPM); err != nil {
			return out, err
		}
		out.Traces = append(out.Traces, t)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Traces) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no measured %s laps for %s", session, event)
	}
	return out, nil
}
