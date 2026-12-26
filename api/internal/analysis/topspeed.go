package analysis

import (
	"context"
	"fmt"
	"net/http"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// A lap's top speed: the highest of its four speed traps (first and second intermediate, finish line, speed trap).
// Followed: within 1 s of the car ahead at a timing line on that lap (a tow, and DRS in races up to 2025, can add speed).
// Counted laps: in races, green laps after lap 1 with no pit stop; in qualifying, laps within 107 % of the session's
// fastest (so out-laps and cool-down laps are left out).
const topSpeedLaps = `
	with l as (
		select event_key, session, season, round, lap_number, coalesce(driver_id, driver_code) did, driver_code, driver_number,
		       coalesce(team_id, '') tid, team_name, greatest(speed_i1, speed_i2, speed_fl, speed_st) v,
		       coalesce(least(gap_s1, gap_s2, gap_finish) < 1.0, false) followed, lap_time_s,
		       min(lap_time_s) over (partition by event_key, session) fastest, track_status, pit_in, pit_out
		from analysis.laps_current where %s)
	select * from l where v is not null and case when session in ('race', 'sprint')
		then lap_number > 1 and track_status = '1' and not coalesce(pit_in, false) and not coalesce(pit_out, false)
		else lap_time_s <= 1.07 * fastest end`

// TopSpeedLap is one counted lap's top speed.
type TopSpeedLap struct {
	Lap      int     `json:"lap"`
	Speed    float64 `json:"speed"`
	Followed bool    `json:"followed"`
}

// TopSpeedDriver is a driver's session: the highest top speed, the highest on a lap not followed (null when every
// counted lap was followed), the median over the counted laps; and, in qualifying, the gear and engine speed at the
// top of the measured lap (from car telemetry; wet sessions too, where only the corner speeds are not compared).
type TopSpeedDriver struct {
	Driver   LapDriver     `json:"driver"`
	Laps     int           `json:"laps"`
	Followed int           `json:"followed"`
	Best     float64       `json:"best"`
	BestFree *float64      `json:"best_free"`
	Median   float64       `json:"median"`
	TopGear  *int          `json:"top_gear"`
	TopRPM   *float64      `json:"top_rpm"`
	Speeds   []TopSpeedLap `json:"speeds"`
}

type EventTopSpeedsResponse struct {
	Event   history.Event    `json:"event"`
	Session string           `json:"session"`
	Drivers []TopSpeedDriver `json:"drivers"`
}

func (s *Store) EventTopSpeeds(ctx context.Context, event, session string) (EventTopSpeedsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventTopSpeedsResponse{}, err
	}
	out := EventTopSpeedsResponse{Event: ev, Session: session, Drivers: []TopSpeedDriver{}}
	q := `select did, (array_agg(driver_code))[1], (array_agg(driver_number))[1], (array_agg(tid))[1], (array_agg(team_name))[1],
		count(*)::int, count(*) filter (where followed)::int, max(v), max(v) filter (where not followed),
		percentile_cont(0.5) within group (order by v), array_agg(lap_number order by lap_number), array_agg(v order by lap_number),
		array_agg(followed order by lap_number)
		from (` + fmt.Sprintf(topSpeedLaps, "event_key = $1 and session = $2") + `) t group by did order by 9 desc nulls last, 8 desc`
	rows, err := s.pool.Query(ctx, q, event, session)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	index := map[string]int{}
	for rows.Next() {
		var d TopSpeedDriver
		var laps []int
		var speeds []float64
		var followed []bool
		if err := rows.Scan(&d.Driver.ID, &d.Driver.Code, &d.Driver.Number, &d.Driver.Team.ID, &d.Driver.Team.Name, &d.Laps, &d.Followed,
			&d.Best, &d.BestFree, &d.Median, &laps, &speeds, &followed); err != nil {
			return out, err
		}
		for i := range laps {
			d.Speeds = append(d.Speeds, TopSpeedLap{Lap: laps[i], Speed: speeds[i], Followed: followed[i]})
		}
		index[d.Driver.Number] = len(out.Drivers)
		out.Drivers = append(out.Drivers, d)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	rows.Close()
	if len(out.Drivers) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s top speeds for %s", session, event)
	}
	if session == "qualifying" || session == "sprint_qualifying" {
		gears, err := s.pool.Query(ctx, `select t.driver_number, t.top_gear, t.top_rpm from analysis.corner_driver_traces_current t
			join analysis.corner_sessions_current c on c.session_id = t.session_id where c.event_key = $1 and c.session = $2`, event, session)
		if err != nil {
			return out, err
		}
		defer gears.Close()
		for gears.Next() {
			var number string
			var gear *int
			var rpm *float64
			if err := gears.Scan(&number, &gear, &rpm); err != nil {
				return out, err
			}
			if i, ok := index[number]; ok {
				out.Drivers[i].TopGear, out.Drivers[i].TopRPM = gear, rpm
			}
		}
		return out, gears.Err()
	}
	return out, nil
}

