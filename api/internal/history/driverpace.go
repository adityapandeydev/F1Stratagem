package history

import (
	"context"
	"sort"
)

// DriverPaceResponse is every driver's measured pace in a season, race by race, up to an event.
type DriverPaceResponse struct {
	Season  int          `json:"season"`
	AsOf    string       `json:"as_of_event"`
	Drivers []DriverPace `json:"drivers"`
}

// DriverPace is one driver's measured gaps to the quickest driver: race pace (2018 on: fuel, tyre age, compound and
// traffic taken out) and qualifying pace (1996 on, dry sessions: the best time projected to the final part of qualifying).
type DriverPace struct {
	Driver Ref `json:"driver"`
	// the team of the driver's latest measured session
	Team       Ref         `json:"team"`
	Race       []PacePoint `json:"race"`
	Qualifying []PacePoint `json:"qualifying"`
}

// PacePoint is one session's gap to the quickest driver (lower is quicker).
type PacePoint struct {
	EventKey string   `json:"event_key"`
	Round    int      `json:"round"`
	GapPct   float64  `json:"gap_pct"`
	GapS     *float64 `json:"gap_s"`
	TeamID   string   `json:"team_id"`
	// a race of which most was driven in traffic: the pace has a range of more than 0.75 % either way
	Unsure bool `json:"unsure"`
}

// unsureHalfPct: half the 80 % range of a race pace (% of a lap) from which a figure is marked as less sure.
const unsureHalfPct = 0.75

// DriverPace returns a season's driver pace up to an event (default: the season's latest).
func (s *Store) DriverPace(ctx context.Context, season int, asOfParam string) (DriverPaceResponse, error) {
	out := DriverPaceResponse{Season: season, Drivers: []DriverPace{}}
	asOf, err := s.asOf(ctx, asOfParam, season)
	if err != nil {
		return out, err
	}
	out.AsOf = asOf.EventKey
	rows, err := s.pool.Query(ctx, `
		with points as (
			select 'race' kind, d.event_key, d.round, d.driver_id, d.team_id, d.gap_pct, d.gap_s,
			       coalesce((d.interval_pct_hi - d.interval_pct_lo) / 2, 0) > $4 unsure
			from analysis.race_pace_drivers_current d
			where d.season = $1 and d.driver_id is not null and d.gap_pct is not null
			union all
			select 'qualifying', c.event_key, split_part(c.event_key, '-', 2)::int, c.driver_id, c.team_id, c.gap_pct,
			       c.projected_ms * c.gap_pct / (100 + c.gap_pct) / 1000, false
			from analysis.car_quali_drivers c join analysis.outputs o on o.id = c.output_id and o.current
			where c.session = 'qualifying' and c.in_main and c.event_key like $1::text || '-%')
		select p.kind, p.event_key, p.round, p.driver_id, coalesce(p.team_id, ''), p.gap_pct, p.gap_s, p.unsure,
		       coalesce((select coalesce(r.driver_given_name, '') || ' ' || coalesce(r.driver_family_name, '')
		         from analysis.event_results_current r where r.event_key = p.event_key and r.driver_id = p.driver_id limit 1), p.driver_id),
		       coalesce((select r.constructor_name from analysis.event_results_current r
		         where r.event_key = p.event_key and r.driver_id = p.driver_id limit 1), p.team_id, '')
		from points p
		where p.event_key <= $2 and not (p.event_key = any($3))
		order by p.event_key`, season, asOf.EventKey, sealed(), unsureHalfPct)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	idx := map[string]int{}
	for rows.Next() {
		var kind, driver, name, teamName string
		var p PacePoint
		if err := rows.Scan(&kind, &p.EventKey, &p.Round, &driver, &p.TeamID, &p.GapPct, &p.GapS, &p.Unsure, &name, &teamName); err != nil {
			return out, err
		}
		i, ok := idx[driver]
		if !ok {
			i = len(out.Drivers)
			idx[driver] = i
			out.Drivers = append(out.Drivers, DriverPace{Driver: Ref{ID: driver, Name: name}, Race: []PacePoint{}, Qualifying: []PacePoint{}})
		}
		d := &out.Drivers[i]
		d.Team = Ref{ID: p.TeamID, Name: teamName}
		if kind == "race" {
			d.Race = append(d.Race, p)
		} else {
			d.Qualifying = append(d.Qualifying, p)
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	// most measured sessions first; the page sorts by pace
	sort.SliceStable(out.Drivers, func(i, j int) bool {
		a, b := out.Drivers[i], out.Drivers[j]
		return len(a.Race)+len(a.Qualifying) > len(b.Race)+len(b.Qualifying)
	})
	return out, nil
}
