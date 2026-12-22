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

// EnvelopeColumn names one envelope measure: its group (acceleration, braking, cornering) and speed band.
type EnvelopeColumn struct {
	Group string `json:"group"`
	Band  string `json:"band"`
}

// The eleven measures in stored order: acceleration at full throttle by speed, braking by the speed braking starts
// from, cornering (sideways acceleration at the apex) by the corner's apex speed.
var envelopeColumns = []EnvelopeColumn{
	{"acceleration", "100–150"}, {"acceleration", "150–200"}, {"acceleration", "200–250"}, {"acceleration", "250–300"}, {"acceleration", "300+"},
	{"braking", "250+"}, {"braking", "150–250"}, {"braking", "under 150"},
	{"cornering", "under 120"}, {"cornering", "120–200"}, {"cornering", "200+"},
}

// EnvelopeDriver is one driver's envelope in a session: the measures (m/s², null = not measured), each against the
// session's field median in % (+ = stronger: more acceleration, harder braking, more cornering speed), and in 2026 the
// fade (late minus early acceleration on long full-throttle stretches, m/s²) with its difference to the field median.
type EnvelopeDriver struct {
	Driver      LapDriver  `json:"driver"`
	LapsUsed    int        `json:"laps_used"`
	Values      []*float64 `json:"values"`
	VsField     []*float64 `json:"vs_field"`
	Fade        *float64   `json:"fade"`
	FadeVsField *float64   `json:"fade_vs_field"`
}

type EventEnvelopeResponse struct {
	Event    history.Event    `json:"event"`
	Session  string           `json:"session"`
	Measured bool             `json:"measured"`
	Reason   *string          `json:"reason"`
	Columns  []EnvelopeColumn `json:"columns"`
	// Demand: what the circuit asks for, from the session's reference lap: share of the lap time at full throttle in
	// each acceleration band (0-1), braking zones per km in each braking band, corners per km in each cornering band.
	Demand  []*float64       `json:"demand"`
	Drivers []EnvelopeDriver `json:"drivers"`
}

func ptr(v float64) *float64 { return &v }

// vsField sets each driver's measures against the field median of the same measure.
func vsField(drivers []EnvelopeDriver) {
	for k := range envelopeColumns {
		var v []float64
		for _, d := range drivers {
			if d.Values[k] != nil {
				v = append(v, *d.Values[k])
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
			if x := drivers[i].Values[k]; x != nil {
				drivers[i].VsField[k] = ptr((*x - m) / math.Abs(m) * 100)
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

func (s *Store) envelopeDrivers(ctx context.Context, where string, args ...any) (map[string][]EnvelopeDriver, error) {
	rows, err := s.pool.Query(ctx, `select d.session_id, coalesce(d.driver_id, d.driver_code), d.driver_code, d.driver_number, coalesce(d.team_id, ''),
		d.team_name, d.laps_used, d.accel || d.braking || d.cornering, d.fade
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
		var values []*float64
		if err := rows.Scan(&session, &d.Driver.ID, &d.Driver.Code, &d.Driver.Number, &d.Driver.Team.ID, &d.Driver.Team.Name, &d.LapsUsed,
			&values, &d.Fade); err != nil {
			return nil, err
		}
		d.Values, d.VsField = values, make([]*float64, len(envelopeColumns))
		out[session] = append(out[session], d)
	}
	for k := range out {
		vsField(out[k])
	}
	return out, rows.Err()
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
	sort.Slice(out.Drivers, func(i, j int) bool { return out.Drivers[i].Driver.Code < out.Drivers[j].Driver.Code })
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
	sessions, err := s.envelopeDrivers(ctx, "s.season = $1 and s.measured and not (s.event_key = any($2))", season, sealed.Events)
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
