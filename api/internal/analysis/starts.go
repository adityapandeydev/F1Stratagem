package analysis

import (
	"context"
	"errors"
	"net/http"
	"sort"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// Starts: how quickly each car got away, as its time over the first 50 m against the middle car of the same start, in
// seconds; minus is quicker. Measured from 2020.

const (
	startsFrom = 2020
	// startsNeeded: the starts a season figure needs; early in a season, half of those measured so far.
	startsNeeded = 5
	pitLaneStart = "started from the pit lane"
)

// StartCar is one car at one start. LaunchS is null with the Reason when it could not be read. Lap1: its place at the end
// of the first racing lap.
type StartCar struct {
	Driver  LapDriver `json:"driver"`
	LaunchS *float64  `json:"launch_s"`
	Reason  string    `json:"reason"`
	Grid    *int      `json:"grid"`
	PitLane bool      `json:"pit_lane"`
	Lap1    *int      `json:"lap1"`
}

// EventStartsResponse is one start, the quickest away first, the cars that could not be read last. Not measured: no cars,
// and the Reason.
type EventStartsResponse struct {
	Event    history.Event `json:"event"`
	Session  string        `json:"session"`
	Measured bool          `json:"measured"`
	Reason   string        `json:"reason"`
	Cars     []StartCar    `json:"cars"`
}

// StartEntry is a driver's or a team's (Driver null) usual launch over a season's Grand Prix: the median, with the 80 %
// range of it (null under 4 starts). Gained: places gained by the end of lap 1, the average of the same starts.
type StartEntry struct {
	Team    TeamRef    `json:"team"`
	Driver  *LapDriver `json:"driver"`
	LaunchS float64    `json:"launch_s"`
	Lo80S   *float64   `json:"lo80_s"`
	Hi80S   *float64   `json:"hi80_s"`
	Starts  int        `json:"starts"`
	Gained  *float64   `json:"gained"`
}

// UnmeasuredStart is a Grand Prix of the season whose start could not be measured.
type UnmeasuredStart struct {
	EventKey string `json:"event_key"`
	Round    int    `json:"round"`
	Reason   string `json:"reason"`
}

// StartsLeftOut is a driver with too few starts for a season figure.
type StartsLeftOut struct {
	Driver LapDriver `json:"driver"`
	Starts int       `json:"starts"`
}

// SeasonStartsResponse is a season's Grand Prix starts, quickest away first. Races: the starts measured; Needed: the
// starts a figure needs at this point of the season.
type SeasonStartsResponse struct {
	Season     int               `json:"season"`
	Races      int               `json:"races"`
	Needed     int               `json:"needed"`
	Drivers    []StartEntry      `json:"drivers"`
	Teams      []StartEntry      `json:"teams"`
	LeftOut    []StartsLeftOut   `json:"left_out"`
	Unmeasured []UnmeasuredStart `json:"unmeasured"`
}

func errStartsFrom() error {
	return web.Errorf(http.StatusNotFound, "not_found", "starts are measured from %d", startsFrom)
}

// EventStarts: every car's launch at one Grand Prix or sprint start.
func (s *Store) EventStarts(ctx context.Context, event, session string) (EventStartsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventStartsResponse{}, err
	}
	out := EventStartsResponse{Event: ev, Session: session, Cars: []StartCar{}}
	if ev.Season < startsFrom {
		return out, errStartsFrom()
	}
	var id string
	err = s.pool.QueryRow(ctx, `select session_id, measured, reason from analysis.race_starts_current where event_key = $1 and session = $2`,
		event, session).Scan(&id, &out.Measured, &out.Reason)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s start for %s", session, event)
	}
	if err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `
		select coalesce(d.driver_id, d.driver_code), d.driver_code, d.driver_number, coalesce(d.team_id, ''), d.team_name,
		       case when e.pit_lane_start then null else d.launch_s end, case when e.pit_lane_start then $2 else d.reason end, e.grid, coalesce(e.pit_lane_start, false), e.lap1
		from analysis.race_start_drivers_current d
		left join analysis.race_event_drivers_current e on e.session_id = d.session_id and e.driver_number = d.driver_number
		where d.session_id = $1 order by 6 nulls last, e.grid nulls last, d.driver_code`, id, pitLaneStart)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var c StartCar
		if err := rows.Scan(&c.Driver.ID, &c.Driver.Code, &c.Driver.Number, &c.Driver.Team.ID, &c.Driver.Team.Name, &c.LaunchS, &c.Reason, &c.Grid, &c.PitLane, &c.Lap1); err != nil {
			return out, err
		}
		out.Cars = append(out.Cars, c)
	}
	return out, rows.Err()
}

