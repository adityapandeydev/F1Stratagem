package analysis

import (
	"cmp"
	"context"
	"math"
	"slices"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/history"
)

// Who held others off on track, in every Grand Prix from 2018: one race lap by lap, and a season. The fights and the chance that each
// ends with a pass come from the analysis job races.held_off; the API adds them up. Held off: the passes that were likely less those that
// happened.

const (
	// heldOffClose: this close behind (s) at the line a car is drawn as pressing, as in the analysis.
	heldOffClose = 1.0
	// heldOffBest: a driver's best races that are listed.
	heldOffBest = 8
	// heldOffLeast: less than this shows as 0.0 and is no defence to list.
	heldOffLeast = 0.05
)

// HeldOffCount: the passes that were likely on a driver, those that happened, the difference, and the laps with a car close behind.
type HeldOffCount struct {
	Likely float64 `json:"likely"`
	Lost   int     `json:"lost"`
	Held   float64 `json:"held"`
	Laps   int     `json:"laps"`
}

// HeldOffBy: the laps a car was the next one close behind. Teammate: of the same team.
type HeldOffBy struct {
	Driver   string `json:"driver"`
	Laps     int    `json:"laps"`
	Teammate bool   `json:"teammate"`
}

// HeldOffRaceResponse: one race, in the order of passes held off. Laps: of the race.
type HeldOffRaceResponse struct {
	Event   history.Event    `json:"event"`
	Laps    int              `json:"laps"`
	Neutral []Neutralisation `json:"neutral"`
	Drivers []HeldOffDriver  `json:"drivers"`
}

// HeldOffDriver: a starter. Last: the last lap in the data; Out: the car stopped there. Slowed: the lap from which a car that broke down
// was too slow to defend, and nothing counts. Runs: who was the next car close behind, lap after lap. By: the same, the most laps first.
type HeldOffDriver struct {
	ChanceDriver
	HeldOffCount
	Finish   *int          `json:"finish"`
	Excluded bool          `json:"excluded"`
	Last     int           `json:"last"`
	Out      bool          `json:"out"`
	Slowed   *int          `json:"slowed"`
	Runs     []HeldOffRun  `json:"runs"`
	LostTo   []HeldOffPass `json:"lost_to"`
	By       []HeldOffBy   `json:"by"`
}

type HeldOffRun struct {
	Driver   string `json:"driver"`
	From     int    `json:"from"`
	To       int    `json:"to"`
	Teammate bool   `json:"teammate"`
}

// HeldOffPass: a place lost on a lap, to whom, and the place the driver had then.
type HeldOffPass struct {
	Lap    int    `json:"lap"`
	Driver string `json:"driver"`
	Place  int    `json:"place"`
}

// HeldOffSeasonResponse: a season, in the order of passes held off. Races: those counted.
type HeldOffSeasonResponse struct {
	Season  int             `json:"season"`
	AsOf    string          `json:"as_of_event"`
	Races   []string        `json:"races"`
	Drivers []HeldOffSeason `json:"drivers"`
}

// HeldOffSeason: a driver's races together. Team: of the last of them. Best: the races with the most held off.
type HeldOffSeason struct {
	ChanceDriver
	HeldOffCount
	Races int           `json:"races"`
	Best  []HeldOffRace `json:"best"`
}

type HeldOffRace struct {
	Event    string `json:"event_key"`
	Name     string `json:"name"`
	Finish   *int   `json:"finish"`
	Excluded bool   `json:"excluded"`
	Out      bool   `json:"out"`
	HeldOffCount
	By []HeldOffBy `json:"by"`
}

// heldOffRow is a starter of one race with the fights from the front.
type heldOffRow struct {
	event, name string
	season      int
	laps        int
	d           HeldOffDriver
}

// fight is one car behind another, lap after lap; place: what the defender had after losing it on the last lap.
type fight struct {
	attacker string
	laps     []int
	gaps     []float64
	likely   float64
	place    *int
}

