package analysis

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"slices"
)

// Champions and their cars: every season's field from 1950, every title with its car and runner-up, and per driver their
// seasons and figures over four spans. All figures come from the analysis output; the API only counts the title cars and turns
// counts into shares.

type ChampionsResponse struct {
	AsOf string `json:"as_of_event"`
	// "qualifying" or "race"
	Session string `json:"session"`
	// "car" (the drivers taken out) or "team" (as driven)
	Basis string `json:"basis"`
	// the session's first season
	First      int                  `json:"first_season"`
	Unmeasured []ChampionUnmeasured `json:"unmeasured"`
	Field      []ChampionField      `json:"field"`
	// the titles from the session's first season
	Titles    []ChampionTitle `json:"titles"`
	TitleCars TitleCarSummary `json:"title_cars"`
	// every title with an average driver in the champion's place (the same in every view)
	Odds      TitleOddsAll     `json:"odds"`
	Champions []ChampionPerson `json:"champions"`
}

// TitleOdds: one title with an average driver in the champion's place. Car: the chance that the car still wins it, with either
// driver; Seat: that the average driver does. None where it cannot be measured (Why).
type TitleOdds struct {
	Season int       `json:"season"`
	Driver DriverRef `json:"driver"`
	Team   TeamRef   `json:"team"`
	Car    *float64  `json:"car"`
	Seat   *float64  `json:"seat"`
	Why    *string   `json:"why"`
}

// TitleOddsAll: every title, the measured ones from the first season on, and how often the model's favourite was the real champion.
type TitleOddsAll struct {
	First    int         `json:"first_season"`
	Measured int         `json:"measured"`
	Right    int         `json:"favourite_right"`
	Titles   []TitleOdds `json:"titles"`
}

// DriverTitleOdds: one driver's titles: how many are measured, how many of those their car would still have won with an average
// driver in their place, how many that average driver would have won, and the car's share per title.
type DriverTitleOdds struct {
	Measured int         `json:"measured"`
	Car      float64     `json:"car"`
	Seat     float64     `json:"seat"`
	CarShare *float64    `json:"car_share"`
	Titles   []TitleOdds `json:"titles"`
}

// ChampionUnmeasured: a season without figures in this view, and why.
type ChampionUnmeasured struct {
	Season int    `json:"season"`
	Why    string `json:"why"`
}

// ChampionField: one season's field, % behind the quickest car, with 80 % ranges.
type ChampionField struct {
	Season     int     `json:"season"`
	Events     int     `json:"events"`
	Teams      int     `json:"teams"`
	Second     *Ranged `json:"second"`
	Third      *Ranged `json:"third"`
	Middle     Ranged  `json:"middle"`
	Last       Ranged  `json:"last"`
	Weak       bool    `json:"weak"`
	Conditions string  `json:"conditions"`
}

type Ranged struct {
	Pct float64 `json:"pct"`
	Lo  float64 `json:"lo"`
	Hi  float64 `json:"hi"`
}

// ChampionCar: a car's season in one session and on one basis (championView). Rank, the gap to the quickest other car and its name only for
// regular cars (measured in at least half of the season's Grand Prix).
type ChampionCar struct {
	Team     TeamRef  `json:"team"`
	Events   int      `json:"events"`
	Regular  bool     `json:"regular"`
	Gap      Ranged   `json:"gap"`
	Rank     *int     `json:"rank"`
	RankLo   *int     `json:"rank_lo"`
	RankHi   *int     `json:"rank_hi"`
	Of       *int     `json:"of"`
	PFastest *float64 `json:"p_fastest"`
	VsNext   *Ranged  `json:"vs_next"`
	Next     *string  `json:"next_team"`
	Weak     bool     `json:"weak"`
}

// ChampionTitle: a title, the champion's car, the runner-up and their car against the champion's (Relation: same car, level,
// slower or quicker; CarWhy: why the champion's car has no rank; Diff: the runner-up's car minus the champion's, minus = the runner-up's car was quicker). MarginShare: the points
// between them as a share of the champion's, so titles under different scoring can stand side by side.
type ChampionTitle struct {
	Season       int          `json:"season"`
	Driver       DriverRef    `json:"driver"`
	Car          *ChampionCar `json:"car"`
	CarWhy       *string      `json:"car_why"`
	Runner       DriverRef    `json:"runner"`
	RunnerTeam   TeamRef      `json:"runner_team"`
	MarginPoints float64      `json:"margin_points"`
	MarginShare  *float64     `json:"margin_share"`
	Relation     string       `json:"relation"`
	Diff         *Ranged      `json:"diff"`
}

