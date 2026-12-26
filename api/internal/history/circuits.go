package history

import (
	"context"
	"slices"

	"github.com/aditya/f1stratagem/api/internal/circuits"
)

// CircuitsResponse is every circuit that held a championship race, and those on the
// newest calendar that have not yet.
type CircuitsResponse struct {
	// the newest season with a calendar: its circuits are active
	CalendarSeason int            `json:"calendar_season"`
	Entries        []CircuitEntry `json:"entries"`
}

// CircuitEntry is a circuit with its race count and the facts of its latest race.
type CircuitEntry struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Code     string `json:"code"`
	Locality string `json:"locality"`
	Country  string `json:"country"`
	// 0 for a circuit still to hold its first race
	Races       int  `json:"races"`
	FirstSeason *int `json:"first_season"`
	LastSeason  *int `json:"last_season"`
	// on the newest calendar
	Active bool `json:"active"`
	// of its latest race: street, race (permanent) or road; clockwise or anti-clockwise
	CircuitType *string  `json:"circuit_type"`
	Direction   *string  `json:"direction"`
	LengthKm    *float64 `json:"length_km"`
	Turns       *int     `json:"turns"`
	Layouts     int      `json:"layouts"`
	// F1DB's layout drawing of its latest race (public/circuits/f1db/<drawing>.svg, CC BY 4.0)
	Drawing *string `json:"drawing"`
	// a map drawn from timing data (2018 on); else an outline placeholder, else none
	Map string `json:"map"`
	// the driver with the most wins here (the latest to reach that count on a tie)
	TopWinner *Tally `json:"top_winner"`
}

// Tally is a driver or constructor with a count; Team is the constructor of their latest win
// there (colours), the constructor itself for a constructor.
type Tally struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Count  int    `json:"count"`
	Team   Ref    `json:"team"`
	Season int    `json:"season"`
}

// CircuitDetail is one circuit: its layouts over the years, every race with its winner and
// pole, and the most wins by driver and constructor.
type CircuitDetail struct {
	Circuit CircuitEntry  `json:"circuit"`
	Layouts []LayoutSpan  `json:"layouts"`
	Races   []CircuitRace `json:"races"`
	// races with a known pole, and how many of them the driver on pole won
	WithPole int `json:"with_pole"`
	PoleWins int `json:"pole_wins"`
	// how much longer a lap is on the latest layout than on the first (km); null when either length is not known
	LongerKm *float64 `json:"longer_km"`
	// the ten with the most wins here, on a tie the latest to win first
	DriverWins      []CircuitWinner `json:"driver_wins"`
	ConstructorWins []CircuitWinner `json:"constructor_wins"`
}

// CircuitWinner is a driver or a constructor and their wins at a circuit, the first one first.
type CircuitWinner struct {
	ID   string       `json:"id"`
	Name string       `json:"name"`
	Wins []CircuitWin `json:"wins"`
}

type CircuitWin struct {
	EventKey string `json:"event_key"`
	Season   int    `json:"season"`
	Race     string `json:"race"`
	Team     Ref    `json:"team"`
}

// LayoutSpan is a layout the circuit raced on: from 2018 the signed-off layout versions,
// before F1DB's layouts.
type LayoutSpan struct {
	LayoutID    string   `json:"layout_id"`
	FirstSeason int      `json:"first_season"`
	LastSeason  int      `json:"last_season"`
	Races       int      `json:"races"`
	CircuitType string   `json:"circuit_type"`
	Direction   string   `json:"direction"`
	LengthKm    *float64 `json:"length_km"`
	Turns       *int     `json:"turns"`
	// F1DB's layout drawing of the span's latest race
	Drawing string `json:"drawing"`
	// telemetry, outline or none
	Map string `json:"map"`
}

// CircuitRace is a race held at the circuit.
type CircuitRace struct {
	EventKey string `json:"event_key"`
	Season   int    `json:"season"`
	Round    int    `json:"round"`
	Name     string `json:"name"`
	Date     string `json:"date"`
	LayoutID string `json:"layout_id"`
	// every driver classified first: in the 1950s drivers could share the winning car
	Winners []Achiever `json:"winners"`
	Pole    *Achiever  `json:"pole"`
}

