package analysis

import (
	"context"
	"math"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/circuits"
)

// Without luck: the championships since 1996 run again with breakdowns (1), qualifyings the car spoiled (2), slow stops (4) and safety cars (8)
// undone. The figures come from the analysis job season.without_luck, for every set of these kinds (their numbers added up); the API adds the
// real standings, the names and the races.

type WithoutLuckResponse struct {
	Season int `json:"season"`
	// every race of it is over
	Over bool `json:"over"`
	// the kinds known in this season
	Known   int          `json:"known"`
	Rounds  []LuckRound  `json:"rounds"`
	Drivers []LuckDriver `json:"drivers"`
	Teams   []LuckTeam   `json:"teams"`
	Sets    []LuckSet    `json:"sets"`
	Moments []LuckMoment `json:"moments"`
}

type LuckRound struct {
	Event string `json:"event_key"`
	Round int    `json:"round"`
	Name  string `json:"name"`
	Code  string `json:"circuit_code"`
}

// LuckDriver: as the season really ended. Place: nil when put out of the championship.
type LuckDriver struct {
	ChanceDriver
	Points float64 `json:"points"`
	Place  *int    `json:"place"`
}

type LuckTeam struct {
	Team   TeamRef `json:"team"`
	Points float64 `json:"points"`
	Place  *int    `json:"place"`
}

// LuckSet: both championships with these kinds undone, in order.
type LuckSet struct {
	Undone  int           `json:"undone"`
	Drivers []LuckySeason `json:"drivers"`
	Teams   []LuckySeason `json:"teams"`
}

// LuckySeason: the mean of the reruns; 8 in 10 of them end from Low to High. Title: the share in which the title is won. Races: points against
// the real race, in the order of Rounds.
type LuckySeason struct {
	ID     string    `json:"id"`
	Points float64   `json:"points"`
	Low    float64   `json:"low"`
	High   float64   `json:"high"`
	Title  float64   `json:"title"`
	Races  []float64 `json:"races"`
}

// LuckMoment: one piece of luck of a driver. Gain: points when only this is undone. Before: the place before it (of a breakdown: while the car
// was still well); After: the place it led to. Seconds: how much too long a stop took. Grid: the place the race was started from.
type LuckMoment struct {
	Event   string   `json:"event_key"`
	Driver  string   `json:"driver"`
	Team    string   `json:"team"`
	Kind    int      `json:"kind"`
	What    string   `json:"what"`
	Lap     int      `json:"lap"`
	Laps    int      `json:"laps"`
	Grid    *int     `json:"grid"`
	Before  *int     `json:"before"`
	After   *int     `json:"after"`
	Seconds *float64 `json:"seconds"`
	Gain    float64  `json:"gain"`
}

// LuckTitlesResponse: who wins the titles of every season without luck.
type LuckTitlesResponse struct {
	Seasons []LuckTitle `json:"seasons"`
}

type LuckTitle struct {
	Season  int           `json:"season"`
	Over    bool          `json:"over"`
	Known   int           `json:"known"`
	Drivers LuckTitleSide `json:"drivers"`
	Teams   LuckTitleSide `json:"teams"`
}

// LuckTitleSide: the real champion, and for every set of kinds who wins it how often, the most often first.
type LuckTitleSide struct {
	Champion string          `json:"champion"`
	People   []LuckTitleName `json:"people"`
	Sets     []LuckTitleSet  `json:"sets"`
}

type LuckTitleName struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Code string `json:"code"`
	Team string `json:"team"`
}

type LuckTitleSet struct {
	Undone int              `json:"undone"`
	Shares []LuckTitleShare `json:"shares"`
}

type LuckTitleShare struct {
	ID    string  `json:"id"`
	Share float64 `json:"share"`
}

// luckNames: everybody in the results of the seasons asked for, with the team of their last race.
const luckNames = `select distinct on (season, driver_id) season, driver_id, driver_given_name || ' ' || driver_family_name as name,
		coalesce(driver_code, upper(left(driver_family_name, 3))) as code, constructor_id, constructor_name
	from analysis.event_results_current where session = 'race' and season >= 1996 order by season, driver_id, round desc`

// luckReal: the standings after the last race of each season.
const luckReal = `select distinct on (season, championship, entity_id) season, championship, entity_id, entity_name, points, case when position_text = 'EX' then null else position end as place
	from analysis.standings_current where season >= 1996 order by season, championship, entity_id, round desc`

