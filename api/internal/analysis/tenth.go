package analysis

import (
	"cmp"
	"context"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/aditya/f1stratagem/api/internal/history"
)

// What a tenth of a second was worth in qualifying: how many places further up everybody would have been with 0.1 s more, in one
// qualifying, over a season, and for an average driver in every season since 1996. Counted from the stored qualifying times.

const (
	tenth = 100 // ms
	// tenthFrom: the first season with every qualifying time.
	tenthFrom = 1996
	// tenthOfficial: from here on the order is that of the results; before, that of the times.
	tenthOfficial = 2003
	// knockout: qualifying in three parts.
	knockout = 2006
	// tenthCareer: a season of a driver with fewer qualifyings is no point on the career line.
	tenthCareer = 5
)

// TenthYear: places a tenth was worth at one qualifying on average, and over how many qualifyings of a driver.
type TenthYear struct {
	Season      int     `json:"season"`
	Places      float64 `json:"places"`
	Qualifyings int     `json:"qualifyings"`
}

type TenthSeasonResponse struct {
	Season  int           `json:"season"`
	Rounds  []TenthRound  `json:"rounds"`
	Drivers []TenthDriver `json:"drivers"`
	Years   []TenthYear   `json:"years"`
}

// TenthRound: a qualifying. Through: how many reached the last and the middle part (0: there was none).
type TenthRound struct {
	Event   string `json:"event_key"`
	Round   int    `json:"round"`
	Name    string `json:"name"`
	Through [2]int `json:"through"`
}

// TenthDriver: a driver's qualifyings of a season together. Next: how often the tenth would have been enough for the next part. Poles: how
// often for pole. Career: the same driver's seasons.
type TenthDriver struct {
	ChanceDriver
	Places      int           `json:"places"`
	Qualifyings int           `json:"qualifyings"`
	Gained      int           `json:"gained"`
	Next        int           `json:"next"`
	Poles       int           `json:"poles"`
	Most        int           `json:"most"`
	Each        []TenthGained `json:"each"`
	Career      []TenthYear   `json:"career"`
}

type TenthGained struct {
	Round int  `json:"round"`
	Place int  `json:"place"`
	To    int  `json:"to"`
	Next  bool `json:"next"`
}

// TenthRaceResponse: one qualifying. Parts: the last one first.
type TenthRaceResponse struct {
	Event   history.Event `json:"event"`
	Parts   []TenthPart   `json:"parts"`
	Drivers []TenthCar    `json:"drivers"`
	Years   []TenthYear   `json:"years"`
}

// TenthPart: a part of the qualifying and the places it decided. Part: 3, 2 or 1; 0 when there was only one. Through: who got the last place
// in the next part, and how quickly.
type TenthPart struct {
	Part    int           `json:"part"`
	First   int           `json:"first"`
	Last    int           `json:"last"`
	Through *TenthThrough `json:"through"`
}

type TenthThrough struct {
	Driver string `json:"driver"`
	TimeMS int    `json:"time_ms"`
}

// TenthCar: a driver in one qualifying. Part: the one that decided the place, TimeMS the time in it, null when there is none (or when the
// driver was put back afterwards); then the tenth is not counted either. Past: the cars a tenth would have been enough for.
type TenthCar struct {
	ChanceDriver
	Place  int         `json:"place"`
	To     *int        `json:"to"`
	Part   int         `json:"part"`
	TimeMS *int        `json:"time_ms"`
	Next   bool        `json:"next"`
	Past   []string    `json:"past"`
	Career []TenthYear `json:"career"`
}

// tenthRow is a driver in one qualifying, with the best time in each part.
type tenthRow struct {
	event  string
	season int
	round  int
	name   string
	q      [3]*int
	TenthCar
}

// intoSecond: how many cars went on from the first part of qualifying, by the rules of the season and the cars entered: all but the last
// ten are spread over the first two parts. Not counted from the times, as not every car sets one.
func intoSecond(season, round int) int {
	switch {
	case season == 2014 && round == 19:
		// two cars that had got into the last part were taken out of the results, and everybody moved up
		return 13
	case season == 2014 && round >= 17:
		// two teams were missing
		return 14
	case season >= 2010 && season <= 2012:
		return 17
	case season <= 2007, season == 2008 && round <= 4, season == 2013, season == 2014, season == 2016, season >= 2026:
		return 16
	}
	return 15
}

// through: how many cars went on to the last part and to the one before it; 0 when that part was not run.
func through(season, round int, rows []tenthRow) [2]int {
	var out [2]int
	if season < knockout {
		return out
	}
	for _, r := range rows {
		if r.q[2] != nil {
			out[0] = 10
		}
		if r.q[1] != nil {
			out[1] = intoSecond(season, round)
		}
	}
	return out
}

