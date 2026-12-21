package analysis

import (
	"context"
	"fmt"
	"math"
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
	// the weather the timing feed reported during the session; nil when it reported none
	Weather *SessionWeather `json:"weather"`
	// set when the quickest lap is a disqualified driver's: the official list leaves it out
	Disqualified *DisqualifiedBest `json:"disqualified"`
}

// DisqualifiedBest is the quickest lap of a race whose driver was disqualified, and the quickest of the others, which is the
// official fastest lap.
type DisqualifiedBest struct {
	Driver    LapDriver `json:"driver"`
	TimeS     float64   `json:"time_s"`
	Official  LapDriver `json:"official"`
	OfficialS float64   `json:"official_s"`
}

func disqualifiedBest(drivers []FastLapDriver, results []history.ResultRow) *DisqualifiedBest {
	out := map[string]bool{}
	for _, r := range results {
		out[r.Driver.ID] = r.PositionText == "D"
	}
	var first, official *FastLapDriver
	for i := range drivers {
		d := &drivers[i]
		if d.Best == nil {
			continue
		}
		if first == nil || d.Best.TimeS < first.Best.TimeS {
			first = d
		}
		if !out[d.Driver.ID] && (official == nil || d.Best.TimeS < official.Best.TimeS) {
			official = d
		}
	}
	if official == nil || first == official {
		return nil
	}
	return &DisqualifiedBest{Driver: first.Driver, TimeS: first.Best.TimeS, Official: official.Driver, OfficialS: official.Best.TimeS}
}