// to: a figure with so many decimals, as sent to the site.
func to(v float64, decimals float64) float64 {
	k := math.Pow(10, decimals)
	return math.Round(v*k) / k
}

func (s *Store) WithoutLuck(ctx context.Context, season int) (WithoutLuckResponse, error) {
	out := WithoutLuckResponse{Season: season, Rounds: []LuckRound{}, Drivers: []LuckDriver{}, Teams: []LuckTeam{}, Sets: []LuckSet{}, Moments: []LuckMoment{}}
	rows, err := s.pool.Query(ctx, `select undone, championship = 'drivers', entity_id, points, low, high, titles, races from analysis.luckless_standings_current
		where season = $1 order by undone, championship, place`, season)
	if err != nil {
		return out, err
	}
	var undone int
	var drivers bool
	var x LuckySeason
	var races []float32
	if _, err = pgx.ForEachRow(rows, []any{&undone, &drivers, &x.ID, &x.Points, &x.Low, &x.High, &x.Title, &races}, func() error {
		if n := len(out.Sets); n == 0 || out.Sets[n-1].Undone != undone {
			out.Sets = append(out.Sets, LuckSet{Undone: undone, Drivers: []LuckySeason{}, Teams: []LuckySeason{}})
			out.Known |= undone
		}
		set, row := &out.Sets[len(out.Sets)-1], x
		row.Points, row.Low, row.High, row.Title = to(x.Points, 2), to(x.Low, 2), to(x.High, 2), to(x.Title, 4)
		row.Races = make([]float64, len(races))
		for i, v := range races {
			row.Races[i] = to(float64(v), 2)
		}
		if drivers {
			set.Drivers = append(set.Drivers, row)
		} else {
			set.Teams = append(set.Teams, row)
		}
		return nil
	}); err != nil {
		return out, err
	}
	if len(out.Sets) == 0 {
		return out, notFound("no season without luck worked out for %d", season)
	}
	events, err := s.pool.Query(ctx, `select distinct event_key, round, race_name, circuit_id from analysis.event_results_current where season = $1 and session = 'race' order by event_key`, season)
	if err != nil {
		return out, err
	}
	if out.Rounds, err = pgx.CollectRows(events, func(row pgx.CollectableRow) (r LuckRound, err error) {
		err = row.Scan(&r.Event, &r.Round, &r.Name, &r.Code)
		r.Code = circuits.Code(r.Code)
		return r, err
	}); err != nil {
		return out, err
	}
	if out.Over, err = s.history.Over(ctx, season, out.Rounds[len(out.Rounds)-1].Round); err != nil {
		return out, err
	}
	people, err := s.pool.Query(ctx, `with n as (`+luckNames+`), r as (`+luckReal+`)
		select n.driver_id, n.name, n.code, n.constructor_id, n.constructor_name, coalesce(r.points, 0), r.place,
			row_number() over (partition by n.constructor_id order by r.place nulls last, r.points desc, n.driver_id) - 1
		from n left join r on r.season = n.season and r.championship like 'driver%' and r.entity_id = n.driver_id where n.season = $1 order by r.place nulls last, r.points desc, n.driver_id`, season)
	if err != nil {
		return out, err
	}
	if out.Drivers, err = pgx.CollectRows(people, func(row pgx.CollectableRow) (d LuckDriver, err error) {
		return d, row.Scan(&d.Driver.ID, &d.Driver.Name, &d.Code, &d.Team.ID, &d.Team.Name, &d.Points, &d.Place, &d.Step)
	}); err != nil {
		return out, err
	}
	teams, err := s.pool.Query(ctx, `with r as (`+luckReal+`) select entity_id, entity_name, points, place from r where season = $1 and championship like 'constructor%' order by place nulls last, points desc, entity_id`, season)
	if err != nil {
		return out, err
	}
	if out.Teams, err = pgx.CollectRows(teams, func(row pgx.CollectableRow) (t LuckTeam, err error) {
		return t, row.Scan(&t.Team.ID, &t.Team.Name, &t.Points, &t.Place)
	}); err != nil {
		return out, err
	}
	moments, err := s.pool.Query(ctx, `select e.event_key, e.driver_id, r.constructor_id, e.kind, e.what, e.lap, e.laps, nullif(r.grid, 0), e.before, e.after, e.seconds, e.gain
		from analysis.luckless_events_current e join analysis.event_results_current r on r.event_key = e.event_key and r.driver_id = e.driver_id and r.session = 'race'
		where r.season = $1 order by abs(e.gain) desc, e.event_key, e.driver_id, e.kind, e.lap`, season)
	if err != nil {
		return out, err
	}
	out.Moments, err = pgx.CollectRows(moments, func(row pgx.CollectableRow) (m LuckMoment, err error) {
		err = row.Scan(&m.Event, &m.Driver, &m.Team, &m.Kind, &m.What, &m.Lap, &m.Laps, &m.Grid, &m.Before, &m.After, &m.Seconds, &m.Gain)
		m.Gain = to(m.Gain, 2)
		if m.Seconds != nil {
			*m.Seconds = to(*m.Seconds, 2)
		}
		return m, err
	})
	return out, err
}

