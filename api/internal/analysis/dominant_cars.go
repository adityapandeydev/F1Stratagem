package analysis

import (
	"context"
	"math"
	"net/http"
	"slices"
)

// Dominant cars: every finished season's best car with its drivers taken out, how far ahead of the other cars it was, and the season
// Grand Prix by Grand Prix. The distances come from the analysis job cars.dominant, in usual gaps between two teammates of the time
// (1 = one such gap); the API orders the seasons, joins the titles and picks out what stands out in a season.

type DominantCarsResponse struct {
	AsOf string `json:"as_of_event"`
	// every finished season, in order of year
	Seasons []DominantSeason `json:"seasons"`
	// runs of seasons with the same best car
	Reigns []DominantReign `json:"reigns"`
	// seasons whose drivers' champion had the best car
	Titles int `json:"titles"`
	// seasons with a constructors' title, and those won by the best car
	ConstructorsOf int `json:"constructors_of"`
	Constructors   int `json:"constructors"`
}

// DominantSeason: a season's best car. Place and MiddlePlace: its place among all seasons by the lead over the second best and over the
// middle car. AsDriven: too few drivers were linked through teammates to take them out in every session used.
type DominantSeason struct {
	Season      int          `json:"season"`
	Races       int          `json:"races"`
	Car         TeamRef      `json:"car"`
	Second      TeamRef      `json:"second"`
	Lead        DominantLead `json:"lead"`
	Middle      DominantLead `json:"middle"`
	Place       int          `json:"place"`
	MiddlePlace int          `json:"middle_place"`
	// the chance that it was the best car
	PBest    float64 `json:"p_best"`
	AsDriven bool    `json:"as_driven"`
	// the lead in one session (minus: another car was better there); null: not used that season
	Qualifying *DominantSession `json:"qualifying"`
	Race       *DominantSession `json:"race"`
	Wins       int              `json:"wins"`
	WinShare   float64          `json:"win_share"`
	// the average share of races won by the best cars with the closest lead
	AlikeShare float64 `json:"alike_share"`
	Breakdowns int     `json:"breakdowns"`
	Starts     int     `json:"starts"`
	// the drivers' champion, their team, and whether it was the best car
	Champion     DriverRef `json:"champion"`
	ChampionTeam TeamRef   `json:"champion_team"`
	Title        bool      `json:"title"`
	// the constructors' champion; null before 1958
	Constructors *TeamRef `json:"constructors"`
	// every car measured, best first
	Cars []DominantCar `json:"cars"`
}

type DominantLead struct {
	X  float64 `json:"x"`
	Lo float64 `json:"lo"`
	Hi float64 `json:"hi"`
}

// DominantSession: the lead over the best other car in one session, in usual gaps and in % of a lap.
type DominantSession struct {
	X   float64 `json:"x"`
	Pct float64 `json:"pct"`
}

type DominantCar struct {
	Team   TeamRef `json:"team"`
	Behind float64 `json:"behind"`
	Wins   int     `json:"wins"`
}

type DominantReign struct {
	From int     `json:"from"`
	To   int     `json:"to"`
	Car  TeamRef `json:"car"`
}

type DominantSeasonResponse struct {
	Season int `json:"season"`
	// "both", "qualifying" or "race"
	Session string `json:"session"`
	// the season's best car (both sessions together)
	Car TeamRef `json:"car"`
	// the sessions that can be asked for
	Sessions []string        `json:"sessions"`
	Races    []DominantRace  `json:"races"`
	Cars     []DominantTrace `json:"cars"`
	Facts    DominantFacts   `json:"facts"`
}

// DominantRace: a Grand Prix and its best car as measured that weekend, clear of the second by Clear; null: not measured.
type DominantRace struct {
	Event string   `json:"event_key"`
	Round int      `json:"round"`
	Name  string   `json:"name"`
	Best  *TeamRef `json:"best"`
	Clear *float64 `json:"clear"`
}

// DominantTrace: a car through the season, one value per Grand Prix behind the best one: as measured that weekend, and on the line drawn
// through the weekends. Gain: how much it moved up on the best car over the season's line; null when it has no line over most of it.
type DominantTrace struct {
	Team   TeamRef    `json:"team"`
	Behind []*float64 `json:"behind"`
	Line   []*float64 `json:"line"`
	Gain   *float64   `json:"gain"`
}