// TitleCarSummary: how many titles were won in the quickest car, the 2nd quickest and further back (cars measured and
// ranked; 2003-2005 included), and the largest lead of a title car over the quickest other car outside 2003-2005.
type TitleCarSummary struct {
	Titles   int            `json:"titles"`
	Fastest  int            `json:"fastest"`
	Second   int            `json:"second"`
	Further  int            `json:"further"`
	Unranked int            `json:"unranked"`
	Biggest  *ChampionTitle `json:"biggest"`
}

// ChampionPerson: a champion for the pickers, with their last season and car (the colour rule).
type ChampionPerson struct {
	Driver   DriverRef `json:"driver"`
	Titles   int       `json:"titles"`
	First    int       `json:"first"`
	Last     int       `json:"last"`
	LastTeam TeamRef   `json:"last_team"`
}

type ChampionDriverResponse struct {
	AsOf     string           `json:"as_of_event"`
	Session  string           `json:"session"`
	Basis    string           `json:"basis"`
	Driver   DriverRef        `json:"driver"`
	LastTeam TeamRef          `json:"last_team"`
	Seasons  []ChampionSeason `json:"seasons"`
	Spans    []ChampionSpan   `json:"spans"`
	Titles   []ChampionTitle  `json:"titles"`
	// none for a driver without a title
	Odds *DriverTitleOdds `json:"odds"`
}

// ChampionSeason: one of a driver's seasons, their main car (most starts) and championship place;
// CarWhy: why the car has no rank.
type ChampionSeason struct {
	Season   int          `json:"season"`
	Team     TeamRef      `json:"team"`
	Starts   int          `json:"starts"`
	Place    *int         `json:"place"`
	Points   *float64     `json:"points"`
	Champion bool         `json:"champion"`
	Car      *ChampionCar `json:"car"`
	CarWhy   *string      `json:"car_why"`
}

// Count: a count and its share of a base (none when the base is 0).
type Count struct {
	N     int      `json:"n"`
	Of    int      `json:"of"`
	Share *float64 `json:"share"`
}

func count(n, of int) Count {
	c := Count{N: n, Of: of}
	if of > 0 {
		v := float64(n) / float64(of)
		c.Share = &v
	}
	return c
}

// ChampionSpan: a driver's figures over one span (career, first12, titles, other). TeamTitles: seasons whose constructors'
// title (from 1958) went to their main team. Teams: every team they started for, in order. SecondWins: won from 2nd on the grid.
type ChampionSpan struct {
	Span         string   `json:"span"`
	First        *int     `json:"first"`
	Last         *int     `json:"last"`
	Seasons      int      `json:"seasons"`
	Teams        []string `json:"teams"`
	Starts       int      `json:"starts"`
	Titles       int      `json:"titles"`
	TeamTitles   int      `json:"team_titles"`
	Wins         Count    `json:"wins"`
	Podiums      Count    `json:"podiums"`
	FastestLaps  Count    `json:"fastest_laps"`
	Retirements  Count    `json:"retirements"`
	Poles        Count    `json:"poles"`
	PoleWins     Count    `json:"pole_wins"`
	FrontRows    Count    `json:"front_rows"`
	FrontRowWins Count    `json:"front_row_wins"`
	SecondWins   Count    `json:"second_wins"`
	BackWins     Count    `json:"back_wins"`
	FastestCar   Count    `json:"fastest_car"`
	AvgGapPct    *float64 `json:"avg_gap_pct"`
	VsNextTitles *float64 `json:"vs_next_titles_pct"`
	VsNextOther  *float64 `json:"vs_next_other_pct"`
	FieldMiddle  *float64 `json:"field_middle_pct"`
	FieldThird   *float64 `json:"field_third_pct"`
	Best50       *Best50  `json:"best50"`
}

// Best50: the 50 starts in a row with the most wins, and each of them in order.
type Best50 struct {
	Wins    int        `json:"wins"`
	Podiums int        `json:"podiums"`
	Poles   int        `json:"poles"`
	Starts  []RunStart `json:"starts"`
}

// RunStart: one start of a run. Result: won, podium or neither. Finish: the classification as recorded ("1", "R"), empty when unknown.
type RunStart struct {
	EventKey string `json:"event_key"`
	Race     string `json:"race"`
	Result   string `json:"result"`
	OnPole   bool   `json:"on_pole"`
	Finish   string `json:"finish"`
}