// count adds the fights of one driver up. team: everybody's team in that race.
func (d *HeldOffDriver) count(fights []fight, team map[string]string) {
	d.Runs, d.LostTo, d.By = []HeldOffRun{}, []HeldOffPass{}, []HeldOffBy{}
	type next struct {
		driver string
		gap    float64
	}
	behind := map[int]next{}
	for _, f := range fights {
		d.Likely += f.likely
		if f.place != nil {
			d.LostTo = append(d.LostTo, HeldOffPass{Lap: f.laps[len(f.laps)-1], Driver: f.attacker, Place: *f.place})
		}
		for i, lap := range f.laps {
			if b, ok := behind[lap]; f.gaps[i] <= heldOffClose && (!ok || f.gaps[i] < b.gap) {
				behind[lap] = next{f.attacker, f.gaps[i]}
			}
		}
	}
	d.Lost, d.Laps = len(d.LostTo), len(behind)
	d.Held = d.Likely - float64(d.Lost)
	slices.SortFunc(d.LostTo, func(a, b HeldOffPass) int { return cmp.Or(cmp.Compare(a.Lap, b.Lap), cmp.Compare(a.Place, b.Place)) })
	laps := make([]int, 0, len(behind))
	for lap := range behind {
		laps = append(laps, lap)
	}
	slices.Sort(laps)
	first := map[string]int{}
	for _, lap := range laps {
		who := behind[lap].driver
		mate := team[who] == d.Team.ID
		if n := len(d.Runs); n > 0 && d.Runs[n-1].Driver == who && d.Runs[n-1].To == lap-1 {
			d.Runs[n-1].To = lap
		} else {
			d.Runs = append(d.Runs, HeldOffRun{Driver: who, From: lap, To: lap, Teammate: mate})
		}
		i, ok := first[who]
		if !ok {
			i = len(d.By)
			first[who] = i
			d.By = append(d.By, HeldOffBy{Driver: who, Teammate: mate})
		}
		d.By[i].Laps++
	}
	// as many laps: who was there first
	slices.SortStableFunc(d.By, func(a, b HeldOffBy) int { return cmp.Compare(b.Laps, a.Laps) })
}

// more orders by passes held off, then by how many were likely, then by the laps under pressure.
func (c HeldOffCount) more(o HeldOffCount) int {
	return cmp.Or(cmp.Compare(o.Held, c.Held), cmp.Compare(o.Likely, c.Likely), cmp.Compare(o.Laps, c.Laps))
}

// sent rounds what is sent, after everything was ordered by the exact figures.
func (c *HeldOffCount) sent() {
	c.Likely, c.Held = math.Round(c.Likely*1000)/1000, math.Round(c.Held*1000)/1000
}

// heldOffRows: every starter of the races of `where` with what the fights came to, race by race in the order of the results.
func (s *Store) heldOffRows(ctx context.Context, where string, arg any) ([]heldOffRow, error) {
	rows, err := s.pool.Query(ctx, `select event_key, defender_id, attacker_id, laps::int[], gaps::float8[], likely, lost_to::int from analysis.race_fights_current
		where `+where+` order by event_key, defender_id, laps[1], attacker_id`, arg)
	if err != nil {
		return nil, err
	}
	type who struct{ event, driver string }
	fights := map[who][]fight{}
	for rows.Next() {
		var w who
		var f fight
		if err := rows.Scan(&w.event, &w.driver, &f.attacker, &f.laps, &f.gaps, &f.likely, &f.place); err != nil {
			rows.Close()
			return nil, err
		}
		if len(f.laps) == 0 || len(f.laps) != len(f.gaps) {
			continue
		}
		fights[w] = append(fights[w], f)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.pool.Query(ctx, `select c.event_key, s.season, coalesce(r.race_name, c.event_key), coalesce(s.laps, 0), c.driver_id,
			coalesce(nullif(concat_ws(' ', r.driver_given_name, r.driver_family_name), ''), d.driver_code), d.driver_code, coalesce(d.team_id, ''), d.team_name,
			d.finish, coalesce(d.cause, ''), d.position_text is not null and d.position_text = 'D', coalesce(c.last_lap, 0), c.slowed_from::int
		from (select * from analysis.race_fight_cars_current where `+where+`) c
			join analysis.race_event_sessions_current s on s.event_key = c.event_key and s.session = 'race'
			join analysis.race_event_drivers_current d on d.session_id = s.session_id and d.driver_id = c.driver_id
			left join analysis.event_results_current r on r.event_key = c.event_key and r.session = 'race' and r.driver_id = c.driver_id
		order by c.event_key, d.finish nulls last, c.last_lap desc nulls last, d.driver_number`, arg)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (heldOffRow, error) {
		var r heldOffRow
		var cause string
		d := &r.d
		err := row.Scan(&r.event, &r.season, &r.name, &r.laps, &d.Driver.ID, &d.Driver.Name, &d.Code, &d.Team.ID, &d.Team.Name, &d.Finish, &cause, &d.Excluded, &d.Last, &d.Slowed)
		// a disqualified car that saw the flag did not stop, even a lap down
		d.Out = cause != "" && d.Last < r.laps && (!d.Excluded || d.Last*10 < r.laps*9)
		return r, err
	})
	if err != nil {
		return nil, err
	}
	for from := 0; from < len(list); {
		to := from
		team := map[string]string{}
		for ; to < len(list) && list[to].event == list[from].event; to++ {
			team[list[to].d.Driver.ID] = list[to].d.Team.ID
		}
		for i := from; i < to; i++ {
			d := &list[i].d
			d.count(fights[who{list[i].event, d.Driver.ID}], team)
		}
		from = to
	}
	return list, nil
}

