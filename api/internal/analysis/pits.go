package analysis

import (
	"context"
	"net/http"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// PitStop is one stop: time in the pit lane (exit minus entry) and time lost (in-lap and out-lap against the field on
// the same laps, the driver's own pace taken out). Condition: green, sc, vsc or red. Note: why there is no time lost.
type PitStop struct {
	Driver       LapDriver `json:"driver"`
	Stop         int       `json:"stop"`
	Lap          int       `json:"lap"`
	CompoundFrom *string   `json:"compound_from"`
	CompoundTo   *string   `json:"compound_to"`
	FreshTyre    *bool     `json:"fresh_tyre"`
	PitLaneS     *float64  `json:"pit_lane_s"`
	LossS        *float64  `json:"loss_s"`
	Condition    string    `json:"condition"`
	Note         string    `json:"note"`
	// more than 10 s over the race's median pit lane time: a repair, a penalty or a problem
	Long bool `json:"long"`
}

// stopsWithLong is pit_stops_current with each stop's race median pit lane time and its long flag.
const stopsWithLong = `(select p.*, m.lane_median, coalesce(p.pit_lane_s > m.lane_median + 10, false) long
	from analysis.pit_stops_current p
	left join (select session_id, percentile_cont(0.5) within group (order by pit_lane_s) lane_median
	           from analysis.pit_stops_current where condition <> 'red' group by session_id) m using (session_id)) p`

// PitMedian is the median time lost and pit lane time of the stops made under one condition, long stops left out.
type PitMedian struct {
	Condition string   `json:"condition"`
	Stops     int      `json:"stops"`
	LossS     *float64 `json:"loss_s"`
	PitLaneS  *float64 `json:"pit_lane_s"`
}

type EventPitStopsResponse struct {
	Event   history.Event `json:"event"`
	Session string        `json:"session"`
	Stops   []PitStop     `json:"stops"`
	Medians []PitMedian   `json:"medians"`
}

// SeasonPitTeam is one team's stops over a season: each stop's pit lane time against its race's median (a fair
// comparison across pit lanes of different length), long stops counted apart.
type SeasonPitTeam struct {
	Team  TeamRef `json:"team"`
	Stops int     `json:"stops"`
	// median of pit lane time minus the race's median, long stops left out
	VsRaceS   *float64 `json:"vs_race_s"`
	LongStops int      `json:"long_stops"`
}

// SeasonPitRace is one race's median time lost per condition: the cost of a stop at that track.
type SeasonPitRace struct {
	EventKey string      `json:"event_key"`
	Round    int         `json:"round"`
	Medians  []PitMedian `json:"medians"`
}

type SeasonPitStopsResponse struct {
	Season int             `json:"season"`
	Teams  []SeasonPitTeam `json:"teams"`
	Races  []SeasonPitRace `json:"races"`
}

func (s *Store) EventPitStops(ctx context.Context, event, session string) (EventPitStopsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventPitStopsResponse{}, err
	}
	out := EventPitStopsResponse{Event: ev, Session: session, Stops: []PitStop{}, Medians: []PitMedian{}}
	rows, err := s.pool.Query(ctx, `
		select coalesce(driver_id, driver_code), driver_code, driver_number, coalesce(team_id, ''), team_name, stop, lap,
		       compound_from, compound_to, fresh_tyre, pit_lane_s, loss_s, condition, note, long
		from `+stopsWithLong+` where event_key = $1 and session = $2 order by lap, pit_lane_s`, event, session)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var p PitStop
		if err := rows.Scan(&p.Driver.ID, &p.Driver.Code, &p.Driver.Number, &p.Driver.Team.ID, &p.Driver.Team.Name, &p.Stop, &p.Lap,
			&p.CompoundFrom, &p.CompoundTo, &p.FreshTyre, &p.PitLaneS, &p.LossS, &p.Condition, &p.Note, &p.Long); err != nil {
			return out, err
		}
		out.Stops = append(out.Stops, p)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Stops) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s pit stops for %s", session, event)
	}
	out.Medians, err = s.pitMedians(ctx, `event_key = $1 and session = $2`, event, session)
	return out, err
}

func (s *Store) pitMedians(ctx context.Context, where string, args ...any) ([]PitMedian, error) {
	rows, err := s.pool.Query(ctx, `
		select condition, count(*)::int, percentile_cont(0.5) within group (order by loss_s),
		       percentile_cont(0.5) within group (order by pit_lane_s)
		from `+stopsWithLong+` where `+where+` and condition <> 'red' and not long
		group by condition order by array_position(array['green', 'vsc', 'sc'], condition)`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PitMedian{}
	for rows.Next() {
		var m PitMedian
		if err := rows.Scan(&m.Condition, &m.Stops, &m.LossS, &m.PitLaneS); err != nil {
			return out, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Store) SeasonPitStops(ctx context.Context, season int) (SeasonPitStopsResponse, error) {
	out := SeasonPitStopsResponse{Season: season, Teams: []SeasonPitTeam{}, Races: []SeasonPitRace{}}
	rows, err := s.pool.Query(ctx, `
		select coalesce(team_id, ''), (array_agg(team_name order by event_key desc))[1], count(*)::int,
		       percentile_cont(0.5) within group (order by pit_lane_s - lane_median) filter (where not long),
		       (count(*) filter (where long))::int
		from `+stopsWithLong+`
		where season = $1 and session = 'race' and condition <> 'red' and pit_lane_s is not null and not (event_key = any($2))
		group by 1 order by 4`, season, sealed.Events)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var t SeasonPitTeam
		if err := rows.Scan(&t.Team.ID, &t.Team.Name, &t.Stops, &t.VsRaceS, &t.LongStops); err != nil {
			rows.Close()
			return out, err
		}
		out.Teams = append(out.Teams, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	ev, err := s.pool.Query(ctx, `select distinct event_key, round from analysis.pit_stops_current
		where season = $1 and session = 'race' and not (event_key = any($2)) order by 1`, season, sealed.Events)
	if err != nil {
		return out, err
	}
	for ev.Next() {
		var r SeasonPitRace
		if err := ev.Scan(&r.EventKey, &r.Round); err != nil {
			ev.Close()
			return out, err
		}
		out.Races = append(out.Races, r)
	}
	ev.Close()
	for i := range out.Races {
		if out.Races[i].Medians, err = s.pitMedians(ctx, `event_key = $1 and session = 'race'`, out.Races[i].EventKey); err != nil {
			return out, err
		}
	}
	if len(out.Races) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no pit stops for %d", season)
	}
	return out, nil
}