func (s *Store) LuckTitles(ctx context.Context) (LuckTitlesResponse, error) {
	out := LuckTitlesResponse{Seasons: []LuckTitle{}}
	// fewer than one rerun in two hundred is no candidate
	rows, err := s.pool.Query(ctx, `with n as (`+luckNames+`), r as (`+luckReal+`),
			champion as (select season, championship like 'driver%' as drivers, entity_id from r where place = 1),
			team as (select season, entity_id, entity_name from r where championship like 'constructor%')
		select l.season, l.undone, l.championship = 'drivers', l.entity_id, l.titles, coalesce(c.entity_id, ''), coalesce(n.name, t.entity_name, ''), coalesce(n.code, ''), coalesce(n.constructor_name, t.entity_name, '')
		from analysis.luckless_standings_current l
		left join champion c on c.season = l.season and c.drivers = (l.championship = 'drivers')
		left join n on l.championship = 'drivers' and n.season = l.season and n.driver_id = l.entity_id
		left join team t on l.championship = 'constructors' and t.season = l.season and t.entity_id = l.entity_id
		where l.titles >= 0.005 or l.entity_id = c.entity_id order by l.season, l.undone, l.championship, l.titles desc, l.place`)
	if err != nil {
		return out, err
	}
	var season, undone int
	var drivers bool
	var champion string
	var share LuckTitleShare
	var who LuckTitleName
	_, err = pgx.ForEachRow(rows, []any{&season, &undone, &drivers, &share.ID, &share.Share, &champion, &who.Name, &who.Code, &who.Team}, func() error {
		if n := len(out.Seasons); n == 0 || out.Seasons[n-1].Season != season {
			out.Seasons = append(out.Seasons, LuckTitle{Season: season, Over: true})
		}
		t := &out.Seasons[len(out.Seasons)-1]
		t.Known |= undone
		side := &t.Teams
		if drivers {
			side = &t.Drivers
		}
		side.add(champion, undone, LuckTitleShare{ID: share.ID, Share: to(share.Share, 4)}, LuckTitleName{ID: share.ID, Name: who.Name, Code: who.Code, Team: who.Team})
		return nil
	})
	if err != nil {
		return out, err
	}
	if len(out.Seasons) == 0 {
		return out, notFound("no season without luck is worked out yet")
	}
	// only the newest season can be under way
	last, round := &out.Seasons[len(out.Seasons)-1], 0
	if err = s.pool.QueryRow(ctx, `select max(round) from analysis.event_results_current where season = $1 and session = 'race'`, last.Season).Scan(&round); err != nil {
		return out, err
	}
	last.Over, err = s.history.Over(ctx, last.Season, round)
	return out, err
}

func (t *LuckTitleSide) add(champion string, undone int, share LuckTitleShare, who LuckTitleName) {
	t.Champion = champion
	if n := len(t.Sets); n == 0 || t.Sets[n-1].Undone != undone {
		t.Sets = append(t.Sets, LuckTitleSet{Undone: undone, Shares: []LuckTitleShare{}})
	}
	if share.Share > 0 {
		set := &t.Sets[len(t.Sets)-1]
		set.Shares = append(set.Shares, share)
	}
	for _, p := range t.People {
		if p.ID == who.ID {
			return
		}
	}
	t.People = append(t.People, who)
}
