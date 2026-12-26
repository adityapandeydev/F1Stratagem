package history

import (
	"context"
	"encoding/json"
	"errors"
	"math"

	"github.com/jackc/pgx/v5"
)

// CircuitMap is a layout's map, drawn from position telemetry: the outline with the speed
// along it, F1's numbered turns and the pit lane, all in the timing feed's frame (decimetres).
type CircuitMap struct {
	LayoutID  string `json:"layout_id"`
	CircuitID string `json:"circuit_id"`
	// telemetry: drawn from the timing feed; outline: a placeholder (bacinger/f1-circuits, north
	// up, its own frame) with no speed, turns or pit lane
	Kind string `json:"kind"`
	// layout: the layout asked; event: the asked weekend's own layout; newest: the circuit's
	// newest map (no weekend asked, or the weekend's layout is not known yet)
	Match string `json:"match"`
	// the weekend and session whose laps drew the outline
	SourceEvent   string `json:"source_event"`
	SourceSession string `json:"source_session"`
	// Q, SQ, FP3, FP2 or FP1 (empty for a placeholder outline)
	SourceKind string `json:"source_kind"`
	// degrees to turn the frame so the map reads like F1's official map
	Rotation float64 `json:"rotation"`
	LengthM  float64 `json:"length_m"`
	// [x, y, speed km/h] every 10 m along the lap
	Points  [][3]float64 `json:"points"`
	Corners []Corner     `json:"corners"`
	// official map <event> or signed-off markers
	CornersSource string `json:"corners_source"`
	// the largest distance from a turn to the outline (m)
	CornerFitM float64 `json:"corner_fit_m"`
	// [x, y] from pit entry to exit; null when no stop could be drawn (pit_source says why)
	Pit       *[][2]float64 `json:"pit"`
	PitSource string        `json:"pit_source"`
	// overtaking zones along the lap: drs (2018-2025, measured) and straight_mode (2026 on)
	Zones []Zone `json:"zones"`
	// metres above the lowest point of the lap, one per point: the median of a qualifying session's laps on this layout.
	// Null for a placeholder outline and for a map asked for a weekend.
	HeightsM *[]float64 `json:"heights_m"`
}

// Zone is a stretch of the lap (metres from the line); an end before the start runs across the line.
type Zone struct {
	Kind   string  `json:"kind"`
	Zone   string  `json:"zone"`
	StartM float64 `json:"start_m"`
	EndM   float64 `json:"end_m"`
	Source string  `json:"source"`
}

// Corner is a numbered turn (a letter for lettered turns such as 1A).
type Corner struct {
	Number    int     `json:"number"`
	Letter    string  `json:"letter"`
	X         float64 `json:"x"`
	Y         float64 `json:"y"`
	DistanceM float64 `json:"distance_m"`
}

// CircuitMap returns the map of a layout of the circuit (layout, when given), else of the
// layout a weekend ran on (event, when given and known), else the circuit's newest map.
func (s *Store) CircuitMap(ctx context.Context, circuit, event, layout string) (CircuitMap, error) {
	const cols = `layout_id, circuit_id, source_event, source_session, rotation, length_m, points, corners,
		corners_source, corner_fit_m, pit, pit_source, kind, zones, source_kind`
	scan := func(row pgx.Row, match string) (CircuitMap, error) {
		m := CircuitMap{Match: match}
		var points, corners, pit, zones []byte
		if err := row.Scan(&m.LayoutID, &m.CircuitID, &m.SourceEvent, &m.SourceSession, &m.Rotation, &m.LengthM,
			&points, &corners, &m.CornersSource, &m.CornerFitM, &pit, &m.PitSource, &m.Kind, &zones, &m.SourceKind); err != nil {
			return m, err
		}
		if err := json.Unmarshal(zones, &m.Zones); err != nil {
			return m, err
		}
		if err := json.Unmarshal(points, &m.Points); err != nil {
			return m, err
		}
		if err := json.Unmarshal(corners, &m.Corners); err != nil {
			return m, err
		}
		if pit != nil {
			m.Pit = &[][2]float64{}
			if err := json.Unmarshal(pit, m.Pit); err != nil {
				return m, err
			}
		}
		return m, nil
	}
	if layout != "" {
		m, err := scan(s.pool.QueryRow(ctx, `select `+cols+` from analysis.layout_maps_current where circuit_id = $1 and layout_id = $2`,
			circuit, layout), "layout")
		if errors.Is(err, pgx.ErrNoRows) {
			return m, notFound("no map of layout %s", layout)
		}
		if err == nil {
			m.HeightsM, err = s.layoutHeights(ctx, m)
		}
		return m, err
	}
	if event != "" && !IsSealed(event) {
		m, err := scan(s.pool.QueryRow(ctx, `select `+cols+` from analysis.layout_maps_current
			where layout_id = (select layout_id from analysis.event_circuits_current where event_key = $1 and circuit_id = $2)`,
			event, circuit), "event")
		if err == nil || !errors.Is(err, pgx.ErrNoRows) {
			return m, err
		}
	}
	m, err := scan(s.pool.QueryRow(ctx, `select `+cols+` from analysis.layout_maps_current
		where circuit_id = $1 order by kind = 'telemetry' desc, source_event desc limit 1`, circuit), "newest")
	if errors.Is(err, pgx.ErrNoRows) {
		return m, notFound("no map of circuit %s", circuit)
	}
	if err == nil && event == "" {
		m.HeightsM, err = s.layoutHeights(ctx, m)
	}
	return m, err
}

// layoutHeights returns the road's height at each point of a layout's map: the median of the laps measured in one
// qualifying session on the layout (the one that drew the map when it has heights, else the newest), smoothed over 70 m.
func (s *Store) layoutHeights(ctx context.Context, m CircuitMap) (*[]float64, error) {
	if m.Kind != "telemetry" || len(m.Points) == 0 {
		return nil, nil
	}
	rows, err := s.pool.Query(ctx, `with session as (
			select c.session_id from analysis.corner_sessions_current c
			where c.layout_id = $1 and c.event_key <> all($3)
				and exists (select 1 from analysis.corner_driver_traces_current t where t.session_id = c.session_id and t.height_m is not null)
			order by c.event_key = $2 desc, c.event_key desc, c.session limit 1)
		select percentile_cont(0.5) within group (order by h.m::float8)
		from session join analysis.corner_driver_traces_current t using (session_id), unnest(t.height_m) with ordinality h(m, k)
		where h.m is not null group by h.k order by h.k`, m.LayoutID, m.SourceEvent, sealed())
	if err != nil {
		return nil, err
	}
	steps, err := pgx.CollectRows(rows, pgx.RowTo[float64])
	if err != nil || len(steps) == 0 {
		return nil, err
	}
	n := len(m.Points)
	out, low := make([]float64, n), math.Inf(1)
	for i := range out {
		sum := 0.0
		for j := i - 3; j <= i+3; j++ {
			at := float64((j%n+n)%n) / float64(n) * float64(len(steps))
			k := min(int(at), len(steps)-1)
			sum += steps[k] + (at-float64(k))*(steps[(k+1)%len(steps)]-steps[k])
		}
		out[i] = sum / 7
		low = min(low, out[i])
	}
	for i := range out {
		out[i] = math.Round((out[i]-low)*10) / 10
	}
	return &out, nil
}