const circuitEntrySQL = `
	with r as (select * from analysis.event_circuits_current where not (event_key = any($1))),
	agg as (select circuit_id, count(*)::int races, min(season)::int first, max(season)::int last,
	               count(distinct layout_id)::int layouts from r group by 1),
	latest as (select distinct on (circuit_id) circuit_id, circuit_type, direction, length_km, turns, nullif(f1db_layout, '') drawing
	           from r order by circuit_id, event_key desc),
	cal as (select distinct circuit_id from ref.calendar_events
	        where season = (select max(season) from ref.calendar_events)),
	maps as (select circuit_id, bool_or(kind = 'telemetry') telemetry from analysis.layout_maps_current group by 1),
	wins as (select circuit_id, driver_id, count(*)::int n, max(race_date) last,
	                (array_agg(coalesce(driver_given_name, '') || ' ' || coalesce(driver_family_name, '') order by race_date desc))[1] name,
	                (array_agg(coalesce(constructor_id, '') order by race_date desc))[1] team_id,
	                (array_agg(coalesce(constructor_name, '') order by race_date desc))[1] team,
	                (array_agg(season order by race_date desc))[1]::int season
	         from analysis.event_results_current
	         where not (event_key = any($1)) and session = 'race' and position = 1 group by 1, 2),
	top as (select distinct on (circuit_id) * from wins order by circuit_id, n desc, last desc)
	select c.id, c.name, coalesce(c.locality, ''), coalesce(c.country, ''), coalesce(agg.races, 0), agg.first, agg.last,
	       c.id in (select circuit_id from cal), latest.circuit_type, latest.direction, latest.length_km, latest.turns,
	       coalesce(agg.layouts, 0), latest.drawing, case when maps.telemetry then 'telemetry' when maps.telemetry is not null then 'outline' else 'none' end,
	       top.driver_id, top.name, top.n, top.team_id, top.team, top.season
	from ref.circuits c
	left join agg on agg.circuit_id = c.id
	left join latest on latest.circuit_id = c.id
	left join maps on maps.circuit_id = c.id
	left join top on top.circuit_id = c.id
	where (agg.races is not null or c.id in (select circuit_id from cal))`