// DominantFacts: what stands out in a season. Best: weekends at which the season's best car was the best, of those measured. Alone: its
// clearest weekend. Beaten: the weekend at which it was furthest behind. Climb: of the front half of the cars at the end, the one that
// gained most on the best.
type DominantFacts struct {
	Best     int              `json:"best"`
	Measured int              `json:"measured"`
	Alone    *DominantWeekend `json:"alone"`
	Beaten   *DominantWeekend `json:"beaten"`
	Climb    *DominantClimb   `json:"climb"`
}

// DominantWeekend: a Grand Prix and a distance there; By: the car that was best.
type DominantWeekend struct {
	Event string  `json:"event_key"`
	Name  string  `json:"name"`
	By    TeamRef `json:"by"`
	X     float64 `json:"x"`
}

// DominantClimb: what the car gained on the best from the first Grand Prix of its line to the last, and the most of it within two weekends,
// up to the Grand Prix JumpAt.
type DominantClimb struct {
	Team   TeamRef `json:"team"`
	X      float64 `json:"x"`
	Jump   float64 `json:"jump"`
	JumpAt string  `json:"jump_at"`
}

func dominantSession(r *http.Request) (string, error) {
	switch s := r.URL.Query().Get("session"); s {
	case "", "both":
		return "both", nil
	case "qualifying", "race":
		return s, nil
	}
	return "", invalid("session", "session must be both, qualifying or race")
}

// reigns: the runs of seasons with the same best car; seasons in order.
func reigns(seasons []DominantSeason) []DominantReign {
	out := []DominantReign{}
	for _, s := range seasons {
		if n := len(out); n > 0 && out[n-1].Car.ID == s.Car.ID && out[n-1].To == s.Season-1 {
			out[n-1].To = s.Season
			continue
		}
		out = append(out, DominantReign{From: s.Season, To: s.Season, Car: s.Car})
	}
	return out
}

// placeSeasons: each season's place, the largest lead first.
func placeSeasons(seasons []DominantSeason) {
	order := func(of func(*DominantSeason) float64, set func(*DominantSeason, int)) {
		by := make([]*DominantSeason, len(seasons))
		for i := range seasons {
			by[i] = &seasons[i]
		}
		slices.SortStableFunc(by, func(a, b *DominantSeason) int {
			if of(a) > of(b) {
				return -1
			}
			return 1
		})
		for i, s := range by {
			set(s, i+1)
		}
	}
	order(func(s *DominantSeason) float64 { return s.Lead.X }, func(s *DominantSeason, p int) { s.Place = p })
	order(func(s *DominantSeason) float64 { return s.Middle.X }, func(s *DominantSeason, p int) { s.MiddlePlace = p })
}

