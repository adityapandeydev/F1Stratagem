package analysis

import (
	"context"
	"encoding/json"
	"math"
	"sort"
)

// OutlinePart is a stretch of a circuit's outline inside one kind of section.
type OutlinePart struct {
	Kind   string       `json:"kind"`
	Points [][2]float64 `json:"points"`
}

// layoutLine is a layout's line in a box from -100 to 100 (y down), with each point's share of the way round.
type layoutLine struct {
	xy [][2]float64
	at []float64
}

// newLayoutLine turns the map's points the way the official map stands and fits them into the box.
func newLayoutLine(points [][3]float64, rotation float64) layoutLine {
	sin, cos := math.Sincos(rotation * math.Pi / 180)
	l := layoutLine{}
	lo, hi := [2]float64{math.Inf(1), math.Inf(1)}, [2]float64{math.Inf(-1), math.Inf(-1)}
	for _, p := range points {
		q := [2]float64{p[0]*cos - p[1]*sin, -(p[0]*sin + p[1]*cos)}
		for k := range q {
			lo[k], hi[k] = min(lo[k], q[k]), max(hi[k], q[k])
		}
		l.xy = append(l.xy, q)
	}
	k := 200 / max(hi[0]-lo[0], hi[1]-lo[1], 1)
	way := 0.0
	for i := range l.xy {
		l.xy[i] = [2]float64{(l.xy[i][0] - (lo[0]+hi[0])/2) * k, (l.xy[i][1] - (lo[1]+hi[1])/2) * k}
		if i > 0 {
			way += math.Hypot(l.xy[i][0]-l.xy[i-1][0], l.xy[i][1]-l.xy[i-1][1])
		}
		l.at = append(l.at, way)
	}
	if n := len(l.xy); n > 1 {
		way += math.Hypot(l.xy[0][0]-l.xy[n-1][0], l.xy[0][1]-l.xy[n-1][1])
	}
	for i := range l.at {
		l.at[i] /= max(way, 1e-9)
	}
	return l
}

// parts cuts the line at the sections' ends; neighbours share a point so the drawing has no gaps.
func (l layoutLine) parts(sections []CornerSection) []OutlinePart {
	out := []OutlinePart{}
	if len(sections) == 0 || len(l.xy) < 3 {
		return out
	}
	length := sections[len(sections)-1].EndM
	for i, s := range sections {
		from := sort.SearchFloat64s(l.at, s.StartM/length)
		to := sort.SearchFloat64s(l.at, s.EndM/length)
		pts := append([][2]float64(nil), l.xy[from:min(to+1, len(l.xy))]...)
		if i == len(sections)-1 {
			pts = append(pts, l.xy[0])
		}
		if len(pts) < 2 {
			continue
		}
		pts = thin(pts, 0.35)
		for j := range pts {
			pts[j] = [2]float64{math.Round(pts[j][0]*10) / 10, math.Round(pts[j][1]*10) / 10}
		}
		out = append(out, OutlinePart{Kind: s.Kind, Points: pts})
	}
	return out
}

// thin drops the points that lie closer than tol to the line without them (Douglas-Peucker).
func thin(p [][2]float64, tol float64) [][2]float64 {
	if len(p) < 3 {
		return p
	}
	a, b := p[0], p[len(p)-1]
	far, at := 0.0, 0
	d := math.Hypot(b[0]-a[0], b[1]-a[1])
	for i := 1; i < len(p)-1; i++ {
		var off float64
		if d < 1e-9 {
			off = math.Hypot(p[i][0]-a[0], p[i][1]-a[1])
		} else {
			off = math.Abs((b[0]-a[0])*(a[1]-p[i][1])-(a[0]-p[i][0])*(b[1]-a[1])) / d
		}
		if off > far {
			far, at = off, i
		}
	}
	if far <= tol {
		return [][2]float64{a, b}
	}
	left := thin(p[:at+1], tol)
	return append(append([][2]float64(nil), left[:len(left)-1]...), thin(p[at:], tol)...)
}

// outlines reads the drawn maps of the season's layouts.
func (s *Store) outlines(ctx context.Context, circuits []CircuitProfile) (map[string]layoutLine, error) {
	ids := []string{}
	for _, c := range circuits {
		ids = append(ids, c.Layout)
	}
	rows, err := s.pool.Query(ctx, `select layout_id, rotation, points from analysis.layout_maps_current
		where kind = 'telemetry' and layout_id = any($1)`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]layoutLine{}
	for rows.Next() {
		var id string
		var rotation float64
		var raw []byte
		if err := rows.Scan(&id, &rotation, &raw); err != nil {
			return nil, err
		}
		var points [][3]float64
		if err := json.Unmarshal(raw, &points); err != nil {
			return nil, err
		}
		out[id] = newLayoutLine(points, rotation)
	}
	return out, rows.Err()
}

// cornerSpeed is a lap's average speed through its corner sections in km/h: their length over the time in them.
func cornerSpeed(sections []CornerSection, times []float64) *float64 {
	var m, t float64
	for i, s := range sections {
		if s.Kind != "straight" && i < len(times) {
			m, t = m+s.EndM-s.StartM, t+times[i]
		}
	}
	if t <= 0 {
		return nil
	}
	v := m / t * 3.6
	return &v
}

// mostAlike names for every measured lap the three other layouts of the season with the smallest difference in the
// time spent on straights and in slow, medium and fast corners.
func mostAlike(circuits []CircuitProfile) {
	for i := range circuits {
		if !circuits[i].Measured || len(circuits[i].Share) == 0 {
			continue
		}
		type near struct {
			key string
			d   float64
		}
		best := map[string]near{} // the closest session of each other layout
		for _, c := range circuits {
			if c.Layout == circuits[i].Layout || len(c.Share) == 0 {
				continue
			}
			d := 0.0
			for _, k := range sectionKinds {
				d += math.Pow(c.Share[k]-circuits[i].Share[k], 2)
			}
			if b, ok := best[c.Layout]; !ok || d < b.d {
				best[c.Layout] = near{c.EventKey, d}
			}
		}
		list := []near{}
		for _, n := range best {
			list = append(list, n)
		}
		sort.Slice(list, func(a, b int) bool {
			return list[a].d < list[b].d || list[a].d == list[b].d && list[a].key < list[b].key
		})
		for _, n := range list[:min(3, len(list))] {
			circuits[i].Like = append(circuits[i].Like, n.key)
		}
	}
}