func (s *Store) HeldOffRace(ctx context.Context, event string) (HeldOffRaceResponse, error) {
	out := HeldOffRaceResponse{Drivers: []HeldOffDriver{}, Neutral: []Neutralisation{}}
	var err error
	if out.Event, err = s.history.EventByKey(ctx, event); err != nil {
		return out, err
	}
	rows, err := s.heldOffRows(ctx, `event_key = $1`, event)
	if err != nil {
		return out, err
	}
	if len(rows) == 0 {
		return out, notFound("the fights of %s are not worked out", event)
	}
	out.Laps = rows[0].laps
	for _, r := range rows {
		out.Drivers = append(out.Drivers, r.d)
	}
	slices.SortStableFunc(out.Drivers, func(a, b HeldOffDriver) int { return a.more(b.HeldOffCount) })
	for i := range out.Drivers {
		out.Drivers[i].sent()
	}
	neutral, err := s.pool.Query(ctx, `select n.kind, n.from_lap, n.to_lap from analysis.race_neutral_current n join analysis.race_event_sessions_current s using (session_id)
		where s.event_key = $1 and s.session = 'race' order by n.start_s`, event)
	if err != nil {
		return out, err
	}
	if list, err := pgx.CollectRows(neutral, pgx.RowToStructByPos[Neutralisation]); err != nil {
		return out, err
	} else if list != nil {
		out.Neutral = list
	}
	return out, nil
}

func (s *Store) HeldOffSeason(ctx context.Context, season int) (HeldOffSeasonResponse, error) {
	out := HeldOffSeasonResponse{Season: season, Races: []string{}, Drivers: []HeldOffSeason{}}
	rows, err := s.heldOffRows(ctx, `left(event_key, 4)::int = $1`, season)
	if err != nil {
		return out, err
	}
	if len(rows) == 0 {
		return out, notFound("the fights of %d are not worked out", season)
	}
	at := map[string]int{}
	for _, r := range rows {
		if r.event != out.AsOf {
			out.AsOf = r.event
			out.Races = append(out.Races, r.event)
		}
		i, ok := at[r.d.Driver.ID]
		if !ok {
			i = len(out.Drivers)
			at[r.d.Driver.ID] = i
			out.Drivers = append(out.Drivers, HeldOffSeason{Best: []HeldOffRace{}})
		}
		d := &out.Drivers[i]
		d.ChanceDriver = r.d.ChanceDriver
		d.Races++
		d.Likely, d.Lost, d.Laps = d.Likely+r.d.Likely, d.Lost+r.d.Lost, d.Laps+r.d.Laps
		if r.d.Held >= heldOffLeast {
			d.Best = append(d.Best, HeldOffRace{Event: r.event, Name: r.name, Finish: r.d.Finish, Excluded: r.d.Excluded, Out: r.d.Out, HeldOffCount: r.d.HeldOffCount, By: r.d.By})
		}
	}
	for i := range out.Drivers {
		d := &out.Drivers[i]
		d.Held = d.Likely - float64(d.Lost)
		slices.SortStableFunc(d.Best, func(a, b HeldOffRace) int { return a.more(b.HeldOffCount) })
		d.Best = d.Best[:min(len(d.Best), heldOffBest)]
		for k := range d.Best {
			d.Best[k].sent()
		}
	}
	slices.SortStableFunc(out.Drivers, func(a, b HeldOffSeason) int { return a.more(b.HeldOffCount) })
	for i := range out.Drivers {
		out.Drivers[i].sent()
	}
	return out, nil
}