// SessionWeather is the range of the session's weather readings (about one a minute): track and air temperature in °C,
// and whether rain was reported at any reading.
type SessionWeather struct {
	TrackMin *float64 `json:"track_min"`
	TrackMax *float64 `json:"track_max"`
	AirMin   *float64 `json:"air_min"`
	AirMax   *float64 `json:"air_max"`
	Rain     bool     `json:"rain"`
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

// FastLapDriver is one driver of the session. Laps counts the timed laps that count: not deleted, not an out-lap or an
// in-lap, and in qualifying no more than 10 s off the session's best. Note says why a driver has no lap that counts.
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
	Note    string    `json:"note"`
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
	// a new set when fitted (false: a used set)
	FreshTyre *bool    `json:"fresh_tyre"`
	Part      *string  `json:"part"`
	ST        *float64 `json:"st"`
	// track temperature (°C) of the reading nearest the middle of the lap, within two minutes of it
	TrackC *float64 `json:"track_c"`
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

// maxOffBest: in qualifying a lap further than this off the session's best is not a push lap (a crash, a lap cut short
// by a flag, a cool-down) and does not count.
const maxOffBest = 10.0

// maxReadingGap: a lap's track temperature is the reading nearest the middle of the lap, if one is this close (s).
const maxReadingGap = 120.0

type weatherReading struct {
	t       float64
	track   *float64
	air     *float64
	raining bool
}

// sessionWeather reads the session's weather readings in time order and their range.
func (s *Store) sessionWeather(ctx context.Context, event, session string) ([]weatherReading, *SessionWeather, error) {
	rows, err := s.pool.Query(ctx, `
		select t_s, track_c, air_c, coalesce(rain, false) from analysis.weather_current
		where event_key = $1 and session = $2 order by t_s`, event, session)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var out []weatherReading
	w := &SessionWeather{}
	for rows.Next() {
		var r weatherReading
		if err := rows.Scan(&r.t, &r.track, &r.air, &r.raining); err != nil {
			return nil, nil, err
		}
		out = append(out, r)
		w.TrackMin, w.TrackMax = minp(w.TrackMin, r.track), maxp(w.TrackMax, r.track)
		w.AirMin, w.AirMax = minp(w.AirMin, r.air), maxp(w.AirMax, r.air)
		w.Rain = w.Rain || r.raining
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	if len(out) == 0 {
		return nil, nil, nil
	}
	return out, w, nil
}

// trackAt is the track temperature of the reading nearest t that has one, if within maxReadingGap.
func trackAt(readings []weatherReading, t float64) *float64 {
	var best *float64
	gap := maxReadingGap
	for _, r := range readings {
		if r.track == nil {
			continue
		}
		if d := math.Abs(r.t - t); d <= gap {
			best, gap = r.track, d
		}
	}
	return best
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
		       coalesce(deleted, false), speed_i1, speed_i2, speed_fl, speed_st, coalesce(pit_in, false), coalesce(pit_out, false), fresh_tyre, lap_end_s
		from analysis.laps_current
		where event_key = $1 and session = $2
		order by driver_number, lap_number`, event, session)
	if err != nil {
		return FastestLapsResponse{}, err
	}
	defer rows.Close()
	out := FastestLapsResponse{Event: ev, Session: session, Drivers: []FastLapDriver{}, Parts: []string{}}
	qualifying := session == "qualifying" || session == "sprint_qualifying"
	var results []history.ResultRow
	if session == "race" || session == "sprint" {
		if results, err = s.officialResults(ctx, event, session); err != nil {
			return FastestLapsResponse{}, err
		}
	}
	// the race ends with the last lap of the result: laps driven after it (a flag waved too early) are not part of it
	lastLap := math.MaxInt
	if w := winnerOf(results); w != nil && w.Laps != nil && *w.Laps > 0 {
		lastLap = *w.Laps
	}
	type timed struct {
		driver int
		lap    int
		time   float64
		s1, s2 *float64
		s3     *float64
		comp   *string
		age    *float64
		fresh  *bool
		part   *string
		st     *float64
		end    *float64
	}
	var laps []timed
	sessionBest := 0.0
	idx := map[string]int{}
	for rows.Next() {
		var id, code, number, teamID, teamName string
		var lap int
		var lt, s1, s2, s3, age, i1, i2, fl, st *float64
		var comp, part *string
		var del, pin, pout bool
		var fresh *bool
		var end *float64
		if err := rows.Scan(&id, &code, &number, &teamID, &teamName, &lap, &lt, &s1, &s2, &s3, &comp, &age, &part, &del,
			&i1, &i2, &fl, &st, &pin, &pout, &fresh, &end); err != nil {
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
		if lap > lastLap {
			continue
		}
		if del {
			d.Deleted++
			continue
		}
		// speed traps count on every lap that stood, timed or not
		d.I1, d.I2, d.FL, d.ST = maxp(d.I1, i1), maxp(d.I2, i2), maxp(d.FL, fl), maxp(d.ST, st)
		if pin || pout {
			continue // out-laps and in-laps are not flying laps: neither their time nor their sectors count
		}
		if lt == nil {
			// a lap cut short still has the sectors it completed
			d.S1, d.S2, d.S3 = minp(d.S1, s1), minp(d.S2, s2), minp(d.S3, s3)
			continue
		}
		laps = append(laps, timed{i, lap, *lt, s1, s2, s3, comp, age, fresh, part, st, end})
		if sessionBest == 0 || *lt < sessionBest {
			sessionBest = *lt
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	readings, weather, err := s.sessionWeather(ctx, event, session)
	if err != nil {
		return out, err
	}
	out.Weather = weather
	parts := map[string]bool{}
	for _, l := range laps {
		d := &out.Drivers[l.driver]
		if qualifying && l.time > sessionBest+maxOffBest {
			continue
		}
		d.S1, d.S2, d.S3 = minp(d.S1, l.s1), minp(d.S2, l.s2), minp(d.S3, l.s3)
		d.Laps++
		if d.Best == nil || l.time < d.Best.TimeS {
			d.Best = &FastLap{Lap: l.lap, TimeS: l.time, S1: l.s1, S2: l.s2, S3: l.s3, Compound: l.comp, TyreAge: l.age, FreshTyre: l.fresh, Part: l.part, ST: l.st}
			if l.end != nil {
				d.Best.TrackC = trackAt(readings, *l.end-l.time/2)
			}
		}
		if l.part != nil && qualifying {
			parts[*l.part] = true
			found := false
			for k := range d.Parts {
				if d.Parts[k].Part == *l.part {
					found = true
					if l.time < d.Parts[k].TimeS {
						d.Parts[k] = PartBest{Part: *l.part, TimeS: l.time, Lap: l.lap}
					}
				}
			}
			if !found {
				d.Parts = append(d.Parts, PartBest{Part: *l.part, TimeS: l.time, Lap: l.lap})
			}
		}
	}
	for i := range out.Drivers {
		if d := &out.Drivers[i]; d.Best == nil {
			d.Note = "No flying lap that counts: only out-laps, in-laps"
			if qualifying {
				d.Note += " or laps more than 10 s off the session's best"
			}
			if d.Deleted > 0 {
				d.Note += fmt.Sprintf("; %d deleted", d.Deleted)
			}
			d.Note += "."
			// sectors of laps cut short are kept only for drivers with a lap that counts
			d.S1, d.S2, d.S3 = nil, nil, nil
		}
	}
	if len(out.Drivers) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s laps for %s", session, event)
	}
	out.Disqualified = disqualifiedBest(out.Drivers, results)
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
