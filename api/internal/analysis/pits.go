package analysis

import (
	"context"
	"net/http"
	"sort"
	"strconv"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// PitStop is one stop: time in the pit lane (exit minus entry) and time lost (from the timing line before
// the pit lane to the one after it, against the cars that stayed out and passed at the same moment). Condition: green, sc, vsc or red. Note: why there is no time lost.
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
	// more than 10 s over the race's median pit lane time, or stood in the garage: a repair, a penalty or a problem
	Long bool `json:"long"`
	// a time penalty was served at it: part of its time is the penalty
	Penalty bool `json:"penalty"`
}

// penaltyStops lists the stops at which a penalty was served: the driver's first stop from the lap the penalty was given.
const penaltyStops = `(select distinct session_id, driver_number, lap from (
	select pe.session_id, pe.driver_number, min(q.lap) lap from analysis.race_penalties_current pe
	join analysis.pit_stops_current q on q.session_id = pe.session_id and q.driver_number = pe.driver_number and q.lap >= pe.lap
	where pe.kind in ('time', 'drive_through', 'stop_go') group by pe.session_id, pe.driver_number, pe.lap) x)`

// stopsWithLong is pit_stops_current with each stop's race median pit lane time, its long flag and its penalty flag. Unpriced: why its
// time lost, under a safety car or a virtual safety car, is not what the stop cost; priced_s: the time lost of the others.
const stopsWithLong = `(select p.*, m.lane_median, coalesce(p.pit_lane_s > m.lane_median + 10, p.note like 'the car stood in its garage%', false) long, sv.lap is not null penalty,
		up.reason unpriced, case when up.reason is null then p.loss_s end priced_s
	from analysis.pit_stops_current p
	left join ` + penaltyStops + ` sv using (session_id, driver_number, lap)
	left join (select session_id, driver_number, lap, reason from analysis.unpriced_stops_current) up using (session_id, driver_number, lap)
	left join (select session_id, percentile_cont(0.5) within group (order by pit_lane_s) lane_median
	           from analysis.pit_stops_current where condition <> 'red' group by session_id) m using (session_id)) p`

// neutralNeeded: the priced stops a median time lost under a safety car or a virtual safety car rests on at least; one or two are
// those cars' own story (damage, a car held).
const neutralNeeded = 3

// PitMedian is the median time lost and pit lane time of the stops made under one condition, long stops and stops with a
// penalty left out. Priced: the stops the time lost rests on; LossS is null when too few of them could be priced.
type PitMedian struct {
	Condition string   `json:"condition"`
	Stops     int      `json:"stops"`
	Priced    int      `json:"priced"`
	LossS     *float64 `json:"loss_s"`
	PitLaneS  *float64 `json:"pit_lane_s"`
}

type EventPitStopsResponse struct {
	Event   history.Event `json:"event"`
	Session string        `json:"session"`
	Stops   []PitStop     `json:"stops"`
	Medians []PitMedian   `json:"medians"`
	Crews   CrewLosses    `json:"crews"`
	Timing  StopTiming    `json:"timing"`
	// the middle time in the pit lane, long stops and stops with a penalty left out; null when there is no other
	MiddleS *float64 `json:"middle_s"`
	// every car of the session in the order of the result
	Cars []CarStops `json:"cars"`
}

// CarStops: a car's finishing place (null when it was not classified), how many stops it made, and what they lost together: the
// sum over the measured ones, null when none is.
type CarStops struct {
	Driver   LapDriver `json:"driver"`
	Finish   *int      `json:"finish"`
	Stops    int       `json:"stops"`
	Measured int       `json:"measured"`
	LossS    *float64  `json:"loss_s"`
}

// carStops adds up each car's stops; a car that stopped but is not in the result comes after the others.
func carStops(result []CarStops, stops []PitStop) []CarStops {
	out, at := append([]CarStops{}, result...), map[string]int{}
	for i, c := range out {
		at[c.Driver.ID] = i
	}
	for _, p := range stops {
		i, ok := at[p.Driver.ID]
		if !ok {
			i = len(out)
			at[p.Driver.ID], out = i, append(out, CarStops{})
		}
		c := &out[i]
		c.Driver = p.Driver
		c.Stops++
		if p.LossS != nil {
			sum := *p.LossS
			if c.LossS != nil {
				sum += *c.LossS
			}
			c.Measured, c.LossS = c.Measured+1, &sum
		}
	}
	return out
}

