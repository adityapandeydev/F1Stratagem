package analysis

import (
	"context"
	"math"
	"sort"
	"strconv"
	"time"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// Every driver and car of the driver-skill fit's seasons (the swap's pickers), and the all-time teammate graph: every
// driver-season skill and every teammate pairing of the full-data fit, 1996 on.

type SwapPeopleResponse struct {
	AsOf    string         `json:"as_of_event"`
	Seasons []int          `json:"seasons"`
	Drivers []PeopleDriver `json:"drivers"`
	Cars    []PeopleCar    `json:"cars"`
}

type PeopleDriver struct {
	Driver  DriverRef      `json:"driver"`
	Code    *string        `json:"code"`
	Seasons []PeopleSeason `json:"seasons"`
}

// PeopleSeason: one of a driver's seasons, his team of most starts, and whether the fit has his skills that season.
type PeopleSeason struct {
	Season     int     `json:"season"`
	Team       TeamRef `json:"team"`
	Starts     int     `json:"starts"`
	RaceSkill  bool    `json:"race_skill"`
	QualiSkill bool    `json:"quali_skill"`
}

// PeopleCar: a team and its seasons (the name it raced under each season).
type PeopleCar struct {
	Team    TeamRef         `json:"team"`
	Seasons []PeopleCarYear `json:"seasons"`
}

type PeopleCarYear struct {
	Season int    `json:"season"`
	Name   string `json:"name"`
}

type TeammateGraphResponse struct {
	AsOf       string        `json:"as_of_event"`
	Drivers    []GraphDriver `json:"drivers"`
	Race       GraphKind     `json:"race"`
	Qualifying GraphKind     `json:"qualifying"`
}

type GraphDriver struct {
	Driver DriverRef `json:"driver"`
	First  int       `json:"first"`
	Last   int       `json:"last"`
	Starts int       `json:"starts"`
}

// GraphKind: the fit of one kind (race or qualifying): its driver-season skills and its teammate pairings per season.
type GraphKind struct {
	Skills []GraphSkill `json:"skills"`
	Links  []GraphLink  `json:"links"`
}

// GraphSkill: a driver-season skill, % of lap time relative to the average driver of that season (lower = quicker).
type GraphSkill struct {
	Driver  string  `json:"driver"`
	Season  int     `json:"season"`
	MeanPct float64 `json:"mean_pct"`
	// the 80 % range
	LoPct float64 `json:"lo_pct"`
	HiPct float64 `json:"hi_pct"`
	// the driver's age in the middle of that season (1 July), years
	Age         *float64 `json:"age"`
	Comparisons int      `json:"comparisons"`
	// teammates link this driver to the main group; without it the skill says nothing against other drivers
	Linked bool `json:"linked"`
}

// GraphLink: two teammates compared in one season (A before B alphabetically), and the team they shared.
type GraphLink struct {
	A           string   `json:"a"`
	B           string   `json:"b"`
	Season      int      `json:"season"`
	Team        *TeamRef `json:"team"`
	Comparisons int      `json:"comparisons"`
	Wet         int      `json:"wet"`
}

type seatYear struct {
	driver, team string
	season, n    int
}

// seats: every driver's teams per season (Grand Prix starts) from the first season on, and the drivers' names and codes.
func (s *Store) seats(ctx context.Context, first int) ([]seatYear, map[string]string, map[string]string, map[string]string, error) {
	rows, err := s.pool.Query(ctx, `select season, driver_id, coalesce(driver_given_name, '') || ' ' || coalesce(driver_family_name, ''), driver_code,
			constructor_id, coalesce(constructor_name, constructor_id), count(*)
		from analysis.event_results_current where season >= $1 and session = 'race' and driver_id is not null and constructor_id is not null
		  and not (event_key = any($2))
		group by 1, 2, 3, 4, 5, 6 order by 1, 7 desc`, first, sealed.Events())
	if err != nil {
		return nil, nil, nil, nil, err
	}
	defer rows.Close()
	out := []seatYear{}
	names, codes, teams := map[string]string{}, map[string]string{}, map[string]string{}
	for rows.Next() {
		var y seatYear
		var name, tname string
		var code *string
		if err := rows.Scan(&y.season, &y.driver, &name, &code, &y.team, &tname, &y.n); err != nil {
			return nil, nil, nil, nil, err
		}
		names[y.driver] = name
		if code != nil {
			codes[y.driver] = *code
		}
		teams[y.team+"|"+strconv.Itoa(y.season)] = tname
		out = append(out, y)
	}
	return out, names, codes, teams, rows.Err()
}

func (s *Store) firstFitSeason(ctx context.Context) (int, error) {
	var first *int
	if err := s.pool.QueryRow(ctx, `select min(season) from analysis.full_skills_current where param = 'skill'`).Scan(&first); err != nil {
		return 0, err
	}
	if first == nil {
		return 0, notFound("driver skills from every comparison are not measured yet")
	}
	return *first, nil
}

// SwapPeople: every driver and every car of the fit's seasons, for the swap's pickers.
func (s *Store) SwapPeople(ctx context.Context) (SwapPeopleResponse, error) {
	out := SwapPeopleResponse{Seasons: []int{}, Drivers: []PeopleDriver{}, Cars: []PeopleCar{}}
	first, err := s.firstFitSeason(ctx)
	if err != nil {
		return out, err
	}
	f, err := s.loadFit(ctx, nil)
	if err != nil {
		return out, err
	}
	out.AsOf = f.asOf
	ys, names, codes, teams, err := s.seats(ctx, first)
	if err != nil {
		return out, err
	}
	drivers := map[string]*PeopleDriver{}
	order := []string{}
	cars := map[string]*PeopleCar{}
	carOrder := []string{}
	seen := map[string]bool{}
	seasons := map[int]bool{}
	for _, y := range ys {
		open, known := seasons[y.season]
		if !known {
			if open, err = s.swapOpen(ctx, y.season); err != nil {
				return out, err
			}
			seasons[y.season] = open
		}
		if !open {
			continue
		}
		d := drivers[y.driver]
		if d == nil {
			d = &PeopleDriver{Driver: DriverRef{ID: y.driver, Name: names[y.driver]}, Seasons: []PeopleSeason{}}
			if c, ok := codes[y.driver]; ok {
				d.Code = &c
			}
			drivers[y.driver] = d
			order = append(order, y.driver)
		}
		// the rows come per season with the most starts first: the first row of a driver-season is his main team
		if k := y.driver + "|" + strconv.Itoa(y.season); !seen[k] {
			seen[k] = true
			_, rs := f.skill["race"][dseason{y.driver, y.season}]
			_, qs := f.skill["qualifying"][dseason{y.driver, y.season}]
			d.Seasons = append(d.Seasons, PeopleSeason{Season: y.season, Team: TeamRef{ID: y.team, Name: teams[y.team+"|"+strconv.Itoa(y.season)]}, RaceSkill: rs, QualiSkill: qs})
		}
		last := &d.Seasons[len(d.Seasons)-1]
		if last.Season == y.season {
			last.Starts += y.n
		}
		c := cars[y.team]
		if c == nil {
			c = &PeopleCar{Seasons: []PeopleCarYear{}}
			cars[y.team] = c
			carOrder = append(carOrder, y.team)
		}
		if n := len(c.Seasons); n == 0 || c.Seasons[n-1].Season != y.season {
			c.Seasons = append(c.Seasons, PeopleCarYear{Season: y.season, Name: teams[y.team+"|"+strconv.Itoa(y.season)]})
		}
		// the team as last named
		c.Team = TeamRef{ID: y.team, Name: teams[y.team+"|"+strconv.Itoa(y.season)]}
	}
	for y, open := range seasons {
		if open {
			out.Seasons = append(out.Seasons, y)
		}
	}
	sort.Ints(out.Seasons)
	for _, d := range order {
		out.Drivers = append(out.Drivers, *drivers[d])
	}
	for _, t := range carOrder {
		out.Cars = append(out.Cars, *cars[t])
	}
	return out, nil
}

// births: the drivers' dates of birth, those who raced from the first season on.
func (s *Store) births(ctx context.Context, first int) (map[string]time.Time, error) {
	rows, err := s.pool.Query(ctx, `select driver_id, max(driver_date_of_birth)::timestamp from analysis.event_results_current
		where season >= $1 and driver_id is not null and driver_date_of_birth is not null and not (event_key = any($2)) group by 1`, first, sealed.Events())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]time.Time{}
	for rows.Next() {
		var d string
		var t time.Time
		if err := rows.Scan(&d, &t); err != nil {
			return nil, err
		}
		out[d] = t
	}
	return out, rows.Err()
}

