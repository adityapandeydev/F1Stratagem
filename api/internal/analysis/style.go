package analysis

import (
	"context"
	"errors"
	"net/http"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
	"github.com/jackc/pgx/v5"
)

// Cornering style: how each driver takes the slow and medium corner sections, on average over every qualifying run lap within 1 % of
// their best (stored every 10 m of the session's reference lap). Per section: the lowest speed, the distance from there until the
// throttle is fully open again for good (98-100 %, the feed marks bad samples above 100, and not let go in the next 50 m), and the
// speed where the section ends. Each against the field's median in that section; a driver's figure is the median over the sections.

// fullSearchM: how far past a section's end the return to full throttle is still looked for.
const fullSearchM = 400.0

// The throttle is back for good when it stays at holdThrottle or more over the next holdM: a touch let go again does not count.
const (
	holdM        = 50.0
	holdThrottle = 95.0
)

// Laps within quickLap of the driver's best count; a driver's best has to be within fieldLap of the session's (as for corner speeds).
const (
	quickLap = 1.01
	fieldLap = 1.07
)

// minStyleSections: a driver needs at least this many measured sections for a figure.
const minStyleSections = 2

// StyleValue is one section, the mean of a driver's laps: lowest speed (km/h), metres from there back to full throttle (null when the
// throttle never opened fully in reach), and the speed at the section's end (km/h).
type StyleValue struct {
	Min   float64  `json:"min"`
	BackM *float64 `json:"back_m"`
	Exit  float64  `json:"exit"`
}

// StyleFigure is a driver against the field: medians over the sections of his difference from the field's median.
// Gain = speed gained from the lowest point to the section's end. Telemetry arrives about four times a second, so
// back_m is known only to about 10 m.
type StyleFigure struct {
	Min      float64  `json:"min"`
	Exit     float64  `json:"exit"`
	Gain     float64  `json:"gain"`
	BackM    *float64 `json:"back_m"`
	Sections int      `json:"sections"`
}

type StyleSection struct {
	Index  int        `json:"index"`
	Kind   string     `json:"kind"`
	StartM float64    `json:"start_m"`
	EndM   float64    `json:"end_m"`
	Turns  []string   `json:"turns"`
	Field  StyleValue `json:"field"`
}

type StyleDriver struct {
	Driver  LapDriver     `json:"driver"`
	Values  []*StyleValue `json:"values"`
	VsField *StyleFigure  `json:"vs_field"`
}

type EventStyleResponse struct {
	Event    history.Event  `json:"event"`
	Session  string         `json:"session"`
	Measured bool           `json:"measured"`
	Reason   *string        `json:"reason"`
	Sections []StyleSection `json:"sections"`
	Drivers  []StyleDriver  `json:"drivers"`
}

type StyleSessionFigure struct {
	EventKey string `json:"event_key"`
	Round    int    `json:"round"`
	Session  string `json:"session"`
	StyleFigure
}

type SeasonStyleDriver struct {
	Driver   LapDriver            `json:"driver"`
	Sessions int                  `json:"sessions"`
	VsField  StyleFigure          `json:"vs_field"`
	Each     []StyleSessionFigure `json:"each"`
}

type SeasonStyleResponse struct {
	Season  int                 `json:"season"`
	Drivers []SeasonStyleDriver `json:"drivers"`
}

type styleLap struct {
	step     float64
	speed    []float64
	throttle []float64
}

// styleTrace is a driver's quick laps in a session.
type styleTrace struct {
	driver LapDriver
	laps   []styleLap
}

func styleTraces(ctx context.Context, s *Store, sessions []string) (map[string][]styleTrace, error) {
	rows, err := s.pool.Query(ctx, `select session_id, coalesce(driver_id, driver_code), driver_code, driver_number, coalesce(team_id, ''), team_name,
		step_m, speed, throttle from (
			select *, min(lap_time_s) over (partition by session_id, driver_number) best, min(lap_time_s) over (partition by session_id) quickest
			from analysis.corner_run_laps_current where session_id = any($1)) l
		where lap_time_s <= best * $2 and best <= quickest * $3 order by session_id, best, driver_number, lap_time_s`, sessions, quickLap, fieldLap)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]styleTrace{}
	for rows.Next() {
		var id string
		var d LapDriver
		var l styleLap
		if err := rows.Scan(&id, &d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &l.step, &l.speed, &l.throttle); err != nil {
			return nil, err
		}
		if n := len(out[id]); n == 0 || out[id][n-1].driver.Number != d.Number {
			out[id] = append(out[id], styleTrace{driver: d})
		}
		t := &out[id][len(out[id])-1]
		t.laps = append(t.laps, l)
	}
	return out, rows.Err()
}