// SeasonTopSpeed is a team's (or driver's) qualifying top speed over the season: in each qualifying session its highest
// top speed on a lap not followed, against the median team's (or driver's); the average of those over the season,
// leaving out its best and worst session when it has 6 or more (speed traps read whole km/h, so a median sits on 0).
type SeasonTopSpeed struct {
	Team     TeamRef    `json:"team"`
	Driver   *LapDriver `json:"driver,omitempty"`
	Sessions int        `json:"sessions"`
	DeltaKmh float64    `json:"delta_kmh"`
	Best     float64    `json:"best"`
}

type SeasonTopSpeedsResponse struct {
	Season  int              `json:"season"`
	Teams   []SeasonTopSpeed `json:"teams"`
	Drivers []SeasonTopSpeed `json:"drivers"`
}

func (s *Store) SeasonTopSpeeds(ctx context.Context, season int) (SeasonTopSpeedsResponse, error) {
	out := SeasonTopSpeedsResponse{Season: season, Teams: []SeasonTopSpeed{}, Drivers: []SeasonTopSpeed{}}
	base := fmt.Sprintf(topSpeedLaps, "season = $1 and session = 'qualifying' and not (event_key = any($2))")
	for _, who := range []string{"tid", "did"} {
		// the session median from a join (a window cannot take an ordered-set aggregate)
		q := `with best as (select event_key, ` + who + ` k, (array_agg(tid order by v desc))[1] tid, (array_agg(team_name order by v desc))[1] team_name,
				(array_agg(driver_code order by v desc))[1] code, (array_agg(driver_number order by v desc))[1] num, max(v) v
				from (` + base + `) l where not followed group by 1, 2),
			m as (select event_key, percentile_cont(0.5) within group (order by v) mv from best group by 1),
			d as (select best.*, v - mv dv, row_number() over (partition by k order by v - mv) rn, count(*) over (partition by k) cnt
				from best join m using (event_key))
			select k, (array_agg(tid order by event_key desc))[1], (array_agg(team_name order by event_key desc))[1],
				(array_agg(code order by event_key desc))[1], (array_agg(num order by event_key desc))[1],
				count(*)::int, avg(dv) filter (where cnt < 6 or (rn > 1 and rn < cnt)), max(v) from d group by k order by 7 desc`
		rows, err := s.pool.Query(ctx, q, season, sealed.Events())
		if err != nil {
			return out, err
		}
		for rows.Next() {
			var e SeasonTopSpeed
			var k, code, num string
			if err := rows.Scan(&k, &e.Team.ID, &e.Team.Name, &code, &num, &e.Sessions, &e.DeltaKmh, &e.Best); err != nil {
				rows.Close()
				return out, err
			}
			if who == "did" {
				e.Driver = &LapDriver{ID: k, Code: code, Number: num, Team: e.Team}
				out.Drivers = append(out.Drivers, e)
			} else {
				out.Teams = append(out.Teams, e)
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return out, err
		}
	}
	if len(out.Teams) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no qualifying top speeds for %d", season)
	}
	return out, nil
}