// weigh works out for one qualifying, in the order of the places, what the tenth was worth to everybody.
func weigh(rows []tenthRow) [2]int {
	cut := through(rows[0].season, rows[0].round, rows)
	for i := range rows {
		x := &rows[i]
		x.Past, x.To, x.TimeMS, x.Next = []string{}, nil, nil, false
		lead := 1
		x.Part = 0
		if x.season >= knockout {
			switch {
			case x.Place <= cut[0]:
				x.Part = 3
			case x.Place <= cut[1]:
				x.Part, lead = 2, cut[0]+1
			default:
				x.Part, lead = 1, max(cut[0], cut[1])+1
			}
		}
		own := max(x.Part, 1) - 1
		// a time in a later part than the place: put back afterwards, a tenth changes nothing about that
		if slices.ContainsFunc(x.q[own+1:], func(q *int) bool { return q != nil }) || x.q[own] == nil {
			continue
		}
		t := *x.q[own]
		x.TimeMS = &t
		ahead := 0
		for _, o := range rows {
			if o.Place >= x.Place || o.q[own] == nil {
				continue
			}
			beaten := *o.q[own] > t-tenth
			if o.Place < lead {
				x.Next = x.Next || beaten
				continue
			}
			ahead++
			if beaten {
				x.Past = append(x.Past, o.Driver.ID)
			}
		}
		to := x.Place - len(x.Past)
		// quick enough for the next part, and ahead of everybody left behind in this one: its last car
		if x.Next = x.Next && len(x.Past) == ahead; x.Next {
			to = lead - 1
		}
		x.To = &to
	}
	return cut
}

// lapMS reads a time as the results write it, such as 1:17.345.
func lapMS(s *string) *int {
	if s == nil || *s == "" {
		return nil
	}
	minutes, rest, ok := strings.Cut(*s, ":")
	if !ok {
		minutes, rest = "0", *s
	}
	m, err1 := strconv.Atoi(minutes)
	sec, err2 := strconv.ParseFloat(rest, 64)
	if err1 != nil || err2 != nil {
		return nil
	}
	ms := m*60000 + int(math.Round(sec*1000))
	return &ms
}