// championView: what a car's pace is measured on: the session (qualifying or race) and the basis (car: the drivers taken out;
// team: as driven).
type championView struct{ session, basis string }

// championViewOf: the ?session= (qualifying by default) and ?basis= (car by default) of a champions request.
func championViewOf(r *http.Request) (championView, error) {
	v := championView{"qualifying", "car"}
	switch x := r.URL.Query().Get("session"); x {
	case "", "qualifying":
	case "race":
		v.session = x
	default:
		return v, invalid("session", "session must be qualifying or race")
	}
	switch x := r.URL.Query().Get("basis"); x {
	case "", "car":
	case "team":
		v.basis = x
	default:
		return v, invalid("basis", "basis must be car or team")
	}
	return v, nil
}

// championMeasure: one view's cars by season and team, its first season and the seasons without figures, with the reason.
type championMeasure struct {
	championView
	first      int
	cars       map[int]map[string]*ChampionCar
	events     map[int]int
	unmeasured map[int]string
}

// car: a team's car in a season, and why it has no rank.
func (m *championMeasure) car(season int, team TeamRef) (*ChampionCar, *string) {
	why := ""
	c := m.cars[season][team.ID]
	switch {
	case c != nil && c.Rank != nil:
		return c, nil
	case season < m.first:
		why = fmt.Sprintf("Race pace is measured from %d.", m.first)
	case m.unmeasured[season] != "":
		why = m.unmeasured[season]
	case c == nil:
		why = fmt.Sprintf("%s has no figure in the sessions counted.", team.Name)
	default:
		why = fmt.Sprintf("%s was measured in %d of the season's %d Grand Prix, fewer than half.", team.Name, c.Events, m.events[season])
	}
	return c, &why
}

func (s *Store) championsAsOf(ctx context.Context) (string, error) {
	var asOf *string
	if err := s.pool.QueryRow(ctx, `select max(as_of_event) from analysis.outputs where kind = 'champions.cars' and current`).Scan(&asOf); err != nil {
		return "", err
	}
	if asOf == nil {
		return "", notFound("the champions' cars are not measured yet")
	}
	return *asOf, nil
}

// championMeasure reads one view.
func (s *Store) championMeasure(ctx context.Context, v championView) (*championMeasure, error) {
	m := &championMeasure{championView: v, cars: map[int]map[string]*ChampionCar{}, events: map[int]int{}, unmeasured: map[int]string{}}
	rows, err := s.pool.Query(ctx, `select season, events, null from analysis.champion_field_current where session = $1 and basis = 'team'
		union all select season, 0, reason from analysis.champion_unmeasured_current where session = $1 and basis = $2`, v.session, v.basis)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var season, events int
		var reason *string
		if err := rows.Scan(&season, &events, &reason); err != nil {
			rows.Close()
			return nil, err
		}
		if reason != nil {
			m.unmeasured[season] = *reason
			continue
		}
		m.events[season] = events
		if m.first == 0 || season < m.first {
			m.first = season
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.pool.Query(ctx, `select season, team_id, team_name, events, regular, gap_pct, gap_lo, gap_hi, rank, rank_lo, rank_hi, of_teams,
			p_fastest, vs_next_pct, vs_next_lo, vs_next_hi, next_team_name from analysis.champion_cars_current where session = $1 and basis = $2`, v.session, v.basis)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var season int
		var c ChampionCar
		var vn, vlo, vhi *float64
		if err := rows.Scan(&season, &c.Team.ID, &c.Team.Name, &c.Events, &c.Regular, &c.Gap.Pct, &c.Gap.Lo, &c.Gap.Hi, &c.Rank, &c.RankLo, &c.RankHi,
			&c.Of, &c.PFastest, &vn, &vlo, &vhi, &c.Next); err != nil {
			return nil, err
		}
		if vn != nil && vlo != nil && vhi != nil {
			c.VsNext = &Ranged{*vn, *vlo, *vhi}
		}
		c.Weak = v.session == "qualifying" && season >= 2003 && season <= 2005
		if m.cars[season] == nil {
			m.cars[season] = map[string]*ChampionCar{}
		}
		m.cars[season][c.Team.ID] = &c
	}
	return m, rows.Err()
}

