package analysis

import (
	"cmp"
	"context"
	"fmt"
	"math"
	"slices"
	"sort"
	"strconv"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// Driver swap and driver comparison: any driver-season in any car-season, and any two driver-seasons side by side. A swap is made
// with the driver skills as known at the end of the seasons it joins (loadSwapFit), the comparison with the full-data fit (every
// teammate comparison, as of the latest race); both with the joint covariance, and with the measured pace.
//
// A driver X (in season SX) put in car T of season S in place of its driver D: X's pace = D's measured gap to the quickest
// driver in that car (the season's median, or one race) + (X's skill - D's skill). The grid around him keeps every other
// driver's own measured pace. Skills carry over to any car and era (driver-car interaction is not tested). Finishing
// positions, points and the championship come from simulating the races (swap_simulation.go).

const (
	z80 = 1.2816
	// a driver's season pace in a car needs this many measured sessions in it
	minSessions = 3
	// a teammate-relative trait needs this many races with a teammate comparison
	minTraitRaces = 3
	// wet skill is shown for the modern era only (owner, 2026-12-04)
	firstWetSeason = 2018
	// race pace is measured from 2018 (fuel, tyre age, compound and traffic taken out)
	firstRacePaceSeason = 2018
)

// SwapWho is a driver in one season, with the team they drove for most.
type SwapWho struct {
	Driver DriverRef `json:"driver"`
	Season int       `json:"season"`
	Team   *TeamRef  `json:"team"`
}

// SwapSeasonResponse lists a season's drivers and cars for the pickers.
type SwapSeasonResponse struct {
	Season int `json:"season"`
	// the full-data skill fit's latest race
	AsOf string `json:"as_of_event"`
	// every season with fitted driver skills (any driver-season can go in any car)
	Seasons []int `json:"seasons"`
	// the published season figure the cars are ordered by (driver-removed first), empty when none is published
	OrderBasis string       `json:"order_basis"`
	Drivers    []SwapDriver `json:"drivers"`
	Cars       []SwapCar    `json:"cars"`
}

type SwapDriver struct {
	Driver DriverRef `json:"driver"`
	Code   *string   `json:"code"`
	Number *string   `json:"number"`
	// the team of most of the driver's starts that season
	Team TeamRef `json:"team"`
	// Grand Prix entries that season
	Starts     int  `json:"starts"`
	RaceSkill  bool `json:"race_skill"`
	QualiSkill bool `json:"quali_skill"`
}

type SwapCar struct {
	Team   TeamRef `json:"team"`
	Engine *string `json:"engine"`
	// the car's place in the season's published order (OrderBasis); null when that figure does not rank it
	Place *int `json:"place"`
	// the car's drivers, the default to replace first: the most measured races in it, then qualifyings, then the fewest points
	Seats []SwapSeat `json:"seats"`
}

type SwapSeat struct {
	Driver        DriverRef `json:"driver"`
	RaceSessions  int       `json:"race_sessions"`
	QualiSessions int       `json:"quali_sessions"`
}

// SwapPace is one kind of pace (race or qualifying) of the swapped driver.
type SwapPace struct {
	Available bool    `json:"available"`
	Reason    *string `json:"reason"`
	// X's skill - D's skill (% of lap time, lower = X quicker) with its 80 % range
	DeltaPct   *float64 `json:"delta_pct"`
	DeltaLoPct *float64 `json:"delta_lo_pct"`
	DeltaHiPct *float64 `json:"delta_hi_pct"`
	// X and D were teammates that season (compared directly, no chain)
	Teammates bool `json:"teammates"`
	// D's measured gap to the quickest driver in the car (season median or the race) and the sessions behind it
	BasePct  *float64 `json:"base_pct"`
	Sessions int      `json:"sessions"`
	// X in the car: gap to the quickest driver with its 80 % range, and the place in the grid's pace order with its range
	PacePct   *float64 `json:"pace_pct"`
	PaceLoPct *float64 `json:"pace_lo_pct"`
	PaceHiPct *float64 `json:"pace_hi_pct"`
	Rank      *int     `json:"rank"`
	RankBest  *int     `json:"rank_best"`
	RankWorst *int     `json:"rank_worst"`
	Field     int      `json:"field"`
	// the SD behind the range (the skill difference and the base's standard error) and every other seat's measured pace,
	// quickest first: the place's distribution follows from them
	SDPct   *float64  `json:"sd_pct"`
	GridPct []float64 `json:"grid_pct"`
	// X in his own car that season (measured), for comparison
	Own *SwapOwn `json:"own"`
	// a swap within one season is a straight exchange (owner, 2026-12-09): the replaced driver drives X's car; his pace there
	// (X's measured pace in it + the replaced driver's skill - X's) and his place in the pace order
	ExchangePct  *float64 `json:"exchange_pct"`
	ExchangeRank *int     `json:"exchange_rank"`
	// one race only: D's share of laps on intermediate or wet tyres (the wet adjustments then count by that share)
	WetShare *float64 `json:"wet_share"`
}

type SwapExchange struct {
	Driver DriverRef `json:"driver"`
	Team   TeamRef   `json:"team"`
}

type SwapOwn struct {
	Team    TeamRef `json:"team"`
	Season  int     `json:"season"`
	PacePct float64 `json:"pace_pct"`
	// standard error of his season median (0 for one race)
	SEPct   float64   `json:"se_pct"`
	Rank    int       `json:"rank"`
	Field   int       `json:"field"`
	GridPct []float64 `json:"grid_pct"`
}

// Trait is one "what he brings" figure of a driver-season, ranked among that season's drivers.
type Trait struct {
	Key   string   `json:"key"`
	Label string   `json:"label"`
	Value *float64 `json:"value"`
	SD    *float64 `json:"sd"`
	Unit  string   `json:"unit"`
	// lower or higher is better
	Better string `json:"better"`
	// skill (fitted, car taken out) or teammate (against his teammates, race by race)
	Basis    string  `json:"basis"`
	Sessions int     `json:"sessions"`
	Rank     *int    `json:"rank"`
	Of       int     `json:"of"`
	Reason   *string `json:"reason"`
}

// ChainStep is one driver-season on the teammate chain linking two driver-seasons.
type ChainStep struct {
	Driver DriverRef `json:"driver"`
	Season int       `json:"season"`
	Team   *TeamRef  `json:"team"`
	// how this step joins the previous one: teammates (with the comparisons that season) or the same driver another season
	Link        string `json:"link"`
	Comparisons int    `json:"comparisons"`
}

type SwapResponse struct {
	AsOf       string    `json:"as_of_event"`
	Season     int       `json:"season"`
	Round      *int      `json:"round"`
	Driver     SwapWho   `json:"driver"`
	Car        TeamRef   `json:"car"`
	Engine     *string   `json:"engine"`
	Replacing  DriverRef `json:"replacing"`
	Race       SwapPace  `json:"race"`
	Qualifying SwapPace  `json:"qualifying"`
	// what the driver brings (in his own season) and what the replaced driver had
	// within one season: the replaced driver takes X's car (a straight exchange)
	Exchange *SwapExchange `json:"exchange"`
	Brings   []Trait       `json:"brings"`
	Replaced []Trait       `json:"replaced"`
	Chain    []ChainStep   `json:"chain"`
}

type SwapMatrixResponse struct {
	AsOf       string          `json:"as_of_event"`
	Season     int             `json:"season"`
	Round      *int            `json:"round"`
	Cars       []SwapMatrixCar `json:"cars"`
	Rows       []SwapMatrixRow `json:"rows"`
	RaceField  int             `json:"race_field"`
	QualiField int             `json:"quali_field"`
}

type SwapMatrixCar struct {
	Team   TeamRef `json:"team"`
	Engine *string `json:"engine"`
	// the driver a swap replaces: the car's first seat (the first with pace at the race, in one-race mode)
	Lead DriverRef `json:"lead"`
}

type SwapMatrixRow struct {
	Driver DriverRef `json:"driver"`
	Team   TeamRef   `json:"team"`
	// the driver-season of the row: the matrix's season, or another season for the visitor
	Season int `json:"season"`
	// a driver-season from another season, put in every car: each car's lead driver sits out (no exchange)
	Visitor bool       `json:"visitor"`
	Cells   []SwapCell `json:"cells"`
}

type SwapCell struct {
	// the driver's own car: his measured pace
	Own       bool     `json:"own"`
	RacePct   *float64 `json:"race_pct"`
	RaceRank  *int     `json:"race_rank"`
	QualiPct  *float64 `json:"quali_pct"`
	QualiRank *int     `json:"quali_rank"`
}

// CompareGap is A's skill minus B's (lower = A quicker), as if teammates in the same car.
type CompareGap struct {
	Available bool     `json:"available"`
	Reason    *string  `json:"reason"`
	GapPct    *float64 `json:"gap_pct"`
	LoPct     *float64 `json:"lo_pct"`
	HiPct     *float64 `json:"hi_pct"`
	// the gap in seconds on a lap of lap_s seconds
	GapS      *float64 `json:"gap_s"`
	LapS      int      `json:"lap_s"`
	Teammates bool     `json:"teammates"`
}

type DriverCompareResponse struct {
	AsOf       string        `json:"as_of_event"`
	A          SwapWho       `json:"a"`
	B          SwapWho       `json:"b"`
	Race       CompareGap    `json:"race"`
	Qualifying CompareGap    `json:"qualifying"`
	ATraits    []Trait       `json:"a_traits"`
	BTraits    []Trait       `json:"b_traits"`
	ARecord    CompareRecord `json:"a_record"`
	BRecord    CompareRecord `json:"b_record"`
	// the route between them by each kind's own comparisons
	RaceRoute       CompareRoute `json:"race_route"`
	QualifyingRoute CompareRoute `json:"qualifying_route"`
}

// ---- the full-data fit ------------------------------------------------------------------

type dseason struct {
	driver string
	season int
}

type fullFit struct {
	// out: the fit's output, pinned for the request so means, covariance and links all come from the same fit
	out   int64
	asOf  string
	skill map[string]map[dseason]fullParam // kind -> driver-season -> skill
	wet   map[string]map[string]fullParam  // kind -> driver -> wet adjustment
	cov   map[string]map[int][]float64     // kind -> idx -> covariance row (loaded on demand)
	// kind -> driver-season -> how good in the rain by then among drivers as quick (% of lap time)
	rain map[string]map[dseason]fullParam
	// what a skill of a season is worth: % of a lap for 100 points (a usual gap between teammates of that season)
	unit map[string]map[int]float64
	// a swap's fit (loadSwapFit): the wet adjustment of a driver of another season, and the last season whose teammates it links (0: every one)
	guestWet map[string]map[dseason]fullParam
	through  int
}

type fullParam struct {
	idx  int
	mean float64
	sd   float64
	n    int
	// a swap's fit: the figure at each round of the season swapped in (mean is their average over the driver's own races)
	at map[int]float64
}

// over: the average figure over these rounds.
func (p fullParam) over(rounds []int) float64 {
	if p.at == nil || len(rounds) == 0 {
		return p.mean
	}
	sum := 0.0
	for _, r := range rounds {
		sum += p.at[r]
	}
	return sum / float64(len(rounds))
}

// loadFit reads the skills of the given seasons (every season when none), each as known at the end of its own season.
func (s *Store) loadFit(ctx context.Context, seasons []int) (*fullFit, error) {
	if seasons == nil {
		seasons = []int{} // an empty array (every season), not SQL null
	}
	f := &fullFit{skill: map[string]map[dseason]fullParam{"race": {}, "qualifying": {}}, rain: map[string]map[dseason]fullParam{"race": {}, "qualifying": {}},
		unit: map[string]map[int]float64{"race": {}, "qualifying": {}}, cov: map[string]map[int][]float64{"race": {}, "qualifying": {}}}
	if err := s.pool.QueryRow(ctx, `select output_id, as_of_event from analysis.full_skill_fits_current where kind = 'race'`).Scan(&f.out, &f.asOf); err != nil {
		return nil, notFound("driver skills from every comparison are not measured yet")
	}
	rows, err := s.pool.Query(ctx, `select kind, idx, param, driver_id, season, mean_pct, sd_pct, comparisons from analysis.full_skills
		where output_id = $2 and (cardinality($1::int[]) = 0 or season = any($1))`, seasons, f.out)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, param, driver string
		var season int
		var p fullParam
		if err := rows.Scan(&kind, &p.idx, &param, &driver, &season, &p.mean, &p.sd, &p.n); err != nil {
			return nil, err
		}
		if param == "wet" {
			f.rain[kind][dseason{driver, season}] = p
		} else {
			f.skill[kind][dseason{driver, season}] = p
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	units, err := s.pool.Query(ctx, `select season, race_pct, quali_pct from analysis.full_skill_noise where output_id = $1`, f.out)
	if err != nil {
		return nil, err
	}
	defer units.Close()
	for units.Next() {
		var y int
		var race, quali float64
		if err := units.Scan(&y, &race, &quali); err != nil {
			return nil, err
		}
		f.unit["race"][y], f.unit["qualifying"][y] = race, quali
	}
	return f, units.Err()
}

// in: what turns a skill of season `from` into % of a lap of season `to`.
func (f *fullFit) in(kind string, from, to int) float64 {
	if from == to || f.unit[kind][from] == 0 {
		return 1
	}
	return f.unit[kind][to] / f.unit[kind][from]
}

// variance of a linear combination of the fit's parameters (idx -> coefficient)
func (s *Store) combVar(ctx context.Context, f *fullFit, kind string, coef map[int]float64) (float64, error) {
	idx := make([]int, 0, len(coef))
	for i := range coef {
		idx = append(idx, i)
	}
	if err := s.loadCov(ctx, f, kind, idx); err != nil {
		return 0, err
	}
	v := 0.0
	for i, ci := range coef {
		row := f.cov[kind][i]
		for j, cj := range coef {
			if j < 0 || j >= len(row) {
				return 0, fmt.Errorf("driver-skill fit %d: no covariance of parameters %d and %d (%s)", f.out, i, j, kind)
			}
			v += ci * cj * row[j]
		}
	}
	return math.Max(v, 0), nil
}

// loadCov reads the covariance rows of these parameters (those not read yet) from the request's fit.
func (s *Store) loadCov(ctx context.Context, f *fullFit, kind string, idx []int) error {
	need := []int{}
	for _, i := range idx {
		if _, ok := f.cov[kind][i]; !ok {
			need = append(need, i)
		}
	}
	if len(need) > 0 {
		rows, err := s.pool.Query(ctx, `select idx, cov from analysis.full_skill_cov where output_id = $3 and kind = $1 and idx = any($2)`, kind, need, f.out)
		if err != nil {
			return err
		}
		for rows.Next() {
			var i int
			var row []float64
			if err := rows.Scan(&i, &row); err != nil {
				rows.Close()
				return err
			}
			f.cov[kind][i] = row
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
	}
	return nil
}

// linked: the two drivers were teammates (compared) that season in the fit of this kind.
func (s *Store) linked(ctx context.Context, f *fullFit, kind, a, b string, season int) (bool, error) {
	var n int
	err := s.pool.QueryRow(ctx, `select count(*) from analysis.full_skill_links where output_id = $5 and kind = $1 and season = $2
		and ((driver_a = $3 and driver_b = $4) or (driver_a = $4 and driver_b = $3))`, kind, season, a, b, f.out).Scan(&n)
	return n > 0, err
}

// ---- measured pace and the season's drivers -------------------------------------------------

type pacePoint struct {
	event   string
	round   int
	gap     float64
	wetLaps *int
	laps    int
	// race: the stated range variance of the gap; qualifying: the session segment ran wet or mixed
	m2  float64
	wet bool
}

// seatKey is a driver in one car.
type seatKey struct{ driver, team string }

// measuredPace: every driver's measured race (2018 on) or qualifying (dry, 1996 on) gaps to the quickest driver of a season,
// per car they drove.
func (s *Store) measuredPace(ctx context.Context, kind string, season int) (map[seatKey][]pacePoint, error) {
	q := `select event_key, round, driver_id, coalesce(team_id, ''), gap_pct, wet_laps, laps,
			coalesce(((interval_pct_hi - interval_pct_lo) / (2 * 1.2816))^2, 0), false
		from analysis.race_pace_drivers_current
		where season = $1 and driver_id is not null and not (event_key = any($2)) order by event_key`
	if kind == "qualifying" {
		// in_main: linked to the field by the comparisons before that weekend. From 2018 the full-data skills used here link every
		// driver (Haas 2021 had two newcomers, linked by what they did later).
		// 2003-05: the single-lap qualifying is stored as qualifying_1 (the main session when there is no 'qualifying')
		q = `select distinct on (c.event_key, c.driver_id) c.event_key, split_part(c.event_key, '-', 2)::int, c.driver_id, coalesce(c.team_id, ''),
				c.gap_pct, null::int, 0, 0::float8,
				exists (select 1 from analysis.car_quali_pace p where p.output_id = c.output_id and p.event_key = c.event_key
					and p.session = c.session and p.team_id = c.team_id and p.class in ('wet', 'mixed'))
				and exists (select 1 from analysis.qualifying_segment_conditions_current q where q.event_key = c.event_key
					and q.session = c.session and q.segment = c.segment and q.condition = 'wet or mixed')
			from analysis.car_quali_drivers c join analysis.outputs o on o.id = c.output_id and o.current
			where c.session in ('qualifying', 'qualifying_1') and (c.in_main or c.event_key >= '2018') and c.event_key like $1::text || '-%' and c.driver_id is not null
			  and not (c.event_key = any($2)) order by c.event_key, c.driver_id, c.session`
	}
	var arg any = season
	if kind == "qualifying" {
		arg = strconv.Itoa(season)
	}
	rows, err := s.pool.Query(ctx, q, arg, sealed.Events())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[seatKey][]pacePoint{}
	for rows.Next() {
		var p pacePoint
		var d, t string
		if err := rows.Scan(&p.event, &p.round, &d, &t, &p.gap, &p.wetLaps, &p.laps, &p.m2, &p.wet); err != nil {
			return nil, err
		}
		out[seatKey{d, t}] = append(out[seatKey{d, t}], p)
	}
	return out, rows.Err()
}

func median(v []float64) float64 {
	x := append([]float64(nil), v...)
	sort.Float64s(x)
	n := len(x)
	if n == 0 {
		return math.NaN()
	}
	if n%2 == 1 {
		return x[n/2]
	}
	return (x[n/2-1] + x[n/2]) / 2
}

// seatPace: a seat's season median (at least minSessions) or its value at one race, with the standard error of a season
// median (1.2533 x SD / sqrt(n)).
func seatPace(points []pacePoint, round *int) (val, se float64, n int, ok bool) {
	if round != nil {
		for _, p := range points {
			if p.round == *round {
				return p.gap, 0, 1, true
			}
		}
		return 0, 0, 0, false
	}
	if len(points) < minSessions {
		return 0, 0, len(points), false
	}
	g := make([]float64, len(points))
	mean := 0.0
	for i, p := range points {
		g[i] = p.gap
		mean += p.gap
	}
	mean /= float64(len(g))
	ss := 0.0
	for _, x := range g {
		ss += (x - mean) * (x - mean)
	}
	sd := math.Sqrt(ss / float64(len(g)-1))
	return median(g), 1.2533 * sd / math.Sqrt(float64(len(g))), len(g), true
}

// rankAmong: 1 + the entries quicker than v.
func rankAmong(entries []float64, v float64) int {
	r := 1
	for _, e := range entries {
		if e < v {
			r++
		}
	}
	return r
}

type seasonPeople struct {
	names   map[string]string
	team    map[string]TeamRef // driver -> team of most starts
	teams   map[string]string  // team id -> name
	code    map[string]string
	number  map[string]string
	starts  map[string]int
	order   []string // drivers by first appearance
	engines map[string]string
}

// people: a season's drivers (Grand Prix entries) with their main team, and the teams' names and engines.
func (s *Store) people(ctx context.Context, season int) (*seasonPeople, error) {
	p := &seasonPeople{names: map[string]string{}, team: map[string]TeamRef{}, teams: map[string]string{}, code: map[string]string{},
		number: map[string]string{}, starts: map[string]int{}, engines: map[string]string{}}
	rows, err := s.pool.Query(ctx, `select driver_id, coalesce(driver_given_name, '') || ' ' || coalesce(driver_family_name, ''), driver_code, car_number,
			constructor_id, coalesce(constructor_name, constructor_id), count(*)
		from analysis.event_results_current where season = $1 and session = 'race' and driver_id is not null and constructor_id is not null
		  and not (event_key = any($2))
		group by 1, 2, 3, 4, 5, 6 order by min(event_key), count(*) desc`, season, sealed.Events())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	best := map[string]int{}
	for rows.Next() {
		var d, name, tid, tname string
		var code, number *string
		var n int
		if err := rows.Scan(&d, &name, &code, &number, &tid, &tname, &n); err != nil {
			return nil, err
		}
		if _, ok := p.names[d]; !ok {
			p.order = append(p.order, d)
		}
		p.names[d] = name
		if code != nil {
			p.code[d] = *code
		}
		if number != nil {
			p.number[d] = *number
		}
		p.teams[tid] = tname
		p.starts[d] += n
		if n > best[d] {
			best[d] = n
			p.team[d] = TeamRef{ID: tid, Name: tname}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	erows, err := s.pool.Query(ctx, `with last as (select max(event_key) e from analysis.group_standings_current where grouping = 'engine_builder' and season = $1
			and not (event_key = any($2)))
		select m->>'id', g.group_name from analysis.group_standings_current g join last on g.event_key = last.e
		cross join lateral jsonb_array_elements(g.members) m where g.grouping = 'engine_builder'`, season, sealed.Events())
	if err != nil {
		return nil, err
	}
	defer erows.Close()
	for erows.Next() {
		var t, e string
		if err := erows.Scan(&t, &e); err != nil {
			return nil, err
		}
		p.engines[t] = e
	}
	return p, erows.Err()
}

func (p *seasonPeople) ref(d string) DriverRef {
	if n, ok := p.names[d]; ok && n != " " {
		return DriverRef{ID: d, Name: n}
	}
	return DriverRef{ID: d, Name: d}
}

func (p *seasonPeople) engine(t string) *string {
	if e, ok := p.engines[t]; ok {
		return &e
	}
	return nil
}

func (p *seasonPeople) who(d string, season int) SwapWho {
	w := SwapWho{Driver: p.ref(d), Season: season}
	if t, ok := p.team[d]; ok {
		w.Team = &t
	}
	return w
}

// ---- the season's pickers ----------------------------------------------------------------

func (s *Store) SwapSeason(ctx context.Context, season int) (SwapSeasonResponse, error) {
	out := SwapSeasonResponse{Season: season, Seasons: []int{}, Drivers: []SwapDriver{}, Cars: []SwapCar{}}
	f, err := s.loadSwapFit(ctx, season, nil)
	if err != nil {
		return out, err
	}
	out.AsOf = f.asOf
	rows, err := s.pool.Query(ctx, `select season from analysis.season_skill_fits_current order by season`)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var y int
		if err := rows.Scan(&y); err != nil {
			rows.Close()
			return out, err
		}
		out.Seasons = append(out.Seasons, y)
	}
	rows.Close()
	if out.Seasons, err = s.openSeasons(ctx, out.Seasons); err != nil {
		return out, err
	}
	p, err := s.people(ctx, season)
	if err != nil {
		return out, err
	}
	if len(p.order) == 0 {
		return out, notFound("no Grand Prix entries in %d", season)
	}
	for _, d := range p.order {
		x := SwapDriver{Driver: p.ref(d), Team: p.team[d], Starts: p.starts[d]}
		if c, ok := p.code[d]; ok {
			x.Code = &c
		}
		if n, ok := p.number[d]; ok {
			x.Number = &n
		}
		_, x.RaceSkill = f.skill["race"][dseason{d, season}]
		_, x.QualiSkill = f.skill["qualifying"][dseason{d, season}]
		out.Drivers = append(out.Drivers, x)
	}
	cars, basis, err := s.cars(ctx, season, p)
	if err != nil {
		return out, err
	}
	out.Cars, out.OrderBasis = cars, basis
	// drivers in the cars' order (quickest car first), each car's seats in order
	at := map[string]int{}
	for i, c := range cars {
		for j, st := range c.Seats {
			if _, ok := at[st.Driver.ID]; !ok && c.Team.ID == p.team[st.Driver.ID].ID {
				at[st.Driver.ID] = i*100 + j
			}
		}
	}
	sort.SliceStable(out.Drivers, func(i, j int) bool { return at[out.Drivers[i].Driver.ID] < at[out.Drivers[j].Driver.ID] })
	return out, nil
}

// fewestPoints: every car and driver of a season and its place in the order of the points scored in the car, the fewest first,
// sprints included; of equal points the worse finishes in Grands Prix first. The analysis service has the same order (swap/job.rs).
func (s *Store) fewestPoints(ctx context.Context, season int) (map[seatKey]int, error) {
	rows, err := s.pool.Query(ctx, `select driver_id, constructor_id from analysis.event_results_current
		where season = $1 and driver_id is not null and constructor_id is not null and not (event_key = any($2)) group by 1, 2
		order by sum(coalesce(points, 0)), array_append(array_agg(position order by position) filter (where session = 'race' and position is not null), 99) desc, 1`,
		season, sealed.Events())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[seatKey]int{}
	for rows.Next() {
		var k seatKey
		if err := rows.Scan(&k.driver, &k.team); err != nil {
			return nil, err
		}
		out[k] = len(out)
	}
	return out, rows.Err()
}

// orderSeats: the driver a swap replaces by default first: the most measured races, then qualifyings, then the fewest points.
// Somebody who never started a race in the car comes last.
func orderSeats(seats []SwapSeat, team string, points map[seatKey]int) {
	place := func(s SwapSeat) int {
		if p, ok := points[seatKey{s.Driver.ID, team}]; ok {
			return p
		}
		return len(points)
	}
	slices.SortStableFunc(seats, func(a, b SwapSeat) int {
		return cmp.Or(cmp.Compare(b.RaceSessions, a.RaceSessions), cmp.Compare(b.QualiSessions, a.QualiSessions),
			cmp.Compare(place(a), place(b)), cmp.Compare(a.Driver.ID, b.Driver.ID))
	})
}

// cars: the season's cars, the quickest first (by their best seat's measured pace), each with its seats (orderSeats).
func (s *Store) cars(ctx context.Context, season int, p *seasonPeople) ([]SwapCar, string, error) {
	race, err := s.measuredPace(ctx, "race", season)
	if err != nil {
		return nil, "", err
	}
	quali, err := s.measuredPace(ctx, "qualifying", season)
	if err != nil {
		return nil, "", err
	}
	points, err := s.fewestPoints(ctx, season)
	if err != nil {
		return nil, "", err
	}
	seats := map[string][]SwapSeat{}
	pace := map[string]float64{}
	seen := map[seatKey]bool{}
	add := func(k seatKey) {
		if seen[k] || k.team == "" {
			return
		}
		seen[k] = true
		seats[k.team] = append(seats[k.team], SwapSeat{Driver: p.ref(k.driver), RaceSessions: len(race[k]), QualiSessions: len(quali[k])})
	}
	for k := range race {
		add(k)
	}
	for k := range quali {
		add(k)
	}
	// drivers with no measured session still have a seat in their own car
	for _, d := range p.order {
		add(seatKey{d, p.team[d].ID})
	}
	for t, ss := range seats {
		orderSeats(ss, t, points)
		best := math.Inf(1)
		for _, x := range ss {
			for _, src := range []map[seatKey][]pacePoint{race, quali} {
				if v, _, _, ok := seatPace(src[seatKey{x.Driver.ID, t}], nil); ok && v < best {
					best = v
				}
			}
		}
		pace[t] = best
	}
	out := []SwapCar{}
	for t, ss := range seats {
		name := p.teams[t]
		if name == "" {
			name = t
		}
		out = append(out, SwapCar{Team: TeamRef{ID: t, Name: name}, Engine: p.engine(t), Seats: ss})
	}
	// the order of the season's published figure, driver-removed first (the latest race's season table, every event)
	place := map[string]int{}
	var basis string
	rows, err := s.pool.Query(ctx, `with m as (
			select measure, max(as_of_event) e from analysis.measure_season_current where season = $1 and view = 'all events'
			  and measure in ('6 combined car-only pace', '3 car-only race pace', '4 car-only qualifying pace', '5 combined team pace',
			                  '1 team race pace', '2 team qualifying pace') group by measure)
		select t.measure, t.team_id from analysis.measure_season_current t join m on m.measure = t.measure and m.e = t.as_of_event
		where t.season = $1 and t.view = 'all events' and t.median_pct is not null
		order by array_position(array['6 combined car-only pace', '3 car-only race pace', '4 car-only qualifying pace',
		                              '5 combined team pace', '1 team race pace', '2 team qualifying pace'], t.measure), t.median_pct`, season)
	if err != nil {
		return nil, "", err
	}
	for rows.Next() {
		var m, t string
		if err := rows.Scan(&m, &t); err != nil {
			rows.Close()
			return nil, "", err
		}
		if basis == "" {
			basis = m
		}
		if m == basis {
			place[t] = len(place) + 1
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	for i := range out {
		if p, ok := place[out[i].Team.ID]; ok {
			out[i].Place = some(p)
		}
	}
	// ranked cars in the published order, then the rest by their quicker driver's measured pace
	sort.SliceStable(out, func(i, j int) bool {
		pi, oki := place[out[i].Team.ID]
		pj, okj := place[out[j].Team.ID]
		if oki != okj {
			return oki
		}
		if oki && pi != pj {
			return pi < pj
		}
		if pace[out[i].Team.ID] != pace[out[j].Team.ID] {
			return pace[out[i].Team.ID] < pace[out[j].Team.ID]
		}
		return out[i].Team.Name < out[j].Team.Name
	})
	return out, basis, nil
}

// ---- one swap ----------------------------------------------------------------------------

// Swap: driver x of season xs in car of season season, replacing replacing (one race when round is set).
func (s *Store) Swap(ctx context.Context, x string, xs int, car string, season int, replacing string, round *int) (SwapResponse, error) {
	out := SwapResponse{Season: season, Round: round, Brings: []Trait{}, Replaced: []Trait{}, Chain: []ChainStep{}}
	f, err := s.loadSwapFit(ctx, season, &dseason{x, xs})
	if err != nil {
		return out, err
	}
	out.AsOf = f.asOf
	p, err := s.people(ctx, season)
	if err != nil {
		return out, err
	}
	px := p
	if xs != season {
		if px, err = s.people(ctx, xs); err != nil {
			return out, err
		}
	}
	if _, ok := px.names[x]; !ok {
		return out, notFound("%s did not race in %d", x, xs)
	}
	name, ok := p.teams[car]
	if !ok {
		return out, notFound("no car %s in %d", car, season)
	}
	cars, _, err := s.cars(ctx, season, p)
	if err != nil {
		return out, err
	}
	var seats []SwapSeat
	for _, c := range cars {
		if c.Team.ID == car {
			seats = c.Seats
		}
	}
	if replacing == "" && len(seats) > 0 {
		replacing = seats[0].Driver.ID
	}
	inCar := false
	for _, st := range seats {
		inCar = inCar || st.Driver.ID == replacing
	}
	if !inCar {
		return out, notFound("%s did not drive the %s in %d", replacing, name, season)
	}
	out.Driver, out.Car, out.Engine, out.Replacing = px.who(x, xs), TeamRef{ID: car, Name: name}, p.engine(car), p.ref(replacing)
	st, err := s.starts(ctx, season)
	if err != nil {
		return out, err
	}
	// a straight exchange needs both seats: at one race, the replaced driver started it in the car and X in his own
	if t, ok := ownCar(p, st, x, round); ok && xs == season && x != replacing && (round == nil || slices.Contains(st[seatKey{replacing, car}], *round)) {
		out.Exchange = &SwapExchange{Driver: p.ref(replacing), Team: t}
	}
	for _, kind := range []string{"race", "qualifying"} {
		sp, err := s.swapPace(ctx, f, kind, x, xs, px, st, car, season, replacing, round)
		if err != nil {
			return out, err
		}
		if kind == "race" {
			out.Race = sp
		} else {
			out.Qualifying = sp
		}
	}
	fx := f
	if xs != season {
		if fx, err = s.loadSwapFit(ctx, xs, nil); err != nil {
			return out, err
		}
	}
	if out.Brings, err = s.traits(ctx, fx, x, xs); err != nil {
		return out, err
	}
	if out.Replaced, err = s.traits(ctx, f, replacing, season); err != nil {
		return out, err
	}
	if out.Chain, err = s.chain(ctx, f, "race", false, dseason{x, xs}, dseason{replacing, season}); err != nil {
		return out, err
	}
	return out, nil
}

func some[T any](v T) *T { return &v }

func reason(why string) *string { return &why }

func (s *Store) swapPace(ctx context.Context, f *fullFit, kind, x string, xs int, px *seasonPeople, st map[seatKey][]int, car string, season int, d string, round *int) (SwapPace, error) {
	out := SwapPace{GridPct: []float64{}}
	if kind == "race" && season < firstRacePaceSeason {
		out.Reason = reason("Race pace is measured from 2018.")
		return out, nil
	}
	sx, okx := f.skill[kind][dseason{x, xs}]
	sd, okd := f.skill[kind][dseason{d, season}]
	if !okx || !okd {
		who := px.ref(x).Name
		if okx {
			p, err := s.people(ctx, season)
			if err != nil {
				return out, err
			}
			who = p.ref(d).Name
		}
		out.Reason = reason("No " + kindWord(kind) + " skill for " + who + ": no teammate comparison that season.")
		return out, nil
	}
	measured, err := s.measuredPace(ctx, kind, season)
	if err != nil {
		return out, err
	}
	nz, err := s.noise(ctx, f, season)
	if err != nil {
		return out, err
	}
	same := x == d && xs == season
	// X in the car: the car's pace with its drivers taken out + X's skill, over the replaced driver's races in it (or the one
	// race); the replaced driver himself keeps his measured pace
	var cp carPaceResult
	var ok bool
	if same {
		v, se, n, okm := seatPace(measured[seatKey{d, car}], round)
		cp, ok = carPaceResult{value: v, spread: se * se, coef: map[int]float64{}, races: n}, okm
	} else {
		cp, ok = carPace(carRaces(f, nz, kind, season, measured, car), st[seatKey{d, car}], round, f, kind, x, xs)
	}
	if !ok {
		if round != nil && !slices.Contains(st[seatKey{d, car}], *round) {
			out.Reason = reason("The replaced driver did not start this race in this car.")
		} else if round != nil {
			out.Reason = reason("The car's " + kindWord(kind) + " pace was not measured at this race.")
		} else {
			out.Reason = reason("Fewer than 3 of the replaced driver's races in this car have a measured " + kindWord(kind) + " pace.")
		}
		return out, nil
	}
	base := cp.value
	if !same {
		base -= sx.over(cp.rounds)
		if wx, okw := f.wetOf(kind, dseason{x, xs}); okw && cp.share > 0 {
			base -= cp.share * wx.over(cp.rounds)
		}
	}
	out.BasePct, out.Sessions = &base, cp.races
	// the skill difference with the replaced driver over the same races (one wet race: the wet adjustments by the car's wet share there)
	dcoef := map[int]float64{sx.idx: 1}
	dcoef[sd.idx] -= 1
	delta := sx.over(cp.rounds) - sd.over(cp.rounds)
	if round != nil && cp.share > 0 {
		out.WetShare = some(cp.share)
		wx, okwx := f.wetOf(kind, dseason{x, xs})
		wd, okwd := f.wetOf(kind, dseason{d, season})
		if okwx && okwd {
			delta += cp.share * (wx.over(cp.rounds) - wd.over(cp.rounds))
			dcoef[wx.idx] += cp.share
			dcoef[wd.idx] -= cp.share
		}
	}
	if same {
		dcoef, delta = map[int]float64{}, 0
	}
	dv, err := s.combVar(ctx, f, kind, dcoef)
	if err != nil {
		return out, err
	}
	pv, err := s.combVar(ctx, f, kind, cp.coef)
	if err != nil {
		return out, err
	}
	mates := same
	if !same && xs == season {
		if mates, err = s.linked(ctx, f, kind, x, d, season); err != nil {
			return out, err
		}
	}
	dsd := math.Sqrt(dv)
	out.Teammates = mates
	out.DeltaPct, out.DeltaLoPct, out.DeltaHiPct = some(delta), some(delta-z80*dsd), some(delta+z80*dsd)
	total := math.Sqrt(pv + cp.spread)
	pace := cp.value
	out.PacePct, out.PaceLoPct, out.PaceHiPct = some(pace), some(pace-z80*total), some(pace+z80*total)
	// the grid: every other seat's own measured pace. D leaves this car. Within one season X leaves his own car and D takes it
	// (a straight exchange); X from another season is another driver-season, and his own seat that season stays.
	grid := []float64{}
	for k, pts := range measured {
		if (k.driver == x && xs == season) || (k.driver == d && k.team == car) {
			continue
		}
		if v, _, _, ok := seatPace(pts, round); ok {
			grid = append(grid, v)
		}
	}
	if t, ok := ownCar(px, st, x, round); ok && xs == season && !same {
		if v, ok := exchanged(f, nz, measured, st, kind, x, d, t.ID, season, round); ok {
			out.ExchangePct, out.ExchangeRank = some(v), some(rankAmong(append(append([]float64(nil), grid...), pace), v))
			grid = append(grid, v)
		}
	}
	sort.Float64s(grid)
	out.Field, out.SDPct, out.GridPct = len(grid)+1, some(total), grid
	out.Rank, out.RankBest, out.RankWorst = some(rankAmong(grid, pace)), some(rankAmong(grid, *out.PaceLoPct)), some(rankAmong(grid, *out.PaceHiPct))
	out.Available = true
	// X in his own car that season (his main team; at one race of the same season, the car he started it in), measured
	t, ok := px.team[x]
	if xs == season && round != nil {
		t, ok = ownCar(px, st, x, round)
	}
	if ok {
		own := measured
		if xs != season {
			if own, err = s.measuredPace(ctx, kind, xs); err != nil {
				return out, err
			}
		}
		if v, ose, _, ok := seatPace(own[seatKey{x, t.ID}], roundIf(xs == season, round)); ok {
			g := []float64{}
			for k, pts := range own {
				if k == (seatKey{x, t.ID}) {
					continue
				}
				if w, _, _, ok := seatPace(pts, roundIf(xs == season, round)); ok {
					g = append(g, w)
				}
			}
			sort.Float64s(g)
			out.Own = &SwapOwn{Team: t, Season: xs, PacePct: v, SEPct: ose, Rank: rankAmong(g, v), Field: len(g) + 1, GridPct: g}
		}
	}
	return out, nil
}

// exchanged: the replaced driver d in X's own car (team) of the same season, over X's races in it: the car's pace with its
// drivers taken out + d's skill.
func exchanged(f *fullFit, nz noiseSet, measured map[seatKey][]pacePoint, st map[seatKey][]int, kind, x, d, team string, season int, round *int) (float64, bool) {
	cp, ok := carPace(carRaces(f, nz, kind, season, measured, team), st[seatKey{x, team}], round, f, kind, d, season)
	return cp.value, ok
}

// ownCar: a driver's own car in the season: his main car (most starts), or at one race the car he started it in.
func ownCar(p *seasonPeople, st map[seatKey][]int, x string, round *int) (TeamRef, bool) {
	if round == nil {
		t, ok := p.team[x]
		return t, ok
	}
	for k, rs := range st {
		if k.driver == x && slices.Contains(rs, *round) {
			return TeamRef{ID: k.team, Name: p.teams[k.team]}, true
		}
	}
	return TeamRef{}, false
}

// roundIf: the round when comparing within the same season (one race), else the whole season.
func roundIf(cond bool, round *int) *int {
	if cond {
		return round
	}
	return nil
}

func kindWord(kind string) string {
	if kind == "race" {
		return "race"
	}
	return "qualifying"
}

// ---- every driver in every car ---------------------------------------------------------------

// SwapMatrix: every driver of the season in every car of the season; with a visitor (a driver-season from another season),
// his row first: him in each car in place of its lead driver, who sits out.
func (s *Store) SwapMatrix(ctx context.Context, season int, round *int, visitor string, from int) (SwapMatrixResponse, error) {
	out := SwapMatrixResponse{Season: season, Round: round, Cars: []SwapMatrixCar{}, Rows: []SwapMatrixRow{}}
	if from == season {
		visitor = ""
	}
	f, err := s.loadSwapFit(ctx, season, &dseason{visitor, from})
	if err != nil {
		return out, err
	}
	out.AsOf = f.asOf
	p, err := s.people(ctx, season)
	if err != nil {
		return out, err
	}
	cars, _, err := s.cars(ctx, season, p)
	if err != nil {
		return out, err
	}
	measured := map[string]map[seatKey][]pacePoint{}
	for _, kind := range []string{"race", "qualifying"} {
		if measured[kind], err = s.measuredPace(ctx, kind, season); err != nil {
			return out, err
		}
	}
	// the drivers: everyone with a measured seat (race or qualifying) that season
	type pace struct {
		v  float64
		ok bool
	}
	seatOf := func(kind string, k seatKey) pace {
		v, _, _, ok := seatPace(measured[kind][k], round)
		return pace{v, ok}
	}
	// in the cars' order (quickest first), each car's drivers as its seats are ordered
	drivers := []string{}
	for _, c := range cars {
		for _, st := range c.Seats {
			d := st.Driver.ID
			own := seatKey{d, p.team[d].ID}
			if p.team[d].ID == c.Team.ID && (seatOf("race", own).ok || seatOf("qualifying", own).ok) {
				drivers = append(drivers, d)
			}
		}
	}
	// the driver a swap replaces: the first seat with pace measured (at the race, in one-race mode)
	for _, c := range cars {
		if len(c.Seats) == 0 {
			continue
		}
		lead := c.Seats[0].Driver
		for _, st := range c.Seats {
			k := seatKey{st.Driver.ID, c.Team.ID}
			if seatOf("race", k).ok || seatOf("qualifying", k).ok {
				lead = st.Driver
				break
			}
		}
		out.Cars = append(out.Cars, SwapMatrixCar{Team: c.Team, Engine: c.Engine, Lead: lead})
	}
	nz, err := s.noise(ctx, f, season)
	if err != nil {
		return out, err
	}
	st, err := s.starts(ctx, season)
	if err != nil {
		return out, err
	}
	carsOf := map[string]map[string]map[int]carRace{"race": {}, "qualifying": {}}
	for _, kind := range []string{"race", "qualifying"} {
		for _, c := range out.Cars {
			carsOf[kind][c.Team.ID] = carRaces(f, nz, kind, season, measured[kind], c.Team.ID)
		}
	}
	fields := map[string]int{}
	for _, kind := range []string{"race", "qualifying"} {
		for k := range measured[kind] {
			if seatOf(kind, k).ok {
				fields[kind]++
			}
		}
	}
	out.RaceField, out.QualiField = fields["race"], fields["qualifying"]
	for _, x := range drivers {
		row := SwapMatrixRow{Driver: p.ref(x), Team: p.team[x], Season: season, Cells: []SwapCell{}}
		for _, c := range out.Cars {
			cell := SwapCell{Own: c.Team.ID == p.team[x].ID}
			for _, kind := range []string{"race", "qualifying"} {
				var val float64
				var ok bool
				if cell.Own {
					pc := seatOf(kind, seatKey{x, c.Team.ID})
					val, ok = pc.v, pc.ok
				} else {
					// the car's pace with its drivers taken out + his skill, over the lead driver's races in it
					cp, okc := carPace(carsOf[kind][c.Team.ID], st[seatKey{c.Lead.ID, c.Team.ID}], round, f, kind, x, season)
					val, ok = cp.value, okc
				}
				if !ok {
					continue
				}
				grid := []float64{}
				for k := range measured[kind] {
					if k.driver == x || (!cell.Own && k.driver == c.Lead.ID && k.team == c.Team.ID) {
						continue
					}
					if pc := seatOf(kind, k); pc.ok {
						grid = append(grid, pc.v)
					}
				}
				// a straight exchange: the lead driver takes X's car
				if !cell.Own && c.Lead.ID != x {
					if cp, ok := carPace(carsOf[kind][p.team[x].ID], st[seatKey{x, p.team[x].ID}], round, f, kind, c.Lead.ID, season); ok {
						v := cp.value
						grid = append(grid, v)
					}
				}
				r := rankAmong(grid, val)
				if kind == "race" {
					cell.RacePct, cell.RaceRank = some(val), &r
				} else {
					cell.QualiPct, cell.QualiRank = some(val), &r
				}
			}
			row.Cells = append(row.Cells, cell)
		}
		out.Rows = append(out.Rows, row)
	}
	if len(out.Rows) == 0 {
		return out, notFound("no measured driver pace in %d", season)
	}
	if visitor == "" {
		return out, nil
	}
	px, err := s.people(ctx, from)
	if err != nil {
		return out, err
	}
	if _, ok := px.names[visitor]; !ok {
		return out, notFound("%s did not race in %d", visitor, from)
	}
	row := SwapMatrixRow{Driver: px.ref(visitor), Team: px.team[visitor], Season: from, Visitor: true, Cells: []SwapCell{}}
	for _, c := range out.Cars {
		cell := SwapCell{}
		for _, kind := range []string{"race", "qualifying"} {
			cp, ok := carPace(carsOf[kind][c.Team.ID], st[seatKey{c.Lead.ID, c.Team.ID}], round, f, kind, visitor, from)
			if !ok {
				continue
			}
			// the rest of the grid keeps its measured pace; the car's lead driver sits out
			grid := []float64{}
			for k := range measured[kind] {
				if k.driver == c.Lead.ID && k.team == c.Team.ID {
					continue
				}
				if pc := seatOf(kind, k); pc.ok {
					grid = append(grid, pc.v)
				}
			}
			r := rankAmong(grid, cp.value)
			if kind == "race" {
				cell.RacePct, cell.RaceRank = some(cp.value), &r
			} else {
				cell.QualiPct, cell.QualiRank = some(cp.value), &r
			}
		}
		row.Cells = append(row.Cells, cell)
	}
	out.Rows = append([]SwapMatrixRow{row}, out.Rows...)
	return out, nil
}

// ---- two driver-seasons compared -------------------------------------------------------------

func (s *Store) DriverCompare(ctx context.Context, a string, as int, b string, bs int) (DriverCompareResponse, error) {
	out := DriverCompareResponse{ATraits: []Trait{}, BTraits: []Trait{}}
	f, err := s.loadFit(ctx, nil) // every season: the route passes through others
	if err != nil {
		return out, err
	}
	out.AsOf = f.asOf
	pa, err := s.people(ctx, as)
	if err != nil {
		return out, err
	}
	pb := pa
	if bs != as {
		if pb, err = s.people(ctx, bs); err != nil {
			return out, err
		}
	}
	if _, ok := pa.names[a]; !ok {
		return out, notFound("%s did not race in %d", a, as)
	}
	if _, ok := pb.names[b]; !ok {
		return out, notFound("%s did not race in %d", b, bs)
	}
	out.A, out.B = pa.who(a, as), pb.who(b, bs)
	for _, kind := range []string{"race", "qualifying"} {
		g := CompareGap{LapS: gapLapS}
		ka, oka := f.skill[kind][dseason{a, as}]
		kb, okb := f.skill[kind][dseason{b, bs}]
		switch {
		case !oka || !okb:
			who := out.A.Driver.Name
			if oka {
				who = out.B.Driver.Name
			}
			g.Reason = reason("No " + kindWord(kind) + " skill for " + who + ": no teammate comparison that season.")
		default:
			same := a == b && as == bs
			// both as far from the average driver as in their own season, in % of a lap of the later one
			fa, fb := f.in(kind, as, max(as, bs)), f.in(kind, bs, max(as, bs))
			coef := map[int]float64{}
			if !same {
				coef = map[int]float64{ka.idx: fa, kb.idx: -fb}
			}
			v, err := s.combVar(ctx, f, kind, coef)
			if err != nil {
				return out, err
			}
			mates := same
			if !same && as == bs {
				if mates, err = s.linked(ctx, f, kind, a, b, as); err != nil {
					return out, err
				}
			}
			sd := math.Sqrt(v)
			gap := fa*ka.mean - fb*kb.mean
			g = CompareGap{Available: true, GapPct: &gap, LoPct: some(gap - z80*sd), HiPct: some(gap + z80*sd), GapS: some(gap / 100 * gapLapS), LapS: gapLapS, Teammates: mates}
		}
		route, err := s.compareRoute(ctx, f, kind, dseason{a, as}, dseason{b, bs})
		if err != nil {
			return out, err
		}
		// without a link each driver would only be compared with the average of their own season
		if g.Available && len(route.Legs) == 0 && !(a == b && as == bs) {
			g = CompareGap{LapS: gapLapS, Reason: reason("No teammates link " + out.A.Driver.Name + " to " + out.B.Driver.Name + ", so they cannot be compared.")}
		}
		if kind == "race" {
			out.Race, out.RaceRoute = g, route
		} else {
			out.Qualifying, out.QualifyingRoute = g, route
		}
	}
	if out.ATraits, err = s.traits(ctx, f, a, as); err != nil {
		return out, err
	}
	if out.BTraits, err = s.traits(ctx, f, b, bs); err != nil {
		return out, err
	}
	if out.ARecord, err = s.compareRecord(ctx, a, as, f.asOf); err != nil {
		return out, err
	}
	if out.BRecord, err = s.compareRecord(ctx, b, bs, f.asOf); err != nil {
		return out, err
	}
	return out, nil
}

// chain: the shortest path of one kind's teammate pairings and a driver's own seasons from one driver-season to another; of
// equally short ones, the one with the most comparisons. A driver's own seasons are walked one by one, or (jump) in one step from
// any to any.
func (s *Store) chain(ctx context.Context, f *fullFit, kind string, jump bool, from, to dseason) ([]ChainStep, error) {
	type edge struct {
		to   dseason
		link string
		n    int
	}
	adj := map[dseason][]edge{}
	careers := map[string][]int{}
	rows, err := s.pool.Query(ctx, `select season, driver_a, driver_b, comparisons from analysis.full_skill_links where output_id = $1 and kind = $2
		and ($3 = 0 or season <= $3) order by season, driver_a, driver_b`, f.out, kind, f.through)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var y, n int
		var a, b string
		if err := rows.Scan(&y, &a, &b, &n); err != nil {
			rows.Close()
			return nil, err
		}
		x, z := dseason{a, y}, dseason{b, y}
		adj[x] = append(adj[x], edge{z, "teammates", n})
		adj[z] = append(adj[z], edge{x, "teammates", n})
		careers[a] = append(careers[a], y)
		careers[b] = append(careers[b], y)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// a season compared with a teammate only in the other session
	for k := range f.skill[kind] {
		careers[k.driver] = append(careers[k.driver], k.season)
	}
	for d, ys := range careers {
		sort.Ints(ys)
		ys = uniqSorted(ys)
		for i := range ys {
			for j := i + 1; j < len(ys) && (jump || j == i+1); j++ {
				x, z := dseason{d, ys[i]}, dseason{d, ys[j]}
				adj[x] = append(adj[x], edge{z, "same driver", 0})
				adj[z] = append(adj[z], edge{x, "same driver", 0})
			}
		}
	}
	for k := range adj {
		e := adj[k]
		sort.SliceStable(e, func(i, j int) bool {
			if e[i].to.season != e[j].to.season {
				return e[i].to.season < e[j].to.season
			}
			return e[i].to.driver < e[j].to.driver
		})
	}
	if _, ok := adj[from]; !ok {
		return []ChainStep{}, nil
	}
	prev := map[dseason]edge{}
	steps, total := map[dseason]int{from: 0}, map[dseason]int{} // steps from the start, and the comparisons on the way
	queue := []dseason{from}
	for len(queue) > 0 && queue[0] != to {
		cur := queue[0]
		queue = queue[1:]
		for _, e := range adj[cur] {
			known, seen := steps[e.to]
			if !seen {
				queue = append(queue, e.to)
			}
			// a step of the search is complete before the next begins, so the totals of cur's step are final here
			if n := total[cur] + e.n; !seen || (known == steps[cur]+1 && n > total[e.to]) {
				steps[e.to], total[e.to], prev[e.to] = steps[cur]+1, n, edge{cur, e.link, e.n}
			}
		}
	}
	if _, ok := steps[to]; !ok {
		return []ChainStep{}, nil
	}
	path := []ChainStep{}
	for cur := to; ; {
		st := ChainStep{Driver: DriverRef{ID: cur.driver}, Season: cur.season}
		if e, ok := prev[cur]; ok {
			st.Link, st.Comparisons = e.link, e.n
			path = append(path, st)
			cur = e.to
			continue
		}
		path = append(path, st)
		break
	}
	// walked back from the end: reversed, each step's link is how it joins the step before it
	for i, j := 0, len(path)-1; i < j; i, j = i+1, j-1 {
		path[i], path[j] = path[j], path[i]
	}
	// names and teams
	ids := []string{}
	for _, st := range path {
		ids = append(ids, st.Driver.ID)
	}
	names, err := s.driverNames(ctx, ids)
	if err != nil {
		return nil, err
	}
	for i := range path {
		path[i].Driver = driver(names, path[i].Driver.ID)
		var tid, tname string
		err := s.pool.QueryRow(ctx, `select constructor_id, coalesce(constructor_name, constructor_id) from analysis.event_results_current
			where season = $1 and driver_id = $2 and session = 'race' and constructor_id is not null
			group by 1, 2 order by count(*) desc, 1 limit 1`, path[i].Season, path[i].Driver.ID).Scan(&tid, &tname)
		if err == nil {
			path[i].Team = &TeamRef{ID: tid, Name: tname}
		}
	}
	return path, nil
}

func uniqSorted(v []int) []int {
	out := v[:0]
	for i, x := range v {
		if i == 0 || x != v[i-1] {
			out = append(out, x)
		}
	}
	return out
}