func fullThrottle(v float64) bool { return v >= 98 && v <= 100 }

// measureStyle is one section over a driver's laps, the mean of each figure; nil when no lap has it.
func measureStyle(t styleTrace, c CornerSection) *StyleValue {
	var mins, exits, backs []float64
	for _, l := range t.laps {
		if v := measureStyleLap(l, c); v != nil {
			mins, exits = append(mins, v.Min), append(exits, v.Exit)
			if v.BackM != nil {
				backs = append(backs, *v.BackM)
			}
		}
	}
	if len(mins) == 0 {
		return nil
	}
	v := &StyleValue{Min: mean(mins), Exit: mean(exits)}
	if len(backs) > 0 {
		v.BackM = ptr(mean(backs))
	}
	return v
}

// held: the throttle is fully open at step i and stays open over the next holdM.
func held(t styleLap, i int) bool {
	if !fullThrottle(t.throttle[i]) {
		return false
	}
	for j := i + 1; j < len(t.throttle) && float64(j-i)*t.step <= holdM; j++ {
		if t.throttle[j] < holdThrottle {
			return false
		}
	}
	return true
}

// measureStyleLap reads one section of one lap; nil when the section is too short on the grid.
func measureStyleLap(t styleLap, c CornerSection) *StyleValue {
	n := len(t.speed)
	if t.step <= 0 || n == 0 || len(t.throttle) != n {
		return nil
	}
	a, b := int(c.StartM/t.step+.5), int(c.EndM/t.step+.5)
	if b > n-1 {
		b = n - 1
	}
	if b-a < 3 {
		return nil
	}
	low := a
	for i := a; i <= b; i++ {
		if t.speed[i] < t.speed[low] {
			low = i
		}
	}
	v := &StyleValue{Min: t.speed[low], Exit: t.speed[b]}
	reach := b + int(fullSearchM/t.step)
	if reach > n-1 {
		reach = n - 1
	}
	for j := low; j <= reach; j++ {
		if held(t, j) {
			m := float64(j-low) * t.step
			v.BackM = &m
			break
		}
	}
	return v
}

// styleSession measures every slow and medium section for every driver of one session.
func styleSession(all []CornerSection, traces []styleTrace) ([]StyleSection, []StyleDriver) {
	secs := []StyleSection{}
	var src []CornerSection
	for _, c := range all {
		if c.Kind == "slow" || c.Kind == "medium" {
			src = append(src, c)
			secs = append(secs, StyleSection{Index: c.Index, Kind: c.Kind, StartM: c.StartM, EndM: c.EndM, Turns: c.Turns})
		}
	}
	drivers := make([]StyleDriver, len(traces))
	for i, t := range traces {
		drivers[i] = StyleDriver{Driver: t.driver, Values: make([]*StyleValue, len(src))}
		for k, c := range src {
			drivers[i].Values[k] = measureStyle(t, c)
		}
	}
	// the field's median per section
	for k := range secs {
		var mins, backs, exits []float64
		for _, d := range drivers {
			if v := d.Values[k]; v != nil {
				mins, exits = append(mins, v.Min), append(exits, v.Exit)
				if v.BackM != nil {
					backs = append(backs, *v.BackM)
				}
			}
		}
		if len(mins) > 0 {
			secs[k].Field = StyleValue{Min: medianOf(mins), Exit: medianOf(exits)}
			if len(backs) > 0 {
				b := medianOf(backs)
				secs[k].Field.BackM = &b
			}
		}
	}
	for i := range drivers {
		var mins, exits, gains, backs []float64
		for k, v := range drivers[i].Values {
			if v == nil || secs[k].Field.Min == 0 {
				continue
			}
			f := secs[k].Field
			mins, exits = append(mins, v.Min-f.Min), append(exits, v.Exit-f.Exit)
			gains = append(gains, (v.Exit-v.Min)-(f.Exit-f.Min))
			if v.BackM != nil && f.BackM != nil {
				backs = append(backs, *v.BackM-*f.BackM)
			}
		}
		if len(mins) < minStyleSections {
			continue
		}
		fig := &StyleFigure{Min: medianOf(mins), Exit: medianOf(exits), Gain: medianOf(gains), Sections: len(mins)}
		if len(backs) >= minStyleSections {
			b := medianOf(backs)
			fig.BackM = &b
		}
		drivers[i].VsField = fig
	}
	return secs, drivers
}