// middleStop is the median time in the pit lane of the stops without a repair or a penalty.
func middleStop(stops []PitStop) *float64 {
	v := []float64{}
	for _, p := range stops {
		if p.PitLaneS != nil && !p.Long && !p.Penalty {
			v = append(v, *p.PitLaneS)
		}
	}
	if len(v) == 0 {
		return nil
	}
	m := middle(v)
	return &m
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

// SeasonPitRace is one race's median time lost per condition: the cost of a stop at that track. Drawing: its layout.
type SeasonPitRace struct {
	EventKey string      `json:"event_key"`
	Round    int         `json:"round"`
	Drawing  string      `json:"drawing"`
	Medians  []PitMedian `json:"medians"`
}

// loss: what a stop cost here under one condition; nil when it was not measured.
func (r SeasonPitRace) loss(condition string) *float64 {
	for _, m := range r.Medians {
		if m.Condition == condition && (condition != "green" || m.Priced >= neutralNeeded) {
			return m.LossS
		}
	}
	return nil
}

// StopCostAt is a race and the time a stop under green lost there.
type StopCostAt struct {
	EventKey string  `json:"event_key"`
	LossS    float64 `json:"loss_s"`
}

// StopSaving: how much less than under green a stop usually cost under a safety car or a virtual safety car: the median over the
// Races where both were measured. Null SavedS: none.
type StopSaving struct {
	SavedS *float64 `json:"saved_s"`
	Races  int      `json:"races"`
}

// StopCosts sets a season's races side by side. Needed: the stops a race's figure takes to count here, and to exist at all under a
// safety car or a virtual safety car.
type StopCosts struct {
	Cheapest *StopCostAt `json:"cheapest"`
	Dearest  *StopCostAt `json:"dearest"`
	SC       StopSaving  `json:"sc"`
	VSC      StopSaving  `json:"vsc"`
	Needed   int         `json:"needed"`
}

func stopCosts(races []SeasonPitRace) StopCosts {
	out := StopCosts{Needed: neutralNeeded}
	saved := map[string][]float64{}
	for _, r := range races {
		green := r.loss("green")
		if green == nil {
			continue
		}
		if out.Cheapest == nil || *green < out.Cheapest.LossS {
			out.Cheapest = &StopCostAt{r.EventKey, *green}
		}
		if out.Dearest == nil || *green > out.Dearest.LossS {
			out.Dearest = &StopCostAt{r.EventKey, *green}
		}
		for _, c := range []string{"sc", "vsc"} {
			if l := r.loss(c); l != nil {
				saved[c] = append(saved[c], *green-*l)
			}
		}
	}
	for c, to := range map[string]*StopSaving{"sc": &out.SC, "vsc": &out.VSC} {
		if v := saved[c]; len(v) > 0 {
			m := median(v)
			to.SavedS, to.Races = &m, len(v)
		}
	}
	return out
}

type SeasonPitStopsResponse struct {
	Season int             `json:"season"`
	Crews  PitCrews        `json:"crews"`
	Races  []SeasonPitRace `json:"races"`
	Costs  StopCosts       `json:"costs"`
}

func (s *Store) EventPitStops(ctx context.Context, event, session string) (EventPitStopsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventPitStopsResponse{}, err
	}
	out := EventPitStopsResponse{Event: ev, Session: session, Stops: []PitStop{}, Medians: []PitMedian{}, Crews: CrewLosses{Teams: []CrewLoss{}}, Cars: []CarStops{}}
	rows, err := s.pool.Query(ctx, `
		select coalesce(driver_id, driver_code), driver_code, driver_number, coalesce(team_id, ''), team_name, stop, lap,
		       compound_from, compound_to, fresh_tyre, pit_lane_s, priced_s, condition, coalesce(unpriced, note), long, penalty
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
	out.Crews, out.Timing = crewLosses(out.Stops), stopTiming(out.Stops)
	out.MiddleS = middleStop(out.Stops)
	if out.Medians, err = s.pitMedians(ctx, `event_key = $1 and session = $2`, event, session); err != nil {
		return out, err
	}
	result, err := s.pool.Query(ctx, `select driver_id, coalesce(driver_code, ''), coalesce(car_number, ''), coalesce(constructor_id, ''), coalesce(constructor_name, ''),
		case when position_text ~ '^[0-9]+$' then position end
		from analysis.event_results_current where event_key = $1 and session = $2 and coalesce(laps, 0) > 0 order by position nulls last`, event, session)
	if err != nil {
		return out, err
	}
	cars, err := pgx.CollectRows(result, func(row pgx.CollectableRow) (c CarStops, err error) {
		err = row.Scan(&c.Driver.ID, &c.Driver.Code, &c.Driver.Number, &c.Driver.Team.ID, &c.Driver.Team.Name, &c.Finish)
		return c, err
	})
	out.Cars = carStops(cars, out.Stops)
	return out, err
}

func (s *Store) pitMedians(ctx context.Context, where string, args ...any) ([]PitMedian, error) {
	rows, err := s.pool.Query(ctx, `
		select condition, count(*)::int, count(priced_s)::int,
		       case when condition = 'green' or count(priced_s) >= `+strconv.Itoa(neutralNeeded)+` then percentile_cont(0.5) within group (order by priced_s) end,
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
		if err := rows.Scan(&m.Condition, &m.Stops, &m.Priced, &m.LossS, &m.PitLaneS); err != nil {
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
	ev, err := s.pool.Query(ctx, `select distinct p.event_key, p.round, coalesce(e.f1db_layout, '') from analysis.pit_stops_current p
		left join analysis.event_circuits_current e using (event_key)
		where p.season = $1 and p.session = 'race' and not (p.event_key = any($2)) order by 1`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	for ev.Next() {
		var r SeasonPitRace
		if err := ev.Scan(&r.EventKey, &r.Round, &r.Drawing); err != nil {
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
	out.Costs = stopCosts(out.Races)
	return out, nil
}
