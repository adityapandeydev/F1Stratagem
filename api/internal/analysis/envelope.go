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

// EnvelopeColumn names one envelope measure: its group (acceleration, braking, cornering), its speed band, the unit of a figure
// against the field and the figure at which its colour is full (as far as about one car in twenty gets).
type EnvelopeColumn struct {
	Group string  `json:"group"`
	Band  string  `json:"band"`
	Unit  string  `json:"unit"`
	Full  float64 `json:"full"`
}

const (
	unitGain  = "km/h per second"
	unitShare = "%"
	unitSpeed = "km/h"
	fullGain  = 4.0
	fullShare = 12.0
	fullSpeed = 8.0
)

// The measures: acceleration at full throttle by speed, in the order stored, then braking by the speed it starts from, as stored,
// then the speed through slow, medium and fast corners (product telemetry.corner_speeds).
var envelopeColumns = []EnvelopeColumn{
	{"acceleration", "150–200", unitGain, fullGain}, {"acceleration", "200–250", unitGain, fullGain},
	{"acceleration", "250–300", unitGain, fullGain}, {"acceleration", "300+", unitGain, fullGain},
	{"braking", "250+", unitShare, fullShare}, {"braking", "150–250", unitShare, fullShare}, {"braking", "under 150", unitShare, fullShare},
	{"cornering", "under 120", unitSpeed, fullSpeed}, {"cornering", "120–200", unitSpeed, fullSpeed}, {"cornering", "200+", unitSpeed, fullSpeed},
}

// corneringFrom: the first cornering column; the ones before it come from the stored envelope.
const corneringFrom = 7

// cornerKinds are the cornering columns' kinds of turn.
var cornerKinds = []string{"slow", "medium", "fast"}

// EnvelopeDriver is one driver's envelope in a session: each measure against the session's field median (null = not measured; + =
// stronger: km/h more gained per second, harder braking in %, km/h more through the corners), and in 2026 the fade (late minus early
// acceleration on long full-throttle stretches, m/s²) with its difference to the field median.
type EnvelopeDriver struct {
	Driver      LapDriver  `json:"driver"`
	LapsUsed    int        `json:"laps_used"`
	VsField     []*float64 `json:"vs_field"`
	Fade        *float64   `json:"fade"`
	FadeVsField *float64   `json:"fade_vs_field"`

	values []*float64 // as stored, m/s²
}

type EventEnvelopeResponse struct {
	Event    history.Event    `json:"event"`
	Session  string           `json:"session"`
	Measured bool             `json:"measured"`
	Reason   *string          `json:"reason"`
	Columns  []EnvelopeColumn `json:"columns"`
	// Demand: what the circuit asks for, from the session's reference lap: share of the lap time at full throttle in
	// each acceleration band (0-1), braking zones per km in each braking band, turns per km of each cornering kind.
	Demand  []*float64       `json:"demand"`
	Drivers []EnvelopeDriver `json:"drivers"`
}

func ptr(v float64) *float64 { return &v }

// vsField sets each driver's stored measures against the field median of the same measure: acceleration as the difference (at high
// speed a car hardly gains any, so a percentage of it means nothing), braking in %.
func vsField(drivers []EnvelopeDriver) {
	for k, c := range envelopeColumns[:corneringFrom] {
		var v []float64
		for _, d := range drivers {
			if k < len(d.values) && d.values[k] != nil {
				v = append(v, *d.values[k])
			}
		}
		if len(v) < 3 {
			continue
		}
		m := medianOf(v)
		if m == 0 {
			continue
		}
		for i := range drivers {
			if k >= len(drivers[i].values) || drivers[i].values[k] == nil {
				continue
			}
			x := *drivers[i].values[k]
			if c.Group == "acceleration" {
				drivers[i].VsField[k] = ptr((x - m) * 3.6)
			} else {
				drivers[i].VsField[k] = ptr((x - m) / math.Abs(m) * 100)
			}
		}
	}
	var f []float64
	for _, d := range drivers {
		if d.Fade != nil {
			f = append(f, *d.Fade)
		}
	}
	if len(f) >= 3 {
		m := medianOf(f)
		for i := range drivers {
			if x := drivers[i].Fade; x != nil {
				drivers[i].FadeVsField = ptr(*x - m)
			}
		}
	}
}

// turnSpeed is a driver's speed through one turn of a session.
type turnSpeed struct {
	driver, turn, kind string
	speed              float64
}