func (s *Store) DominantCars(ctx context.Context) (DominantCarsResponse, error) {
	out := DominantCarsResponse{Seasons: []DominantSeason{}, Reigns: []DominantReign{}}
	var asOf *string
	if err := s.pool.QueryRow(ctx, `select max(as_of_event) from analysis.outputs where kind = 'cars.dominant' and current`).Scan(&asOf); err != nil {
		return out, err
	}
	if asOf == nil {
		return out, notFound("the best cars of the seasons are not measured yet")
	}
	out.AsOf = *asOf

	cars := map[int][]DominantCar{}
	starts := map[int][2]int{}
	rows, err := s.pool.Query(ctx, `select season, team_id, team_name, behind, wins, breakdowns, starts from analysis.dominant_cars_current order by season, place`)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var season, broke, started int
		var c DominantCar
		if err := rows.Scan(&season, &c.Team.ID, &c.Team.Name, &c.Behind, &c.Wins, &broke, &started); err != nil {
			rows.Close()
			return out, err
		}
		if len(cars[season]) == 0 {
			starts[season] = [2]int{broke, started}
		}
		cars[season] = append(cars[season], c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}

	rows, err = s.pool.Query(ctx, `with last as (select season, max(event_key) as event_key from analysis.standings_current group by season),
		people as (select distinct on (driver_id) driver_id, driver_given_name || ' ' || driver_family_name as name from analysis.event_results_current order by driver_id, event_key desc),
		teams as (select distinct on (season, constructor_id) season, constructor_id, constructor_name as name from analysis.event_results_current order by season, constructor_id, event_key desc),
		titles as (select distinct season, driver_id, team_id from analysis.champion_titles_current)
		select d.season, d.races, d.lead, d.lead_lo, d.lead_hi, d.middle, d.middle_lo, d.middle_hi, d.p_best, d.as_driven, d.qualifying_lead, d.qualifying_pct,
			d.race_lead, d.race_pct, d.alike_wins, t.driver_id, coalesce(p.name, t.driver_id), t.team_id, coalesce(n.name, t.team_id), k.entity_id, k.entity_name
		from analysis.dominant_seasons_current d
		join titles t on t.season = d.season
		join last l on l.season = d.season
		left join people p on p.driver_id = t.driver_id
		left join teams n on n.season = d.season and n.constructor_id = t.team_id
		left join analysis.standings_current k on k.event_key = l.event_key and k.championship = 'constructors' and k.position = 1
		order by d.season`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var x DominantSeason
		var ql, qp, rl, rp *float64
		var cid, cname *string
		if err := rows.Scan(&x.Season, &x.Races, &x.Lead.X, &x.Lead.Lo, &x.Lead.Hi, &x.Middle.X, &x.Middle.Lo, &x.Middle.Hi, &x.PBest, &x.AsDriven, &ql, &qp,
			&rl, &rp, &x.AlikeShare, &x.Champion.ID, &x.Champion.Name, &x.ChampionTeam.ID, &x.ChampionTeam.Name, &cid, &cname); err != nil {
			return out, err
		}
		if ql != nil && qp != nil {
			x.Qualifying = &DominantSession{*ql, *qp}
		}
		if rl != nil && rp != nil {
			x.Race = &DominantSession{*rl, *rp}
		}
		x.Cars = cars[x.Season]
		if len(x.Cars) < 2 {
			continue
		}
		x.Car, x.Second, x.Wins = x.Cars[0].Team, x.Cars[1].Team, x.Cars[0].Wins
		x.WinShare = float64(x.Wins) / float64(x.Races)
		x.Breakdowns, x.Starts = starts[x.Season][0], starts[x.Season][1]
		if x.Title = x.ChampionTeam.ID == x.Car.ID; x.Title {
			out.Titles++
		}
		if cid != nil && cname != nil {
			x.Constructors = &TeamRef{ID: *cid, Name: *cname}
			out.ConstructorsOf++
			if *cid == x.Car.ID {
				out.Constructors++
			}
		}
		out.Seasons = append(out.Seasons, x)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	placeSeasons(out.Seasons)
	out.Reigns = reigns(out.Seasons)
	return out, nil
}

// weekends gives each Grand Prix its best car and how clear it was, and picks out what stands out for the season's best car.
func weekends(car TeamRef, races []DominantRace, traces []DominantTrace) DominantFacts {
	var f DominantFacts
	for i := range races {
		best, second := -1, math.Inf(1)
		for k, t := range traces {
			switch v := t.Behind[i]; {
			case v == nil:
			case *v == 0 && best < 0:
				best = k
			default:
				second = min(second, *v)
			}
		}
		if best < 0 || math.IsInf(second, 1) {
			continue
		}
		r := &races[i]
		r.Best, r.Clear = &traces[best].Team, &second
		f.Measured++
		if r.Best.ID == car.ID {
			f.Best++
			if f.Alone == nil || second > f.Alone.X {
				f.Alone = &DominantWeekend{Event: r.Event, Name: r.Name, By: car, X: second}
			}
			continue
		}
		for _, t := range traces {
			if v := t.Behind[i]; t.Team.ID == car.ID && v != nil && (f.Beaten == nil || *v > f.Beaten.X) {
				f.Beaten = &DominantWeekend{Event: r.Event, Name: r.Name, By: *r.Best, X: *v}
			}
		}
	}
	// where each car with a line over most of the season began and ended
	ends, last := []float64{}, map[int]float64{}
	for k := range traces {
		var on []float64
		for _, v := range traces[k].Line {
			if v != nil {
				on = append(on, *v)
			}
		}
		if len(on) == 0 || 4*len(on) < 3*len(races) {
			continue
		}
		gain := on[0] - on[len(on)-1]
		traces[k].Gain, last[k] = &gain, on[len(on)-1]
		ends = append(ends, last[k])
	}
	slices.Sort(ends)
	for k := range traces {
		end, ok := last[k]
		if !ok {
			continue
		}
		if gain := *traces[k].Gain; end <= ends[(len(ends)-1)/2] && gain >= .05 && (f.Climb == nil || gain > f.Climb.X) {
			f.Climb = &DominantClimb{Team: traces[k].Team, X: gain}
		}
	}
	if f.Climb != nil {
		for _, t := range traces {
			if t.Team.ID != f.Climb.Team.ID {
				continue
			}
			for i := 2; i < len(races); i++ {
				if a, b := t.Line[i-2], t.Line[i]; a != nil && b != nil && *a-*b > f.Climb.Jump {
					f.Climb.Jump, f.Climb.JumpAt = *a-*b, races[i].Event
				}
			}
		}
	}
	return f
}

func (s *Store) DominantSeason(ctx context.Context, season int, session string) (DominantSeasonResponse, error) {
	out := DominantSeasonResponse{Season: season, Session: session, Sessions: []string{}, Races: []DominantRace{}, Cars: []DominantTrace{}}
	rows, err := s.pool.Query(ctx, `select team_id, team_name from analysis.dominant_cars_current where season = $1 order by place`, season)
	if err != nil {
		return out, err
	}
	at := map[string]int{}
	for rows.Next() {
		var t TeamRef
		if err := rows.Scan(&t.ID, &t.Name); err != nil {
			rows.Close()
			return out, err
		}
		at[t.ID] = len(out.Cars)
		out.Cars = append(out.Cars, DominantTrace{Team: t})
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Cars) == 0 {
		return out, notFound("this season's best car is not measured: a season is added once it is over")
	}
	out.Car = out.Cars[0].Team

	var qualifying, race bool
	if err := s.pool.QueryRow(ctx, `select qualifying_lead is not null, race_lead is not null from analysis.dominant_seasons_current where season = $1`, season).Scan(&qualifying, &race); err != nil {
		return out, err
	}
	if qualifying && race {
		out.Sessions = append(out.Sessions, "both")
	}
	if qualifying {
		out.Sessions = append(out.Sessions, "qualifying")
	}
	if race {
		out.Sessions = append(out.Sessions, "race")
	}
	if !slices.Contains(out.Sessions, session) {
		if session != "both" {
			return out, notFound("this session is not used in this season")
		}
		out.Session = out.Sessions[0]
	}

	// every Grand Prix of the season, measured or not
	rows, err = s.pool.Query(ctx, `select distinct event_key, round, coalesce(race_name, '') from analysis.event_results_current
		where session = 'race' and season = $1 and race_name is distinct from 'Indianapolis 500' order by event_key`, season)
	if err != nil {
		return out, err
	}
	when := map[string]int{}
	for rows.Next() {
		var r DominantRace
		if err := rows.Scan(&r.Event, &r.Round, &r.Name); err != nil {
			rows.Close()
			return out, err
		}
		when[r.Event] = len(out.Races)
		out.Races = append(out.Races, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	for k := range out.Cars {
		out.Cars[k].Behind, out.Cars[k].Line = make([]*float64, len(out.Races)), make([]*float64, len(out.Races))
	}
	rows, err = s.pool.Query(ctx, `select event_key, team_id, behind, line from analysis.dominant_races_current where season = $1 and session = $2`, season, out.Session)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var event, team string
		var behind, line *float64
		if err := rows.Scan(&event, &team, &behind, &line); err != nil {
			return out, err
		}
		i, ok := when[event]
		k, known := at[team]
		if ok && known {
			out.Cars[k].Behind[i], out.Cars[k].Line[i] = behind, line
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	out.Facts = weekends(out.Car, out.Races, out.Cars)
	return out, nil
}
