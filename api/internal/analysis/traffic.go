package analysis

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// TrafficDriver is one driver's racing laps (green, after lap 1, no pit laps): in clear air (more than 2 s behind the
// car ahead at all three timing lines), in traffic (within 2 s at any) and close (within 1 s). LostS: seconds lost on
// the traffic laps the race pace fit could compare with that driver's clear-air pace (MeasuredLaps of them); Note:
// why some or all could not be compared.
type TrafficDriver struct {
	Driver       LapDriver `json:"driver"`
	RacingLaps   int       `json:"racing_laps"`
	ClearLaps    int       `json:"clear_laps"`
	TrafficLaps  int       `json:"traffic_laps"`
	CloseLaps    int       `json:"close_laps"`
	MeasuredLaps int       `json:"measured_laps"`
	LostS        *float64  `json:"lost_s"`
	LostCloseS   *float64  `json:"lost_close_s"`
	LostFarS     *float64  `json:"lost_far_s"`
	Note         string    `json:"note"`
	// Consistency: the spread (standard deviation) of the driver's laps at racing speed (ConsistencyLaps of them) around their own
	// pace, what the whole field felt on each lap and the drift of each run taken out; why when there is none.
	ConsistencyLaps int      `json:"consistency_laps"`
	ConsistencySdS  *float64 `json:"consistency_sd_s"`
	// ConsistencyAllowedS: the same with the car allowed for, as it would be in the middle car of the field: a slower car is harder to
	// drive at one pace. Null without a figure or without a measured car.
	ConsistencyAllowedS *float64 `json:"consistency_allowed_s"`
	ConsistencyNote     string   `json:"consistency_note"`
	// the laps that figure rests on, in order
	SteadyLaps []SteadyLap `json:"steady_laps"`
}

// SteadyLap is one counted lap: seconds slower (above nought) or quicker than the driver's own pace, the field's effect on the
// lap and the run's drift taken out.
type SteadyLap struct {
	Lap  int     `json:"lap"`
	OffS float64 `json:"off_s"`
}

type EventTrafficResponse struct {
	Event   history.Event   `json:"event"`
	Session string          `json:"session"`
	Drivers []TrafficDriver `json:"drivers"`
}

// SeasonTraffic is a driver's or team's season in races: share of racing laps in clear air, time lost in traffic over
// the season, in a typical race (the median over its measured races: one race behind a train cannot set the season),
// and per traffic lap. A team's race: its two cars together.
type SeasonTraffic struct {
	Team       TeamRef    `json:"team"`
	Driver     *LapDriver `json:"driver,omitempty"`
	FamilyName string     `json:"family_name,omitempty"` // drivers only
	Races      int        `json:"races"`
	// measured in at least half of the races, so it can be named for the most clear air or traffic
	Regular        bool     `json:"regular"`
	RacingLaps     int      `json:"racing_laps"`
	ClearShare     float64  `json:"clear_share"`
	CloseShare     float64  `json:"close_share"`
	LostS          float64  `json:"lost_s"`
	LostMedianRace float64  `json:"lost_median_race_s"`
	LostPerLap     *float64 `json:"lost_per_lap_s"`
	// drivers only: medians of the races' consistency figures, as measured and with the car allowed for, over ConsistencyRaces races
	ConsistencySdS      *float64 `json:"consistency_sd_s,omitempty"`
	ConsistencyAllowedS *float64 `json:"consistency_allowed_s,omitempty"`
	ConsistencyRaces    int      `json:"consistency_races"`
	// the driver's place by the median with the car allowed for, the lowest first; null with fewer races than ConsistencyMinRaces
	ConsistencyPlace *int `json:"consistency_place,omitempty"`
}

type SeasonTrafficResponse struct {
	Season  int             `json:"season"`
	Drivers []SeasonTraffic `json:"drivers"`
	Teams   []SeasonTraffic `json:"teams"`
	// the season's races with lap data so far, and how many of them a driver needs for a consistency place: half
	SeasonRaces         int `json:"season_races"`
	ConsistencyMinRaces int `json:"consistency_min_races"`
}