// medianRange80: the 80 % range of a median from the sorted values themselves (no shape assumed): the closest pair of
// places that holds the true median at least 80 times in 100. Nil when there are too few values for any pair.
func medianRange80(sorted []float64) (lo, hi *float64) {
	n := len(sorted)
	// below: the chance that fewer than k+1 of n values fall under the median
	below, term := 0.0, 1.0
	for range n {
		term /= 2
	}
	k := -1
	for i := 0; i < n/2; i++ {
		below += term
		if below > 0.1 {
			break
		}
		k = i
		term = term * float64(n-i) / float64(i+1)
	}
	if k < 0 {
		return nil, nil
	}
	a, b := sorted[k], sorted[n-1-k]
	return &a, &b
}

type startsOf struct {
	team     TeamRef
	driver   *LapDriver
	launches []float64
	gained   []float64
}

func (u *startsOf) entry() StartEntry {
	v := append([]float64(nil), u.launches...)
	sort.Float64s(v)
	e := StartEntry{Team: u.team, Driver: u.driver, LaunchS: medianOf(v), Starts: len(v)}
	e.Lo80S, e.Hi80S = medianRange80(v)
	if len(u.gained) > 0 {
		g := meanOf(u.gained)
		e.Gained = &g
	}
	return e
}

// SeasonStarts: every driver's and team's usual launch over a season's Grand Prix.
func (s *Store) SeasonStarts(ctx context.Context, season int) (SeasonStartsResponse, error) {
	out := SeasonStartsResponse{Season: season, Drivers: []StartEntry{}, Teams: []StartEntry{}, LeftOut: []StartsLeftOut{}, Unmeasured: []UnmeasuredStart{}}
	if season < startsFrom {
		return out, errStartsFrom()
	}
	rows, err := s.pool.Query(ctx, `select event_key, round, measured, reason from analysis.race_starts_current
		where season = $1 and session = 'race' and not (event_key = any($2)) order by round`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	held := 0
	for rows.Next() {
		var u UnmeasuredStart
		var measured bool
		if err := rows.Scan(&u.EventKey, &u.Round, &measured, &u.Reason); err != nil {
			rows.Close()
			return out, err
		}
		held++
		if measured {
			out.Races++
		} else {
			out.Unmeasured = append(out.Unmeasured, u)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if held == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no starts for %d yet", season)
	}
	out.Needed = min(startsNeeded, (out.Races+1)/2)
	rows, err = s.pool.Query(ctx, `
		select coalesce(d.driver_id, d.driver_code), d.driver_code, d.driver_number, coalesce(d.team_id, ''), d.team_name, d.launch_s, e.grid, e.lap1
		from analysis.race_start_drivers_current d join analysis.race_starts_current s using (session_id)
		join analysis.race_event_drivers_current e on e.session_id = d.session_id and e.driver_number = d.driver_number
		where s.season = $1 and s.session = 'race' and not (s.event_key = any($2)) and d.launch_s is not null and not e.pit_lane_start
		order by s.round, d.driver_number`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	defer rows.Close()
	drivers, teams := map[string]*startsOf{}, map[string]*startsOf{}
	var driverOrder, teamOrder []string
	for rows.Next() {
		var d LapDriver
		var launch float64
		var grid, lap1 *int
		if err := rows.Scan(&d.ID, &d.Code, &d.Number, &d.Team.ID, &d.Team.Name, &launch, &grid, &lap1); err != nil {
			return out, err
		}
		add := func(m map[string]*startsOf, order *[]string, key string, driver *LapDriver) {
			u, ok := m[key]
			if !ok {
				u = &startsOf{}
				m[key] = u
				*order = append(*order, key)
			}
			u.team, u.driver = d.Team, driver // the latest race's name and team
			u.launches = append(u.launches, launch)
			if grid != nil && lap1 != nil {
				u.gained = append(u.gained, float64(*grid-*lap1))
			}
		}
		add(drivers, &driverOrder, d.ID, &d)
		add(teams, &teamOrder, cornerTeamKey(d.Team), nil)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	for _, k := range driverOrder {
		if u := drivers[k]; len(u.launches) >= out.Needed {
			out.Drivers = append(out.Drivers, u.entry())
		} else {
			out.LeftOut = append(out.LeftOut, StartsLeftOut{Driver: *u.driver, Starts: len(u.launches)})
		}
	}
	for _, k := range teamOrder {
		out.Teams = append(out.Teams, teams[k].entry())
	}
	for _, l := range [][]StartEntry{out.Drivers, out.Teams} {
		sort.SliceStable(l, func(i, j int) bool { return l[i].LaunchS < l[j].LaunchS })
	}
	return out, nil
}