// cornering sets each driver's speed through the slow, medium and fast turns of a session against the field: the mean over the turns
// of the difference to the field's median there.
func cornering(drivers []EnvelopeDriver, speeds []turnSpeed) {
	field := map[string][]float64{}
	for _, t := range speeds {
		field[t.turn] = append(field[t.turn], t.speed)
	}
	off := map[string][]float64{}
	for _, t := range speeds {
		if len(field[t.turn]) >= 3 {
			off[t.driver+"/"+t.kind] = append(off[t.driver+"/"+t.kind], t.speed-medianOf(field[t.turn]))
		}
	}
	for i := range drivers {
		for k, kind := range cornerKinds {
			if v := off[drivers[i].Driver.ID+"/"+kind]; len(v) > 0 {
				drivers[i].VsField[corneringFrom+k] = ptr(mean(v))
			}
		}
	}
}

// sessionTurnSpeeds reads every driver's speed through every turn of the sessions, but for the turns taken flat out.
func (s *Store) sessionTurnSpeeds(ctx context.Context, sessions []string) (map[string][]turnSpeed, error) {
	rows, err := s.pool.Query(ctx, `select session_id, coalesce(driver_id, driver_code), turn, kind, speed from analysis.corner_turn_speeds_current
		where session_id = any($1) and kind <> 'flat' order by session_id, turn, driver_code`, sessions)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]turnSpeed{}
	for rows.Next() {
		var id string
		var t turnSpeed
		if err := rows.Scan(&id, &t.driver, &t.turn, &t.kind, &t.speed); err != nil {
			return nil, err
		}
		out[id] = append(out[id], t)
	}
	return out, rows.Err()
}

func (s *Store) envelopeDrivers(ctx context.Context, where string, args ...any) (map[string][]EnvelopeDriver, error) {
	rows, err := s.pool.Query(ctx, `select d.session_id, coalesce(d.driver_id, d.driver_code), d.driver_code, d.driver_number, coalesce(d.team_id, ''),
		d.team_name, d.laps_used, d.accel || d.braking, d.fade
		from analysis.envelope_drivers_current d join analysis.envelope_sessions_current s on s.session_id = d.session_id
		where `+where+` order by d.session_id, d.driver_number`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]EnvelopeDriver{}
	for rows.Next() {
		var session string
		var d EnvelopeDriver
		if err := rows.Scan(&session, &d.Driver.ID, &d.Driver.Code, &d.Driver.Number, &d.Driver.Team.ID, &d.Driver.Team.Name, &d.LapsUsed,
			&d.values, &d.Fade); err != nil {
			return nil, err
		}
		d.VsField = make([]*float64, len(envelopeColumns))
		out[session] = append(out[session], d)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(out))
	for id := range out {
		ids = append(ids, id)
	}
	speeds, err := s.sessionTurnSpeeds(ctx, ids)
	if err != nil {
		return nil, err
	}
	for id := range out {
		vsField(out[id])
		cornering(out[id], speeds[id])
	}
	return out, nil
}

func (s *Store) EventEnvelope(ctx context.Context, event, session string) (EventEnvelopeResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventEnvelopeResponse{}, err
	}
	out := EventEnvelopeResponse{Event: ev, Session: session, Columns: envelopeColumns, Demand: []*float64{}, Drivers: []EnvelopeDriver{}}
	var sessionID string
	err = s.pool.QueryRow(ctx, `select session_id, measured, reason, coalesce(demand, '{}') from analysis.envelope_sessions_current
		where event_key = $1 and session = $2`, event, session).Scan(&sessionID, &out.Measured, &out.Reason, &out.Demand)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s envelope for %s", session, event)
	}
	if err != nil || !out.Measured {
		return out, err
	}
	drivers, err := s.envelopeDrivers(ctx, "s.session_id = $1", sessionID)
	if err != nil {
		return out, err
	}
	out.Drivers = drivers[sessionID]
	turns, err := s.cornersPerKm(ctx, sessionID)
	if err != nil {
		return out, err
	}
	out.Demand = append(out.Demand, turns...)
	sort.Slice(out.Drivers, func(i, j int) bool { return out.Drivers[i].Driver.Code < out.Drivers[j].Driver.Code })
	return out, nil
}

// cornersPerKm counts a session's slow, medium and fast turns, per km of the lap.
func (s *Store) cornersPerKm(ctx context.Context, session string) ([]*float64, error) {
	out := make([]*float64, len(cornerKinds))
	var length *float64
	n := make([]int, len(cornerKinds))
	err := s.pool.QueryRow(ctx, `select (select length_m from analysis.corner_sessions_current where session_id = $1),
		count(distinct turn) filter (where kind = 'slow'), count(distinct turn) filter (where kind = 'medium'), count(distinct turn) filter (where kind = 'fast')
		from analysis.corner_turn_speeds_current where session_id = $1`, session).Scan(&length, &n[0], &n[1], &n[2])
	if err != nil || length == nil || *length <= 0 {
		return out, err
	}
	for k := range out {
		out[k] = ptr(float64(n[k]) / (*length / 1000))
	}
	return out, nil
}