// placeConsistency places the drivers by the lap scatter of their typical race, the car allowed for, the steadiest first; only those with
// the figure in at least minRaces races, so that a few steady races do not beat a steady season.
func placeConsistency(drivers []SeasonTraffic, minRaces int) {
	var placed []*SeasonTraffic
	for i := range drivers {
		if d := &drivers[i]; d.ConsistencyAllowedS != nil && d.ConsistencyRaces >= minRaces {
			placed = append(placed, d)
		}
	}
	sort.SliceStable(placed, func(a, b int) bool { return *placed[a].ConsistencyAllowedS < *placed[b].ConsistencyAllowedS })
	for i, d := range placed {
		place := i + 1
		d.ConsistencyPlace = &place
	}
}

func trafficNote(code string, traffic, measured int) string {
	switch {
	case traffic == 0 || measured == traffic:
		return ""
	case measured == 0:
		return fmt.Sprintf("No time lost measured: %s had too few clear-air laps (5 needed) to set their own pace.", code)
	default:
		return fmt.Sprintf("%d of %d laps in traffic not compared: no clear-air lap on that lap number or those tyres to compare with.", traffic-measured, traffic)
	}
}

func (s *Store) EventTraffic(ctx context.Context, event, session string) (EventTrafficResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventTrafficResponse{}, err
	}
	out := EventTrafficResponse{Event: ev, Session: session, Drivers: []TrafficDriver{}}
	rows, err := s.pool.Query(ctx, `
		select coalesce(driver_id, driver_code), driver_code, driver_number, coalesce(team_id, ''), team_name,
		       racing_laps, clear_laps, traffic_laps, close_laps, measured_laps, lost_s, measured_close_laps, lost_close_s,
		       consistency_laps, consistency_sd_s, consistency_sd_s / c.factor, l.laps, l.off_s
		from analysis.traffic_drivers_current t
		left join (select event_key, driver_id, factor from analysis.car_scatter_current) c using (event_key, driver_id)
		left join (select session_id, driver_number, laps, off_s from analysis.steady_laps_current) l using (session_id, driver_number)
		where event_key = $1 and session = $2
		order by case when measured_laps > 0 then lost_s end desc nulls last, traffic_laps desc`, event, session)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var d TrafficDriver
		var lost, lostClose float64
		var measuredClose int
		var laps []int
		var off []float64
		if err := rows.Scan(&d.Driver.ID, &d.Driver.Code, &d.Driver.Number, &d.Driver.Team.ID, &d.Driver.Team.Name,
			&d.RacingLaps, &d.ClearLaps, &d.TrafficLaps, &d.CloseLaps, &d.MeasuredLaps, &lost, &measuredClose, &lostClose,
			&d.ConsistencyLaps, &d.ConsistencySdS, &d.ConsistencyAllowedS, &laps, &off); err != nil {
			return out, err
		}
		d.SteadyLaps = make([]SteadyLap, len(laps))
		for i := range laps {
			d.SteadyLaps[i] = SteadyLap{Lap: laps[i], OffS: math.Round(off[i]*1000) / 1000}
		}
		if d.MeasuredLaps > 0 {
			far := lost - lostClose
			d.LostS, d.LostCloseS, d.LostFarS = &lost, &lostClose, &far
		}
		d.Note = trafficNote(d.Driver.Code, d.TrafficLaps, d.MeasuredLaps)
		switch {
		case d.ConsistencySdS != nil:
		default:
			d.ConsistencyNote = "Not measured: fewer than 10 laps at racing speed (no yellow flags, safety cars or restarts) in runs of 3 or more."
		}
		out.Drivers = append(out.Drivers, d)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Drivers) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s traffic for %s", session, event)
	}
	return out, nil
}

// familyNames: the season's race drivers' family names by their id.
func (s *Store) familyNames(ctx context.Context, season int) (map[string]string, error) {
	rows, err := s.pool.Query(ctx, `select driver_id, max(driver_family_name) from analysis.event_results_current
		where season = $1 and driver_family_name is not null group by 1`, season)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		out[id] = name
	}
	return out, rows.Err()
}

