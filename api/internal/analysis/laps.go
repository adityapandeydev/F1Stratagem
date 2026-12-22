package analysis

import (
	"context"
	"errors"
	"net/http"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// LapSessions: the sessions of an event with lap data.
func (s *Store) LapSessions(ctx context.Context, event string) (LapSessionsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return LapSessionsResponse{}, err
	}
	rows, err := s.pool.Query(ctx, `
		select session, count(*), count(distinct driver_number) from analysis.laps_current where event_key = $1
		group by session order by min(lap_end_s) nulls last, session`, event)
	if err != nil {
		return LapSessionsResponse{}, err
	}
	defer rows.Close()
	out := LapSessionsResponse{Event: ev, Sessions: []LapSession{}}
	for rows.Next() {
		var l LapSession
		if err := rows.Scan(&l.Session, &l.Laps, &l.Drivers); err != nil {
			return out, err
		}
		out.Sessions = append(out.Sessions, l)
	}
	return out, rows.Err()
}

// A lap is compared with the field when at least this many cars drove it clean, and a driver over the race when at least
// this many of their own clean laps were.
const fieldCars, fieldLaps = 5, 5

// Laps: one session's laps, column by column, optionally for some drivers (by driver id or code).
func (s *Store) Laps(ctx context.Context, event, session string, drivers []string) (LapsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return LapsResponse{}, err
	}
	rows, err := s.pool.Query(ctx, `
		with session as (select * from analysis.laps_current where event_key = $1 and session = $2),
		field as (
			select lap_number, percentile_cont(0.5) within group (order by lap_time_s) as middle
			from session where clean and lap_time_s is not null group by lap_number having count(*) >= $4)
		select coalesce(driver_id, driver_code), coalesce(driver_code, ''), coalesce(driver_number, ''), coalesce(team_id, ''),
		       coalesce(team_name, ''), lap_number, lap_time_s, sector1_s, sector2_s, sector3_s, position, stint, compound,
		       tyre_age, coalesce(pit_in, false), coalesce(pit_out, false), track_status, coalesce(deleted, false),
		       coalesce(clean, false), speed_st, lap_end_s, gap_finish, fresh_tyre,
		       case when lap_number > 1 and not coalesce(pit_in, false) and not coalesce(pit_out, false) and not coalesce(deleted, false)
		            and coalesce(track_status, '') !~ '[4-7]' then lap_time_s - middle end
		from session left join field using (lap_number)
		where (coalesce(cardinality($3::text[]), 0) = 0 or driver_id = any($3) or lower(driver_code) = any($3))
		order by driver_number, lap_number`, event, session, drivers, fieldCars)
	if err != nil {
		return LapsResponse{}, err
	}
	defer rows.Close()
	out := LapsResponse{Event: ev, Session: session, Drivers: []LapsDriver{}}
	c := &out.Columns
	seen, against := map[string]bool{}, map[string][]float64{}
	for rows.Next() {
		var id, code, number, teamID, teamName string
		var lap int
		var lt, s1, s2, s3, age, trap *float64
		var pos, stint *int
		var comp, track *string
		var pin, pout, del, clean bool
		var end, gap, field *float64
		var fresh *bool
		if err := rows.Scan(&id, &code, &number, &teamID, &teamName, &lap, &lt, &s1, &s2, &s3, &pos, &stint, &comp, &age,
			&pin, &pout, &track, &del, &clean, &trap, &end, &gap, &fresh, &field); err != nil {
			return out, err
		}
		if !seen[id] {
			seen[id] = true
			out.Drivers = append(out.Drivers, LapsDriver{ID: id, Code: code, Number: number, Team: TeamRef{ID: teamID, Name: teamName}})
		}
		c.Driver, c.Lap, c.LapTimeS = append(c.Driver, id), append(c.Lap, lap), append(c.LapTimeS, lt)
		c.Sector1S, c.Sector2S, c.Sector3S = append(c.Sector1S, s1), append(c.Sector2S, s2), append(c.Sector3S, s3)
		c.Position, c.Stint, c.Compound, c.TyreAge = append(c.Position, pos), append(c.Stint, stint), append(c.Compound, comp), append(c.TyreAge, age)
		c.PitIn, c.PitOut, c.Track = append(c.PitIn, pin), append(c.PitOut, pout), append(c.Track, track)
		c.Deleted, c.Clean, c.SpeedTrap = append(c.Deleted, del), append(c.Clean, clean), append(c.SpeedTrap, trap)
		c.LapEndS, c.GapAheadS, c.FreshTyre = append(c.LapEndS, end), append(c.GapAheadS, gap), append(c.FreshTyre, fresh)
		c.VsFieldS = append(c.VsFieldS, field)
		if field != nil && clean {
			against[id] = append(against[id], *field)
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	out.Count = len(c.Lap)
	if out.Count == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s laps for %s", session, event)
	}
	for i, d := range out.Drivers {
		if v := against[d.ID]; len(v) >= fieldLaps {
			m := medianOf(v)
			out.Drivers[i].VsFieldS = &m
		}
	}
	results, err := s.officialResults(ctx, event, session)
	if err != nil {
		return out, err
	}
	finishingOrder(&out, results)
	return out, nil
}

// officialResults: the classification of a race or sprint, empty while it is not published.
func (s *Store) officialResults(ctx context.Context, event, session string) ([]history.ResultRow, error) {
	r, err := s.history.Results(ctx, event, session)
	var none *web.Error
	if errors.As(err, &none) && none.Status == http.StatusNotFound {
		return nil, nil
	}
	return r.Results, err
}

// winnerOf: the winner's row; nil while there is no result.
func winnerOf(results []history.ResultRow) *history.ResultRow {
	for i, r := range results {
		if r.Position != nil && *r.Position == 1 {
			return &results[i]
		}
	}
	return nil
}

// finishingOrder gives the drivers their official place and time behind the winner and puts them in that order. Drivers
// without a place come after the others, by laps completed and then their place on the road at the end of the last one.
func finishingOrder(out *LapsResponse, results []history.ResultRow) {
	type road struct{ laps, last, position int }
	onRoad := map[string]road{}
	for i, id := range out.Columns.Driver {
		r := onRoad[id]
		r.laps++
		if lap := out.Columns.Lap[i]; lap >= r.last {
			r.last, r.position = lap, 99
			if p := out.Columns.Position[i]; p != nil {
				r.position = *p
			}
		}
		onRoad[id] = r
	}
	official := map[string]history.ResultRow{}
	for _, r := range results {
		official[r.Driver.ID] = r
	}
	winner := winnerOf(results)
	for i := range out.Drivers {
		d := &out.Drivers[i]
		r := official[d.ID]
		d.Place = r.Position
		if winner != nil && winner.TimeMS != nil && r.TimeMS != nil && r.Laps != nil && winner.Laps != nil && *r.Laps == *winner.Laps {
			behind := float64(*r.TimeMS-*winner.TimeMS) / 1000
			d.BehindS = &behind
		}
	}
	sort.SliceStable(out.Drivers, func(a, b int) bool {
		x, y := out.Drivers[a], out.Drivers[b]
		if x.Place != nil && y.Place != nil {
			return *x.Place < *y.Place
		}
		if x.Place != nil || y.Place != nil {
			return x.Place != nil
		}
		p, q := onRoad[x.ID], onRoad[y.ID]
		if p.laps != q.laps {
			return p.laps > q.laps
		}
		return p.position < q.position
	})
}
