package history

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
)

// CircuitMap is a layout's map, drawn from position telemetry: the outline with the speed
// along it, F1's numbered turns and the pit lane, all in the timing feed's frame (decimetres).
type CircuitMap struct {
	LayoutID  string `json:"layout_id"`
	CircuitID string `json:"circuit_id"`
	// event: the asked weekend's own layout; newest: the circuit's newest map (no weekend
	// asked, or the weekend's layout is not known yet)
	Match string `json:"match"`
	// the weekend and session whose laps drew the outline
	SourceEvent   string `json:"source_event"`
	SourceSession string `json:"source_session"`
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
}

// Corner is a numbered turn (a letter for lettered turns such as 1A).
type Corner struct {
	Number    int     `json:"number"`
	Letter    string  `json:"letter"`
	X         float64 `json:"x"`
	Y         float64 `json:"y"`
	DistanceM float64 `json:"distance_m"`
}

// CircuitMap returns the map of the layout a weekend ran on (event, when given and
// known), else the circuit's newest map.
func (s *Store) CircuitMap(ctx context.Context, circuit, event string) (CircuitMap, error) {
	const cols = `layout_id, circuit_id, source_event, source_session, rotation, length_m, points, corners,
		corners_source, corner_fit_m, pit, pit_source`
	scan := func(row pgx.Row, match string) (CircuitMap, error) {
		m := CircuitMap{Match: match}
		var points, corners, pit []byte
		if err := row.Scan(&m.LayoutID, &m.CircuitID, &m.SourceEvent, &m.SourceSession, &m.Rotation, &m.LengthM,
			&points, &corners, &m.CornersSource, &m.CornerFitM, &pit, &m.PitSource); err != nil {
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
	if event != "" && !IsSealed(event) {
		m, err := scan(s.pool.QueryRow(ctx, `select `+cols+` from analysis.layout_maps_current
			where layout_id = (select layout_id from analysis.event_circuits_current where event_key = $1 and circuit_id = $2)`,
			event, circuit), "event")
		if err == nil || !errors.Is(err, pgx.ErrNoRows) {
			return m, err
		}
	}
	m, err := scan(s.pool.QueryRow(ctx, `select `+cols+` from analysis.layout_maps_current
		where circuit_id = $1 order by source_event desc limit 1`, circuit), "newest")
	if errors.Is(err, pgx.ErrNoRows) {
		return m, notFound("no map of circuit %s", circuit)
	}
	return m, err
}