// SeasonEnvelopeEntry is a team's (or driver's) season: for each measure the median over its sessions of its figure
// against the field (a team's figure in a session = the average of its measured drivers).
type SeasonEnvelopeEntry struct {
	Team     TeamRef    `json:"team"`
	Driver   *LapDriver `json:"driver,omitempty"`
	Sessions int        `json:"sessions"`
	VsField  []*float64 `json:"vs_field"`
	Fade     *float64   `json:"fade_vs_field"`
}

type SeasonEnvelopeResponse struct {
	Season  int                   `json:"season"`
	Columns []EnvelopeColumn      `json:"columns"`
	Teams   []SeasonEnvelopeEntry `json:"teams"`
	Drivers []SeasonEnvelopeEntry `json:"drivers"`
}

func (s *Store) SeasonEnvelope(ctx context.Context, season int) (SeasonEnvelopeResponse, error) {
	out := SeasonEnvelopeResponse{Season: season, Columns: envelopeColumns, Teams: []SeasonEnvelopeEntry{}, Drivers: []SeasonEnvelopeEntry{}}
	sessions, err := s.envelopeDrivers(ctx, "s.season = $1 and s.measured and not (s.event_key = any($2))", season, sealed.Events())
	if err != nil {
		return out, err
	}
	type acc struct {
		e    SeasonEnvelopeEntry
		cols [][]float64
		fade []float64
	}
	teams, drivers := map[string]*acc{}, map[string]*acc{}
	get := func(m map[string]*acc, key string, e SeasonEnvelopeEntry) *acc {
		if a, ok := m[key]; ok {
			a.e.Team = e.Team // the latest name
			return a
		}
		a := &acc{e: e, cols: make([][]float64, len(envelopeColumns))}
		m[key] = a
		return a
	}
	ids := make([]string, 0, len(sessions))
	for id := range sessions {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		byTeam := map[string][]EnvelopeDriver{}
		for _, d := range sessions[id] {
			dd := d.Driver
			a := get(drivers, d.Driver.ID, SeasonEnvelopeEntry{Team: d.Driver.Team, Driver: &dd})
			a.e.Sessions++
			for k, v := range d.VsField {
				if v != nil {
					a.cols[k] = append(a.cols[k], *v)
				}
			}
			if d.FadeVsField != nil {
				a.fade = append(a.fade, *d.FadeVsField)
			}
			byTeam[d.Driver.Team.Name] = append(byTeam[d.Driver.Team.Name], d)
		}
		for name, ds := range byTeam {
			a := get(teams, name, SeasonEnvelopeEntry{Team: ds[0].Driver.Team})
			a.e.Sessions++
			for k := range envelopeColumns {
				var v []float64
				for _, d := range ds {
					if d.VsField[k] != nil {
						v = append(v, *d.VsField[k])
					}
				}
				if len(v) > 0 {
					a.cols[k] = append(a.cols[k], mean(v))
				}
			}
			var f []float64
			for _, d := range ds {
				if d.FadeVsField != nil {
					f = append(f, *d.FadeVsField)
				}
			}
			if len(f) > 0 {
				a.fade = append(a.fade, mean(f))
			}
		}
	}
	finish := func(m map[string]*acc) []SeasonEnvelopeEntry {
		list := []SeasonEnvelopeEntry{}
		for _, a := range m {
			a.e.VsField = make([]*float64, len(envelopeColumns))
			for k, v := range a.cols {
				if len(v) > 0 {
					a.e.VsField[k] = ptr(medianOf(v))
				}
			}
			if len(a.fade) > 0 {
				a.e.Fade = ptr(medianOf(a.fade))
			}
			list = append(list, a.e)
		}
		sort.Slice(list, func(i, j int) bool {
			if list[i].Team.Name != list[j].Team.Name || list[i].Driver == nil {
				return list[i].Team.Name < list[j].Team.Name
			}
			return list[i].Driver.Code < list[j].Driver.Code
		})
		return list
	}
	out.Teams, out.Drivers = finish(teams), finish(drivers)
	if len(out.Teams) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no envelope measured for %d", season)
	}
	return out, nil
}

func mean(v []float64) float64 {
	t := 0.0
	for _, x := range v {
		t += x
	}
	return t / float64(len(v))
}