func (s *Store) SeasonTraffic(ctx context.Context, season int) (SeasonTrafficResponse, error) {
	out := SeasonTrafficResponse{Season: season, Drivers: []SeasonTraffic{}, Teams: []SeasonTraffic{}}
	agg := `count(distinct event_key)::int, sum(racing_laps)::int, sum(clear_laps)::float8 / sum(racing_laps),
		sum(close_laps)::float8 / sum(racing_laps), sum(lost_s), percentile_cont(0.5) within group (order by race_lost) filter (where race_measured > 0),
		sum(lost_s) / nullif(sum(measured_laps), 0)`
	from := `from (select t.*, consistency_sd_s / c.factor allowed_s, sum(lost_s) over w race_lost, sum(measured_laps) over w race_measured
		from analysis.traffic_drivers_current t left join (select event_key, driver_id, factor from analysis.car_scatter_current) c using (event_key, driver_id)
		where season = $1 and session = 'race' and not (event_key = any($2)) window w as (partition by event_key, %s)) t`
	rows, err := s.pool.Query(ctx, `select coalesce(driver_id, driver_code), (array_agg(driver_code order by event_key desc))[1],
		(array_agg(driver_number order by event_key desc))[1], (array_agg(coalesce(team_id, '') order by event_key desc))[1],
		(array_agg(team_name order by event_key desc))[1], `+agg+`,
		percentile_cont(0.5) within group (order by consistency_sd_s), percentile_cont(0.5) within group (order by allowed_s), count(allowed_s)::int
		`+fmt.Sprintf(from, "driver_number, driver_code")+` group by 1 order by 11 desc nulls last`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var t SeasonTraffic
		var perRace *float64
		d := LapDriver{}
		if err := rows.Scan(&d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &t.Races, &t.RacingLaps, &t.ClearShare, &t.CloseShare,
			&t.LostS, &perRace, &t.LostPerLap, &t.ConsistencySdS, &t.ConsistencyAllowedS, &t.ConsistencyRaces); err != nil {
			rows.Close()
			return out, err
		}
		if perRace != nil {
			t.LostMedianRace = *perRace
		}
		t.Driver, t.Team = &d, d.Team
		out.Drivers = append(out.Drivers, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	names, err := s.familyNames(ctx, season)
	if err != nil {
		return out, err
	}
	for i := range out.Drivers {
		out.Drivers[i].FamilyName = names[out.Drivers[i].Driver.ID]
	}
	if err := s.pool.QueryRow(ctx, `select count(distinct event_key)::int from analysis.traffic_drivers_current
		where season = $1 and session = 'race' and not (event_key = any($2))`, season, sealed.Events()).Scan(&out.SeasonRaces); err != nil {
		return out, err
	}
	out.ConsistencyMinRaces = (out.SeasonRaces + 1) / 2
	placeConsistency(out.Drivers, out.ConsistencyMinRaces)
	for i := range out.Drivers {
		out.Drivers[i].Regular = out.Drivers[i].Races >= out.ConsistencyMinRaces
	}
	teams, err := s.pool.Query(ctx, `select coalesce(team_id, ''), (array_agg(team_name order by event_key desc))[1], `+agg+` `+fmt.Sprintf(from, "coalesce(team_id, '')")+`
		group by 1 order by 8 desc nulls last`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	defer teams.Close()
	for teams.Next() {
		var t SeasonTraffic
		var perRace *float64
		if err := teams.Scan(&t.Team.ID, &t.Team.Name, &t.Races, &t.RacingLaps, &t.ClearShare, &t.CloseShare, &t.LostS, &perRace, &t.LostPerLap); err != nil {
			return out, err
		}
		if perRace != nil {
			t.LostMedianRace = *perRace
		}
		t.Regular = t.Races >= out.ConsistencyMinRaces
		out.Teams = append(out.Teams, t)
	}
	if err := teams.Err(); err != nil {
		return out, err
	}
	if len(out.Drivers) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no traffic for %d", season)
	}
	return out, nil
}