func (s *Store) EventStyle(ctx context.Context, event, session string) (EventStyleResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventStyleResponse{}, err
	}
	out := EventStyleResponse{Event: ev, Session: session, Sections: []StyleSection{}, Drivers: []StyleDriver{}}
	var id string
	err = s.pool.QueryRow(ctx, `select session_id, measured, nullif(reason, '') from analysis.corner_sessions_current where event_key = $1 and session = $2`,
		event, session).Scan(&id, &out.Measured, &out.Reason)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return out, web.Errorf(http.StatusNotFound, "not_found", "no %s telemetry for %s", session, event)
		}
		return out, err
	}
	if !out.Measured {
		return out, nil
	}
	secs, err := cornerSections(ctx, s, []string{id})
	if err != nil {
		return out, err
	}
	traces, err := styleTraces(ctx, s, []string{id})
	if err != nil {
		return out, err
	}
	out.Sections, out.Drivers = styleSession(secs[id], traces[id])
	return out, nil
}

func (s *Store) SeasonStyle(ctx context.Context, season int) (SeasonStyleResponse, error) {
	out := SeasonStyleResponse{Season: season, Drivers: []SeasonStyleDriver{}}
	rows, err := s.pool.Query(ctx, `select session_id, event_key, round, session from analysis.corner_sessions_current
		where season = $1 and measured and not (event_key = any($2)) order by round, session`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	type meta struct {
		event, session string
		round          int
	}
	var ids []string
	info := map[string]meta{}
	for rows.Next() {
		var id string
		var m meta
		if err := rows.Scan(&id, &m.event, &m.round, &m.session); err != nil {
			rows.Close()
			return out, err
		}
		ids, info[id] = append(ids, id), m
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(ids) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no measured qualifying telemetry for %d", season)
	}
	secs, err := cornerSections(ctx, s, ids)
	if err != nil {
		return out, err
	}
	traces, err := styleTraces(ctx, s, ids)
	if err != nil {
		return out, err
	}
	byDriver := map[string]*SeasonStyleDriver{}
	var order []string
	for _, id := range ids {
		_, drivers := styleSession(secs[id], traces[id])
		m := info[id]
		for _, d := range drivers {
			if d.VsField == nil {
				continue
			}
			sd, ok := byDriver[d.Driver.ID]
			if !ok {
				sd = &SeasonStyleDriver{Each: []StyleSessionFigure{}}
				byDriver[d.Driver.ID] = sd
				order = append(order, d.Driver.ID)
			}
			sd.Driver = d.Driver // the latest team
			sd.Each = append(sd.Each, StyleSessionFigure{EventKey: m.event, Round: m.round, Session: m.session, StyleFigure: *d.VsField})
		}
	}
	for _, key := range order {
		sd := byDriver[key]
		var mins, exits, gains, backs []float64
		for _, e := range sd.Each {
			mins, exits, gains = append(mins, e.Min), append(exits, e.Exit), append(gains, e.Gain)
			if e.BackM != nil {
				backs = append(backs, *e.BackM)
			}
		}
		sd.Sessions = len(sd.Each)
		sd.VsField = StyleFigure{Min: medianOf(mins), Exit: medianOf(exits), Gain: medianOf(gains), Sections: len(sd.Each)}
		if len(backs) > 0 {
			b := medianOf(backs)
			sd.VsField.BackM = &b
		}
		out.Drivers = append(out.Drivers, *sd)
	}
	sort.SliceStable(out.Drivers, func(i, j int) bool { return out.Drivers[i].VsField.Min > out.Drivers[j].VsField.Min })
	return out, nil
}
