package analysis

import (
	"context"
	"net/http"
	"sort"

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
	// a time penalty was served at it: part of its time is the penalty
	Penalty bool `json:"penalty"`
}

// penaltyStops lists the stops at which a penalty was served: the driver's first stop from the lap the penalty was given.
const penaltyStops = `(select distinct session_id, driver_number, lap from (
	select pe.session_id, pe.driver_number, min(q.lap) lap from analysis.race_penalties_current pe
	join analysis.pit_stops_current q on q.session_id = pe.session_id and q.driver_number = pe.driver_number and q.lap >= pe.lap
	where pe.kind in ('time', 'drive_through', 'stop_go') group by pe.session_id, pe.driver_number, pe.lap) x)`

// stopsWithLong is pit_stops_current with each stop's race median pit lane time, its long flag and its penalty flag.
const stopsWithLong = `(select p.*, m.lane_median, coalesce(p.pit_lane_s > m.lane_median + 10, false) long, sv.lap is not null penalty
	from analysis.pit_stops_current p
	left join ` + penaltyStops + ` sv using (session_id, driver_number, lap)
	left join (select session_id, percentile_cont(0.5) within group (order by pit_lane_s) lane_median
	           from analysis.pit_stops_current where condition <> 'red' group by session_id) m using (session_id)) p`

// PitMedian is the median time lost and pit lane time of the stops made under one condition, long stops and stops with a
// penalty left out.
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
	Crews   CrewLosses    `json:"crews"`
}

// CrewLoss is a team's typical (median) time lost per stop at one race, and how much more that is than the quickest crew's. Stops:
// the ones it rests on, the quickest first.
type CrewLoss struct {
	Team  TeamRef    `json:"team"`
	LossS float64    `json:"loss_s"`
	MoreS float64    `json:"more_s"`
	Stops []LossStop `json:"stops"`
}

type LossStop struct {
	Driver string  `json:"driver"`
	Lap    int     `json:"lap"`
	LossS  float64 `json:"loss_s"`
}

// CrewLosses: the crews from the quickest to the slowest. The rest counts the stops left out: under a safety car, a virtual safety
// car or a red flag; with a penalty served; long ones; and those without a measured loss.
type CrewLosses struct {
	Teams      []CrewLoss `json:"teams"`
	Neutral    int        `json:"neutral"`
	Penalties  int        `json:"penalties"`
	Long       int        `json:"long"`
	Unmeasured int        `json:"unmeasured"`
}

func crewLosses(stops []PitStop) CrewLosses {
	out := CrewLosses{Teams: []CrewLoss{}}
	at := map[string]int{}
	for _, p := range stops {
		switch {
		case p.Condition != "green":
			out.Neutral++
			continue
		case p.Penalty:
			out.Penalties++
			continue
		case p.Long:
			out.Long++
			continue
		case p.LossS == nil:
			out.Unmeasured++
			continue
		}
		i, ok := at[p.Driver.Team.Name]
		if !ok {
			i = len(out.Teams)
			at[p.Driver.Team.Name], out.Teams = i, append(out.Teams, CrewLoss{Team: p.Driver.Team})
		}
		out.Teams[i].Stops = append(out.Teams[i].Stops, LossStop{Driver: p.Driver.Code, Lap: p.Lap, LossS: *p.LossS})
	}
	for i := range out.Teams {
		t := &out.Teams[i]
		sort.SliceStable(t.Stops, func(a, b int) bool { return t.Stops[a].LossS < t.Stops[b].LossS })
		v := make([]float64, len(t.Stops))
		for k, x := range t.Stops {
			v[k] = x.LossS
		}
		t.LossS = middle(v)
	}
	sort.SliceStable(out.Teams, func(a, b int) bool { return out.Teams[a].LossS < out.Teams[b].LossS })
	for i := range out.Teams {
		out.Teams[i].MoreS = out.Teams[i].LossS - out.Teams[0].LossS
	}
	return out
}

// SeasonPitRace is one race's median time lost per condition: the cost of a stop at that track.
type SeasonPitRace struct {
	EventKey string      `json:"event_key"`
	Round    int         `json:"round"`
	Medians  []PitMedian `json:"medians"`
}

type SeasonPitStopsResponse struct {
	Season int             `json:"season"`
	Crews  PitCrews        `json:"crews"`
	Races  []SeasonPitRace `json:"races"`
}

func (s *Store) EventPitStops(ctx context.Context, event, session string) (EventPitStopsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventPitStopsResponse{}, err
	}
	out := EventPitStopsResponse{Event: ev, Session: session, Stops: []PitStop{}, Medians: []PitMedian{}, Crews: CrewLosses{Teams: []CrewLoss{}}}
	rows, err := s.pool.Query(ctx, `
		select coalesce(driver_id, driver_code), driver_code, driver_number, coalesce(team_id, ''), team_name, stop, lap,
		       compound_from, compound_to, fresh_tyre, pit_lane_s, loss_s, condition, note, long, penalty
		from `+stopsWithLong+` where event_key = $1 and session = $2 order by lap, pit_lane_s`, event, session)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var p PitStop
		if err := rows.Scan(&p.Driver.ID, &p.Driver.Code, &p.Driver.Number, &p.Driver.Team.ID, &p.Driver.Team.Name, &p.Stop, &p.Lap,
			&p.CompoundFrom, &p.CompoundTo, &p.FreshTyre, &p.PitLaneS, &p.LossS, &p.Condition, &p.Note, &p.Long, &p.Penalty); err != nil {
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
	out.Crews = crewLosses(out.Stops)
	out.Medians, err = s.pitMedians(ctx, `event_key = $1 and session = $2`, event, session)
	return out, err
}

func (s *Store) pitMedians(ctx context.Context, where string, args ...any) ([]PitMedian, error) {
	rows, err := s.pool.Query(ctx, `
		select condition, count(*)::int, percentile_cont(0.5) within group (order by loss_s),
		       percentile_cont(0.5) within group (order by pit_lane_s)
		from `+stopsWithLong+` where `+where+` and condition <> 'red' and not long and not penalty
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
	out := SeasonPitStopsResponse{Season: season, Races: []SeasonPitRace{}}
	stops, err := s.crewStops(ctx, season)
	if err != nil {
		return out, err
	}
	out.Crews = pitCrews(stops, season)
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