// ageIn: a driver's age on 1 July of a season, years to one decimal.
func ageIn(born map[string]time.Time, driver string, season int) *float64 {
	b, ok := born[driver]
	if !ok {
		return nil
	}
	days := time.Date(season, time.July, 1, 0, 0, 0, 0, time.UTC).Sub(b).Hours() / 24
	return some(math.Round(days/365.25*10) / 10)
}

// TeammateGraph: every driver-season skill and every teammate pairing of the full-data fit.
func (s *Store) TeammateGraph(ctx context.Context) (TeammateGraphResponse, error) {
	out := TeammateGraphResponse{Drivers: []GraphDriver{}, Race: GraphKind{Skills: []GraphSkill{}, Links: []GraphLink{}},
		Qualifying: GraphKind{Skills: []GraphSkill{}, Links: []GraphLink{}}}
	first, err := s.firstFitSeason(ctx)
	if err != nil {
		return out, err
	}
	f, err := s.loadFit(ctx, nil)
	if err != nil {
		return out, err
	}
	out.AsOf = f.asOf
	ys, names, _, teams, err := s.seats(ctx, first)
	if err != nil {
		return out, err
	}
	born, err := s.births(ctx, first)
	if err != nil {
		return out, err
	}
	teamsOf := map[dseason][]string{}
	in := map[string]bool{}
	for _, kind := range []string{"race", "qualifying"} {
		for k := range f.skill[kind] {
			in[k.driver] = true
		}
	}
	gd := map[string]*GraphDriver{}
	for _, y := range ys {
		teamsOf[dseason{y.driver, y.season}] = append(teamsOf[dseason{y.driver, y.season}], y.team)
		if !in[y.driver] {
			continue
		}
		d := gd[y.driver]
		if d == nil {
			d = &GraphDriver{Driver: DriverRef{ID: y.driver, Name: names[y.driver]}, First: y.season}
			gd[y.driver] = d
		}
		d.Last = max(d.Last, y.season)
		d.First = min(d.First, y.season)
		d.Starts += y.n
	}
	for _, d := range gd {
		out.Drivers = append(out.Drivers, *d)
	}
	sort.Slice(out.Drivers, func(i, j int) bool { return out.Drivers[i].Driver.ID < out.Drivers[j].Driver.ID })
	for _, kind := range []string{"race", "qualifying"} {
		g := &out.Race
		if kind == "qualifying" {
			g = &out.Qualifying
		}
		apart, err := s.apart(ctx, f, kind)
		if err != nil {
			return out, err
		}
		for k, p := range f.skill[kind] {
			g.Skills = append(g.Skills, GraphSkill{Driver: k.driver, Season: k.season, MeanPct: p.mean, LoPct: p.mean - z80*p.sd, HiPct: p.mean + z80*p.sd,
				Age: ageIn(born, k.driver, k.season), Comparisons: p.n, Linked: !apart[k.driver]})
		}
		sort.Slice(g.Skills, func(i, j int) bool {
			a, b := g.Skills[i], g.Skills[j]
			return a.Driver < b.Driver || (a.Driver == b.Driver && a.Season < b.Season)
		})
		rows, err := s.pool.Query(ctx, `select season, least(driver_a, driver_b), greatest(driver_a, driver_b), comparisons, wet
			from analysis.full_skill_links where output_id = $1 and kind = $2 order by 1, 2, 3`, f.out, kind)
		if err != nil {
			return out, err
		}
		for rows.Next() {
			var l GraphLink
			if err := rows.Scan(&l.Season, &l.A, &l.B, &l.Comparisons, &l.Wet); err != nil {
				rows.Close()
				return out, err
			}
			// the team they shared: the first team of A's that season that B drove for too
			for _, t := range teamsOf[dseason{l.A, l.Season}] {
				for _, u := range teamsOf[dseason{l.B, l.Season}] {
					if t == u && l.Team == nil {
						l.Team = &TeamRef{ID: t, Name: teams[t+"|"+strconv.Itoa(l.Season)]}
					}
				}
			}
			g.Links = append(g.Links, l)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return out, err
		}
	}
	return out, nil
}