// titles: every title (optionally one driver's), with the cars.
func (s *Store) championTitles(ctx context.Context, m *championMeasure, driver string) ([]ChampionTitle, error) {
	rows, err := s.pool.Query(ctx, `select t.season, t.driver_id, coalesce(d.driver_name, t.driver_id), t.team_id, coalesce(k.team_name, t.team_id), t.runner_id, t.runner_name, t.runner_team_id,
			t.runner_team_name, t.margin_points, t.margin_points / nullif(d.points, 0), t.same_team, t.car_diff_pct, t.car_diff_lo, t.car_diff_hi
		from analysis.champion_titles_current t
		left join analysis.champion_driver_seasons_current d on d.driver_id = t.driver_id and d.season = t.season
		left join analysis.champion_cars_current k on k.season = t.season and k.team_id = t.team_id and k.session = 'qualifying' and k.basis = 'team'
		where ($1 = '' or t.driver_id = $1) and t.session = $2 and t.basis = $3 order by t.season`, driver, m.session, m.basis)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChampionTitle{}
	for rows.Next() {
		var t ChampionTitle
		var team TeamRef
		var same bool
		var diff, lo, hi *float64
		if err := rows.Scan(&t.Season, &t.Driver.ID, &t.Driver.Name, &team.ID, &team.Name, &t.Runner.ID, &t.Runner.Name, &t.RunnerTeam.ID, &t.RunnerTeam.Name,
			&t.MarginPoints, &t.MarginShare, &same, &diff, &lo, &hi); err != nil {
			return nil, err
		}
		t.Car, t.CarWhy = m.car(t.Season, team)
		switch {
		case same:
			t.Relation = "same car"
		case diff == nil:
			t.Relation = "not measured"
		case math.Abs(*diff) < 0.01:
			t.Relation = "level"
		case *diff > 0:
			t.Relation = "slower"
		default:
			t.Relation = "quicker"
		}
		if diff != nil && !same {
			r := Ranged{Pct: *diff}
			if lo != nil && hi != nil {
				r.Lo, r.Hi = *lo, *hi
			}
			t.Diff = &r
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// Champions: the field of every season, every title, the title-car counts and the champions for the pickers.
func (s *Store) Champions(ctx context.Context, v championView) (ChampionsResponse, error) {
	out := ChampionsResponse{Session: v.session, Basis: v.basis, Unmeasured: []ChampionUnmeasured{}, Field: []ChampionField{}, Titles: []ChampionTitle{}, Odds: TitleOddsAll{Titles: []TitleOdds{}}, Champions: []ChampionPerson{}}
	asOf, err := s.championsAsOf(ctx)
	if err != nil {
		return out, err
	}
	out.AsOf = asOf
	rows, err := s.pool.Query(ctx, `select season, events, teams, second_pct, second_lo, second_hi, third_pct, third_lo, third_hi, middle_pct, middle_lo,
			middle_hi, last_pct, last_lo, last_hi, weak, conditions from analysis.champion_field_current where session = $1 and basis = $2 order by season`, v.session, v.basis)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var f ChampionField
		var s2, s2l, s2h, s3, s3l, s3h *float64
		if err := rows.Scan(&f.Season, &f.Events, &f.Teams, &s2, &s2l, &s2h, &s3, &s3l, &s3h, &f.Middle.Pct, &f.Middle.Lo, &f.Middle.Hi,
			&f.Last.Pct, &f.Last.Lo, &f.Last.Hi, &f.Weak, &f.Conditions); err != nil {
			rows.Close()
			return out, err
		}
		if s2 != nil && s2l != nil && s2h != nil {
			f.Second = &Ranged{*s2, *s2l, *s2h}
		}
		if s3 != nil && s3l != nil && s3h != nil {
			f.Third = &Ranged{*s3, *s3l, *s3h}
		}
		out.Field = append(out.Field, f)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	m, err := s.championMeasure(ctx, v)
	if err != nil {
		return out, err
	}
	out.First = m.first
	for season, why := range m.unmeasured {
		out.Unmeasured = append(out.Unmeasured, ChampionUnmeasured{season, why})
	}
	slices.SortFunc(out.Unmeasured, func(a, b ChampionUnmeasured) int { return a.Season - b.Season })
	if out.Titles, err = s.championTitles(ctx, m, ""); err != nil {
		return out, err
	}
	out.Titles = slices.DeleteFunc(out.Titles, func(t ChampionTitle) bool { return t.Season < m.first })
	sum := &out.TitleCars
	for i, t := range out.Titles {
		sum.Titles++
		switch {
		case t.Car == nil || t.Car.Rank == nil:
			sum.Unranked++
		case *t.Car.Rank == 1:
			sum.Fastest++
		case *t.Car.Rank == 2:
			sum.Second++
		default:
			sum.Further++
		}
		if t.Car != nil && t.Car.VsNext != nil && !t.Car.Weak && (sum.Biggest == nil || t.Car.VsNext.Pct < sum.Biggest.Car.VsNext.Pct) {
			sum.Biggest = &out.Titles[i]
		}
	}
	if out.Odds.Titles, out.Odds.Right, err = s.titleOdds(ctx, ""); err != nil {
		return out, err
	}
	for _, t := range out.Odds.Titles {
		if t.Car != nil {
			out.Odds.Measured++
			if out.Odds.First == 0 {
				out.Odds.First = t.Season
			}
		}
	}
	people, err := s.pool.Query(ctx, `with c as (select driver_id, count(*) filter (where champion) titles, min(season) first, max(season) last
			from analysis.champion_driver_seasons_current group by driver_id having bool_or(champion))
		select c.driver_id, d.driver_name, c.titles, c.first, c.last, d.team_id, coalesce(k.team_name, d.team_id)
		from c join analysis.champion_driver_seasons_current d on d.driver_id = c.driver_id and d.season = c.last
		left join analysis.champion_cars_current k on k.season = d.season and k.team_id = d.team_id and k.session = 'qualifying' and k.basis = 'team'
		order by c.first, c.driver_id`)
	if err != nil {
		return out, err
	}
	defer people.Close()
	for people.Next() {
		var p ChampionPerson
		if err := people.Scan(&p.Driver.ID, &p.Driver.Name, &p.Titles, &p.First, &p.Last, &p.LastTeam.ID, &p.LastTeam.Name); err != nil {
			return out, err
		}
		out.Champions = append(out.Champions, p)
	}
	return out, people.Err()
}

// ChampionDriver: one driver's seasons, cars and figures over the four spans (any driver, not only champions).
func (s *Store) ChampionDriver(ctx context.Context, id string, v championView) (ChampionDriverResponse, error) {
	out := ChampionDriverResponse{Session: v.session, Basis: v.basis, Seasons: []ChampionSeason{}, Spans: []ChampionSpan{}, Titles: []ChampionTitle{}}
	asOf, err := s.championsAsOf(ctx)
	if err != nil {
		return out, err
	}
	out.AsOf = asOf
	m, err := s.championMeasure(ctx, v)
	if err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `select d.driver_name, d.season, d.team_id, d.starts, d.place, d.points, d.champion,
			coalesce(k.team_name, (select r.constructor_name from analysis.event_results_current r where r.season = d.season and r.constructor_id = d.team_id
			  and r.constructor_name is not null limit 1), d.team_id)
		from analysis.champion_driver_seasons_current d left join analysis.champion_cars_current k on k.season = d.season and k.team_id = d.team_id and k.session = 'qualifying' and k.basis = 'team'
		where d.driver_id = $1 order by d.season`, id)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var x ChampionSeason
		if err := rows.Scan(&out.Driver.Name, &x.Season, &x.Team.ID, &x.Starts, &x.Place, &x.Points, &x.Champion, &x.Team.Name); err != nil {
			rows.Close()
			return out, err
		}
		x.Car, x.CarWhy = m.car(x.Season, x.Team)
		out.Seasons = append(out.Seasons, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Seasons) == 0 {
		return out, notFound("no Grand Prix start for driver %s", id)
	}
	out.Driver.ID = id
	out.LastTeam = out.Seasons[len(out.Seasons)-1].Team
	races, err := s.finishes(ctx, id)
	if err != nil {
		return out, err
	}
	sp, err := s.pool.Query(ctx, `select span, first_season, last_season, seasons, starts, titles, wins, podiums, fastest_laps, retirements, poles, pole_wins,
			front_rows, front_row_wins, back_starts, back_wins, car_seasons, fastest_car_seasons, avg_gap_pct, vs_next_titles_pct, vs_next_other_pct,
			field_middle_pct, field_third_pct, best50_wins, best50_podiums, best50_poles, best50_events, best50_results, best50_on_pole, team_titles, teams,
			second_starts, second_wins
		from analysis.champion_driver_spans_current where driver_id = $1 and session = $2 and basis = $3
		order by array_position(array['career', 'first12', 'titles', 'other'], span)`, id, v.session, v.basis)
	if err != nil {
		return out, err
	}
	for sp.Next() {
		var x ChampionSpan
		var wins, pod, fl, ret, poles, pw, fr, frw, bs, bw, cs, fcs, second, secondWins int
		var bW, bP, bQ *int
		var events, results []string
		var onPole []bool
		if err := sp.Scan(&x.Span, &x.First, &x.Last, &x.Seasons, &x.Starts, &x.Titles, &wins, &pod, &fl, &ret, &poles, &pw, &fr, &frw, &bs, &bw, &cs, &fcs,
			&x.AvgGapPct, &x.VsNextTitles, &x.VsNextOther, &x.FieldMiddle, &x.FieldThird, &bW, &bP, &bQ, &events, &results, &onPole, &x.TeamTitles, &x.Teams, &second, &secondWins); err != nil {
			sp.Close()
			return out, err
		}
		x.Wins, x.Podiums, x.FastestLaps, x.Retirements, x.Poles = count(wins, x.Starts), count(pod, x.Starts), count(fl, x.Starts), count(ret, x.Starts), count(poles, x.Starts)
		x.PoleWins, x.FrontRows, x.FrontRowWins, x.BackWins = count(pw, poles), count(fr, x.Starts), count(frw, fr), count(bw, bs)
		x.SecondWins, x.FastestCar = count(secondWins, second), count(fcs, cs)
		if bW != nil && bP != nil && bQ != nil {
			x.Best50 = &Best50{*bW, *bP, *bQ, make([]RunStart, len(events))}
			for i, e := range events {
				x.Best50.Starts[i] = RunStart{EventKey: e, Race: races[e].name, Result: results[i], OnPole: onPole[i], Finish: races[e].finish}
			}
		}
		out.Spans = append(out.Spans, x)
	}
	sp.Close()
	if err := sp.Err(); err != nil {
		return out, err
	}
	if out.Titles, err = s.championTitles(ctx, m, id); err != nil {
		return out, err
	}
	odds, _, err := s.titleOdds(ctx, id)
	if err != nil || len(odds) == 0 {
		return out, err
	}
	o := DriverTitleOdds{Titles: odds}
	for _, t := range odds {
		if t.Car != nil && t.Seat != nil {
			o.Measured++
			o.Car += *t.Car
			o.Seat += *t.Seat
		}
	}
	if o.Measured > 0 {
		share := o.Car / float64(o.Measured)
		o.CarShare = &share
	}
	out.Odds = &o
	return out, nil
}

type finish struct{ name, finish string }

// finishes: the name of every Grand Prix a driver took part in and where they were classified (their best car, where they shared one).
func (s *Store) finishes(ctx context.Context, driver string) (map[string]finish, error) {
	rows, err := s.pool.Query(ctx, `select distinct on (event_key) event_key, coalesce(race_name, ''), coalesce(position_text, '')
		from analysis.event_results_current where driver_id = $1 and session = 'race' order by event_key, position nulls last`, driver)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]finish{}
	for rows.Next() {
		var key string
		var f finish
		if err := rows.Scan(&key, &f.name, &f.finish); err != nil {
			return nil, err
		}
		out[key] = f
	}
	return out, rows.Err()
}

// titleOdds: every title (optionally one driver's) with an average driver in the champion's place, and how many of them the model's
// favourite won.
func (s *Store) titleOdds(ctx context.Context, driver string) ([]TitleOdds, int, error) {
	rows, err := s.pool.Query(ctx, `select o.season, o.driver_id, coalesce(d.driver_name, o.driver_id), o.team_id, o.team_name, o.car_chance, o.seat_chance,
			coalesce(o.favourite, false), o.reason
		from analysis.champion_odds_current o left join analysis.champion_driver_seasons_current d on d.driver_id = o.driver_id and d.season = o.season
		where $1 = '' or o.driver_id = $1 order by o.season`, driver)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out, right := []TitleOdds{}, 0
	for rows.Next() {
		var t TitleOdds
		var favourite bool
		if err := rows.Scan(&t.Season, &t.Driver.ID, &t.Driver.Name, &t.Team.ID, &t.Team.Name, &t.Car, &t.Seat, &favourite, &t.Why); err != nil {
			return nil, 0, err
		}
		if favourite {
			right++
		}
		out = append(out, t)
	}
	return out, right, rows.Err()
}