func (s *Store) circuitEntries(ctx context.Context, where string, args ...any) ([]CircuitEntry, error) {
	rows, err := s.pool.Query(ctx, circuitEntrySQL+where+` order by c.name`, append([]any{sealed()}, args...)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CircuitEntry{}
	for rows.Next() {
		var e CircuitEntry
		var wid, wname, tid, tname *string
		var wn, wseason *int
		if err := rows.Scan(&e.ID, &e.Name, &e.Locality, &e.Country, &e.Races, &e.FirstSeason, &e.LastSeason, &e.Active,
			&e.CircuitType, &e.Direction, &e.LengthKm, &e.Turns, &e.Layouts, &e.Drawing, &e.Map, &wid, &wname, &wn, &tid, &tname, &wseason); err != nil {
			return nil, err
		}
		e.Code = circuits.Code(e.ID)
		if wid != nil {
			e.TopWinner = &Tally{ID: *wid, Name: *wname, Count: *wn, Team: Ref{ID: *tid, Name: *tname}, Season: *wseason}
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// Circuits lists every circuit.
func (s *Store) Circuits(ctx context.Context) (CircuitsResponse, error) {
	out := CircuitsResponse{}
	if err := s.pool.QueryRow(ctx, `select coalesce(max(season), 0) from ref.calendar_events`).Scan(&out.CalendarSeason); err != nil {
		return out, err
	}
	var err error
	out.Entries, err = s.circuitEntries(ctx, "")
	return out, err
}

// Circuit is one circuit's page.
func (s *Store) Circuit(ctx context.Context, id string) (CircuitDetail, error) {
	out := CircuitDetail{Layouts: []LayoutSpan{}, Races: []CircuitRace{}, DriverWins: []CircuitWinner{}, ConstructorWins: []CircuitWinner{}}
	list, err := s.circuitEntries(ctx, " and c.id = $2", id)
	if err != nil {
		return out, err
	}
	if len(list) == 0 {
		return out, notFound("no circuit %s", id)
	}
	out.Circuit = list[0]
	// layouts: consecutive spans of the same layout, oldest first
	rows, err := s.pool.Query(ctx, `
		select layout_id, min(season)::int, max(season)::int, count(*)::int, (array_agg(circuit_type order by event_key desc))[1],
		       (array_agg(direction order by event_key desc))[1], (array_agg(length_km order by event_key desc))[1],
		       (array_agg(turns order by event_key desc))[1], (array_agg(f1db_layout order by event_key desc))[1],
		       coalesce((select m.kind from analysis.layout_maps_current m where m.layout_id = e.layout_id), 'none')
		from analysis.event_circuits_current e
		where not (event_key = any($1)) and circuit_id = $2 group by layout_id order by min(event_key)`, sealed(), id)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var l LayoutSpan
		if err := rows.Scan(&l.LayoutID, &l.FirstSeason, &l.LastSeason, &l.Races, &l.CircuitType, &l.Direction, &l.LengthKm, &l.Turns, &l.Drawing, &l.Map); err != nil {
			rows.Close()
			return out, err
		}
		out.Layouts = append(out.Layouts, l)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// races, newest first, with winner and pole (the driver credited with it in the statistics)
	const driverCols = `r.driver_id, r.driver_code, coalesce(r.driver_given_name, ''), coalesce(r.driver_family_name, ''),
		r.driver_nationality, r.car_number, coalesce(r.constructor_id, ''), coalesce(r.constructor_name, '')`
	rows, err = s.pool.Query(ctx, `
		select e.event_key, e.season, e.round, w.race_name, w.race_date::text, e.layout_id, 'winner', `+driverCols+`
		from analysis.event_circuits_current e
		join analysis.event_results_current w on w.event_key = e.event_key and w.session = 'race'
		join analysis.event_results_current r on r.event_key = e.event_key and r.session = 'race' and r.position = 1
		where not (e.event_key = any($1)) and e.circuit_id = $2 and w.position = 1
		union all
		select e.event_key, e.season, e.round, '', '', e.layout_id, 'pole', `+driverCols+`
		from analysis.event_circuits_current e
		join analysis.event_results_current r on r.event_key = e.event_key and r.session = 'race'
		join analysis.stats_current st on st.event_key = r.event_key and st.entity_type = 'driver'
		  and st.scope = 'event' and st.entity_id = r.driver_id and st.poles > 0
		where not (e.event_key = any($1)) and e.circuit_id = $2
		order by 1 desc`, sealed(), id)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	idx := map[string]int{}
	for rows.Next() {
		var key, name, date, layout, kind string
		var season, round int
		a := &Achiever{}
		if err := rows.Scan(&key, &season, &round, &name, &date, &layout, &kind, &a.Driver.ID, &a.Driver.Code, &a.Driver.GivenName,
			&a.Driver.FamilyName, &a.Driver.Nationality, &a.Driver.Number, &a.Constructor.ID, &a.Constructor.Name); err != nil {
			return out, err
		}
		i, ok := idx[key]
		if !ok {
			i = len(out.Races)
			idx[key] = i
			out.Races = append(out.Races, CircuitRace{EventKey: key, Season: season, Round: round, LayoutID: layout, Winners: []Achiever{}})
		}
		race := &out.Races[i]
		if kind == "winner" {
			race.Name, race.Date = name, date
			if !slices.ContainsFunc(race.Winners, func(w Achiever) bool { return w.Driver.ID == a.Driver.ID }) {
				race.Winners = append(race.Winners, *a)
			}
		} else if kind == "pole" && race.Pole == nil {
			race.Pole = a
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	out.DriverWins, out.ConstructorWins = circuitWinners(out.Races)
	out.WithPole, out.PoleWins = poleWins(out.Races)
	if n := len(out.Layouts); n > 1 && len(out.Races) > 0 {
		out.LongerKm = longer(out.Layouts, out.Races[len(out.Races)-1].LayoutID, out.Races[0].LayoutID)
	}
	return out, nil
}

func poleWins(races []CircuitRace) (known, won int) {
	for _, r := range races {
		if r.Pole == nil || len(r.Winners) == 0 {
			continue
		}
		known++
		if slices.ContainsFunc(r.Winners, func(w Achiever) bool { return w.Driver.ID == r.Pole.Driver.ID }) {
			won++
		}
	}
	return known, won
}

func longer(layouts []LayoutSpan, first, latest string) *float64 {
	length := func(id string) *float64 {
		if i := slices.IndexFunc(layouts, func(l LayoutSpan) bool { return l.LayoutID == id }); i >= 0 {
			return layouts[i].LengthKm
		}
		return nil
	}
	a, b := length(first), length(latest)
	if a == nil || b == nil {
		return nil
	}
	d := *b - *a
	return &d
}

// circuitWinners reads the races, the newest first: every driver who shared a win is credited with it, the constructor once per race.
func circuitWinners(races []CircuitRace) (drivers, constructors []CircuitWinner) {
	credit := func(list []CircuitWinner, id, name string, win CircuitWin) []CircuitWinner {
		i := slices.IndexFunc(list, func(w CircuitWinner) bool { return w.ID == id })
		if i < 0 {
			return append(list, CircuitWinner{ID: id, Name: name, Wins: []CircuitWin{win}})
		}
		if last := list[i].Wins[len(list[i].Wins)-1]; last.EventKey != win.EventKey {
			list[i].Wins = append(list[i].Wins, win)
		}
		return list
	}
	drivers, constructors = []CircuitWinner{}, []CircuitWinner{}
	for _, r := range races {
		for _, w := range r.Winners {
			win := CircuitWin{EventKey: r.EventKey, Season: r.Season, Race: r.Name, Team: w.Constructor}
			drivers = credit(drivers, w.Driver.ID, w.Driver.GivenName+" "+w.Driver.FamilyName, win)
			constructors = credit(constructors, w.Constructor.ID, w.Constructor.Name, win)
		}
	}
	top := func(list []CircuitWinner) []CircuitWinner {
		slices.SortStableFunc(list, func(a, b CircuitWinner) int { return len(b.Wins) - len(a.Wins) }) // the latest to win stays first
		list = list[:min(10, len(list))]
		for _, w := range list {
			slices.Reverse(w.Wins)
		}
		return list
	}
	return top(drivers), top(constructors)
}