// tenthRows: every qualifying since 1996, in order, each in the order of its places, with what the tenth was worth.
func (s *Store) tenthRows(ctx context.Context) ([][]tenthRow, error) {
	var out [][]tenthRow
	add := func(r tenthRow) {
		if n := len(out); n == 0 || out[n-1][0].event != r.event {
			out = append(out, nil)
		}
		out[len(out)-1] = append(out[len(out)-1], r)
	}
	// before 2003 the results have no times of most races; the times of every session are kept for the teammates
	rows, err := s.pool.Query(ctx, `select v.event_key, v.season, coalesce(e.round, right(v.event_key, 2)::int), coalesce(e.race_name, v.event_key), v.driver_id,
			coalesce(nullif(concat_ws(' ', e.driver_given_name, e.driver_family_name), ''), v.driver_id), coalesce(e.driver_code, ''), coalesce(e.constructor_id, v.team_source_id), coalesce(e.constructor_name, v.team_source_id),
			row_number() over (partition by v.event_key order by v.time_ms, e.position)::int, v.time_ms::int
		from analysis.qualifying_valid_times v join analysis.outputs o on o.id = v.output_id and o.current
			left join lateral (select * from analysis.event_results_current r where r.event_key = v.event_key and r.session = 'race' and r.driver_id = v.driver_id limit 1) e on true
		where v.session = 'qualifying' and v.season >= $1 and v.season < $2 and v.time_ms is not null order by 1, 10`, tenthFrom, tenthOfficial)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r tenthRow
		if err := rows.Scan(&r.event, &r.season, &r.round, &r.name, &r.Driver.ID, &r.Driver.Name, &r.Code, &r.Team.ID, &r.Team.Name, &r.Place, &r.q[0]); err != nil {
			rows.Close()
			return nil, err
		}
		add(r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.pool.Query(ctx, `select event_key, season, round, race_name, driver_id, concat_ws(' ', driver_given_name, driver_family_name), coalesce(driver_code, ''),
			coalesce(constructor_id, ''), coalesce(constructor_name, ''), position, q1, q2, q3
		from analysis.qualifying_results_current where season >= $1 and position is not null order by event_key, position, driver_id`, tenthOfficial)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r tenthRow
		var q [3]*string
		if err := rows.Scan(&r.event, &r.season, &r.round, &r.name, &r.Driver.ID, &r.Driver.Name, &r.Code, &r.Team.ID, &r.Team.Name, &r.Place, &q[0], &q[1], &q[2]); err != nil {
			return nil, err
		}
		for i := range q {
			r.q[i] = lapMS(q[i])
		}
		// the first races of 2005 added two laps together
		if r.season < knockout {
			if r.q[0] != nil && r.q[1] != nil {
				sum := *r.q[0] + *r.q[1]
				r.q[0] = &sum
			}
			r.q[1], r.q[2] = nil, nil
		}
		add(r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, rows := range out {
		weigh(rows)
	}
	return out, nil
}

// average: the places of some qualifyings, each row one driver in one of them.
type average struct{ places, n int }

func (a *average) add(r tenthRow) {
	a.places, a.n = a.places+r.Place-*r.To, a.n+1
}

func (a average) year(season int) TenthYear {
	return TenthYear{Season: season, Places: math.Round(float64(a.places)/float64(a.n)*1000) / 1000, Qualifyings: a.n}
}

// tenthYears: every season on average, and every driver's seasons, through the season asked for.
func tenthYears(all [][]tenthRow, through int) ([]TenthYear, map[string][]TenthYear) {
	type key struct {
		driver string
		season int
	}
	seasons, careers := map[int]*average{}, map[key]*average{}
	for _, rows := range all {
		for _, r := range rows {
			if r.To == nil || r.season > through {
				continue
			}
			if seasons[r.season] == nil {
				seasons[r.season] = &average{}
			}
			k := key{r.Driver.ID, r.season}
			if careers[k] == nil {
				careers[k] = &average{}
			}
			seasons[r.season].add(r)
			careers[k].add(r)
		}
	}
	years, of := []TenthYear{}, map[string][]TenthYear{}
	for season, a := range seasons {
		years = append(years, a.year(season))
	}
	for k, a := range careers {
		if a.n >= tenthCareer {
			of[k.driver] = append(of[k.driver], a.year(k.season))
		}
	}
	first := func(a, b TenthYear) int { return cmp.Compare(a.Season, b.Season) }
	slices.SortFunc(years, first)
	for _, c := range of {
		slices.SortFunc(c, first)
	}
	return years, of
}

func careerOf(of map[string][]TenthYear, id string) []TenthYear {
	if c := of[id]; c != nil {
		return c
	}
	return []TenthYear{}
}

func (s *Store) TenthSeason(ctx context.Context, season int) (TenthSeasonResponse, error) {
	out := TenthSeasonResponse{Season: season, Rounds: []TenthRound{}, Drivers: []TenthDriver{}}
	all, err := s.tenthRows(ctx)
	if err != nil {
		return out, err
	}
	// every season is shown against all the others, the later ones too: it is a fact about that season
	years, careers := tenthYears(all, math.MaxInt)
	out.Years = years
	at := map[string]int{}
	for _, rows := range all {
		if rows[0].season != season {
			continue
		}
		out.Rounds = append(out.Rounds, TenthRound{Event: rows[0].event, Round: rows[0].round, Name: rows[0].name, Through: through(season, rows[0].round, rows)})
		for _, r := range rows {
			if r.To == nil {
				continue
			}
			i, ok := at[r.Driver.ID]
			if !ok {
				i = len(out.Drivers)
				at[r.Driver.ID] = i
				out.Drivers = append(out.Drivers, TenthDriver{Each: []TenthGained{}, Career: careerOf(careers, r.Driver.ID)})
			}
			d, won := &out.Drivers[i], r.Place-*r.To
			d.ChanceDriver = r.ChanceDriver
			d.Places, d.Qualifyings, d.Most = d.Places+won, d.Qualifyings+1, max(d.Most, won)
			if won > 0 {
				d.Gained++
				if *r.To == 1 {
					d.Poles++
				}
			}
			if r.Next {
				d.Next++
			}
			d.Each = append(d.Each, TenthGained{Round: r.round, Place: r.Place, To: *r.To, Next: r.Next})
		}
	}
	if len(out.Drivers) == 0 {
		return out, notFound("no qualifying times of %d", season)
	}
	// as many places: in fewer qualifyings, then the most at once, then more often into the next part, then the better places
	sum := func(d TenthDriver) (n int) {
		for _, e := range d.Each {
			n += e.Place
		}
		return n
	}
	slices.SortStableFunc(out.Drivers, func(a, b TenthDriver) int {
		return cmp.Or(cmp.Compare(b.Places, a.Places), cmp.Compare(a.Qualifyings, b.Qualifyings), cmp.Compare(b.Most, a.Most), cmp.Compare(b.Next, a.Next), cmp.Compare(sum(a), sum(b)))
	})
	return out, nil
}

func (s *Store) TenthRace(ctx context.Context, event string) (TenthRaceResponse, error) {
	out := TenthRaceResponse{Parts: []TenthPart{}, Drivers: []TenthCar{}}
	var err error
	if out.Event, err = s.history.EventByKey(ctx, event); err != nil {
		return out, err
	}
	all, err := s.tenthRows(ctx)
	if err != nil {
		return out, err
	}
	i := slices.IndexFunc(all, func(rows []tenthRow) bool { return rows[0].event == event })
	if i < 0 {
		return out, notFound("no qualifying times of %s", event)
	}
	rows := all[i]
	years, careers := tenthYears(all, math.MaxInt)
	out.Years = years
	for _, r := range rows {
		r.Career = careerOf(careers, r.Driver.ID)
		out.Drivers = append(out.Drivers, r.TenthCar)
		if n := len(out.Parts); n == 0 || out.Parts[n-1].Part != r.Part {
			out.Parts = append(out.Parts, TenthPart{Part: r.Part, First: r.Place})
		}
		out.Parts[len(out.Parts)-1].Last = r.Place
	}
	for k := range out.Parts {
		p := &out.Parts[k]
		for _, r := range rows {
			if q := r.q[max(p.Part, 1)-1]; r.Place < p.First && q != nil && (p.Through == nil || *q > p.Through.TimeMS) {
				p.Through = &TenthThrough{Driver: r.Driver.ID, TimeMS: *q}
			}
		}
	}
	return out, nil
}
