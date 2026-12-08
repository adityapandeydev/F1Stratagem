package analysis

import (
	"context"
	"net/http"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// lapSessions are the sessions the lap table holds.
var lapSessions = map[string]bool{"race": true, "sprint": true, "qualifying": true, "sprint_qualifying": true}

// FastestLapsResponse is a session's fastest laps: each driver's best lap with its sectors and speed traps, their best
// sectors and the lap those make, their top speeds, and in qualifying their best lap in each part.
type FastestLapsResponse struct {
	Event   history.Event `json:"event"`
	Session string        `json:"session"`
	// the session's best of each: lap, sectors, the ideal lap from the best sectors, speed traps
	Best    FastBest        `json:"best"`
	Drivers []FastLapDriver `json:"drivers"`
	Parts   []string        `json:"parts"`
}

type FastBest struct {
	Lap   *float64 `json:"lap"`
	S1    *float64 `json:"s1"`
	S2    *float64 `json:"s2"`
	S3    *float64 `json:"s3"`
	Ideal *float64 `json:"ideal"`
	I1    *float64 `json:"i1"`
	I2    *float64 `json:"i2"`
	FL    *float64 `json:"fl"`
	ST    *float64 `json:"st"`
}

// FastLapDriver is one driver of the session. Laps counts timed laps that stood (deleted laps are counted apart and
// never used).
type FastLapDriver struct {
	Driver  LapDriver `json:"driver"`
	Best    *FastLap  `json:"best"`
	S1      *float64  `json:"s1"`
	S2      *float64  `json:"s2"`
	S3      *float64  `json:"s3"`
	Ideal   *float64  `json:"ideal"`
	I1      *float64  `json:"i1"`
	I2      *float64  `json:"i2"`
	FL      *float64  `json:"fl"`
	ST      *float64  `json:"st"`
	Laps    int       `json:"laps"`
	Deleted int       `json:"deleted"`
	// qualifying: the best lap in each part the driver ran (Q1-Q3 or SQ1-SQ3)
	Parts []PartBest `json:"parts"`
}

type FastLap struct {
	Lap      int      `json:"lap"`
	TimeS    float64  `json:"time_s"`
	S1       *float64 `json:"s1"`
	S2       *float64 `json:"s2"`
	S3       *float64 `json:"s3"`
	Compound *string  `json:"compound"`
	TyreAge  *float64 `json:"tyre_age"`
	Part     *string  `json:"part"`
	ST       *float64 `json:"st"`
}

type PartBest struct {
	Part  string  `json:"part"`
	TimeS float64 `json:"time_s"`
	Lap   int     `json:"lap"`
}

func minp(a *float64, b *float64) *float64 {
	if b == nil || (a != nil && *a <= *b) {
		return a
	}
	v := *b
	return &v
}

func maxp(a *float64, b *float64) *float64 {
	if b == nil || (a != nil && *a >= *b) {
		return a
	}
	v := *b
	return &v
}

// FastestLaps reads one session's laps and keeps each driver's bests.
func (s *Store) FastestLaps(ctx context.Context, event, session string) (FastestLapsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return FastestLapsResponse{}, err
	}
	rows, err := s.pool.Query(ctx, `
		select coalesce(driver_id, driver_code), coalesce(driver_code, ''), coalesce(driver_number, ''), coalesce(team_id, ''),
		       coalesce(team_name, ''), lap_number, lap_time_s, sector1_s, sector2_s, sector3_s, compound, tyre_age, segment,
		       coalesce(deleted, false), speed_i1, speed_i2, speed_fl, speed_st
		from analysis.laps_current
		where event_key = $1 and session = $2
		order by driver_number, lap_number`, event, session)
	if err != nil {
		return FastestLapsResponse{}, err
	}
	defer rows.Close()
	out := FastestLapsResponse{Event: ev, Session: session, Drivers: []FastLapDriver{}, Parts: []string{}}
	idx := map[string]int{}
	parts := map[string]bool{}
	for rows.Next() {
		var id, code, number, teamID, teamName string
		var lap int
		var lt, s1, s2, s3, age, i1, i2, fl, st *float64
		var comp, part *string
		var del bool
		if err := rows.Scan(&id, &code, &number, &teamID, &teamName, &lap, &lt, &s1, &s2, &s3, &comp, &age, &part, &del,
			&i1, &i2, &fl, &st); err != nil {
			return out, err
		}
		i, ok := idx[id]
		if !ok {
			i = len(out.Drivers)
			idx[id] = i
			out.Drivers = append(out.Drivers, FastLapDriver{Driver: LapDriver{ID: id, Code: code, Number: number,
				Team: TeamRef{ID: teamID, Name: teamName}}, Parts: []PartBest{}})
		}
		d := &out.Drivers[i]
		if del {
			d.Deleted++
			continue
		}
		// speed traps count on every lap that stood, timed or not
		d.I1, d.I2, d.FL, d.ST = maxp(d.I1, i1), maxp(d.I2, i2), maxp(d.FL, fl), maxp(d.ST, st)
		d.S1, d.S2, d.S3 = minp(d.S1, s1), minp(d.S2, s2), minp(d.S3, s3)
		if lt == nil {
			continue
		}
		d.Laps++
		if d.Best == nil || *lt < d.Best.TimeS {
			d.Best = &FastLap{Lap: lap, TimeS: *lt, S1: s1, S2: s2, S3: s3, Compound: comp, TyreAge: age, Part: part, ST: st}
		}
		if part != nil && (session == "qualifying" || session == "sprint_qualifying") {
			parts[*part] = true
			found := false
			for k := range d.Parts {
				if d.Parts[k].Part == *part {
					found = true
					if *lt < d.Parts[k].TimeS {
						d.Parts[k] = PartBest{Part: *part, TimeS: *lt, Lap: lap}
					}
				}
			}
			if !found {
				d.Parts = append(d.Parts, PartBest{Part: *part, TimeS: *lt, Lap: lap})
			}
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Drivers) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s laps for %s", session, event)
	}
	b := &out.Best
	for i := range out.Drivers {
		d := &out.Drivers[i]
		if d.S1 != nil && d.S2 != nil && d.S3 != nil {
			v := *d.S1 + *d.S2 + *d.S3
			d.Ideal = &v
		}
		sort.Slice(d.Parts, func(x, y int) bool { return d.Parts[x].Part < d.Parts[y].Part })
		if d.Best != nil {
			b.Lap = minp(b.Lap, &d.Best.TimeS)
		}
		b.S1, b.S2, b.S3, b.Ideal = minp(b.S1, d.S1), minp(b.S2, d.S2), minp(b.S3, d.S3), minp(b.Ideal, d.Ideal)
		b.I1, b.I2, b.FL, b.ST = maxp(b.I1, d.I1), maxp(b.I2, d.I2), maxp(b.FL, d.FL), maxp(b.ST, d.ST)
	}
	if b.S1 != nil && b.S2 != nil && b.S3 != nil {
		v := *b.S1 + *b.S2 + *b.S3
		b.Ideal = &v
	}
	for p := range parts {
		out.Parts = append(out.Parts, p)
	}
	sort.Strings(out.Parts)
	// quickest lap first; drivers without a timed lap last
	sort.SliceStable(out.Drivers, func(i, j int) bool {
		a, c := out.Drivers[i].Best, out.Drivers[j].Best
		if a == nil || c == nil {
			return a != nil
		}
		return a.TimeS < c.TimeS
	})
	return out, nil
}
