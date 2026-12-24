package analysis

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"sort"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// The driver-swap replay's inputs for one season (docs: the predictor reads this file, never the database): every race's
// seats as they were, each car's pace with its drivers taken out (the swap's car figure, with its fallback where no driver
// of the car was measured), the full-data skills of the season's drivers (and any other driver-seasons asked for), their
// covariance, and a race-qualifying cross covariance per driver-season so the two kinds can be drawn together.
//
// A swapped seat at a race: X's pace = car raw + skill X (+ the car's wet share x X's wet adjustment); drawn once per
// simulated season from the joint parameter draw theta: raw(theta) = raw_pct + sum coef_i (theta_i - mean_i), plus the
// race-day noise (noise_var) per race. Every other seat keeps its measured gap. The no-swap baseline (X = D) uses the same
// car figure + D's skill, so it reproduces itself exactly.
//
// With a fit from before a weekend (SkillsBefore) every skill is the one known then, and from that weekend on a driver who changed
// cars does not count in the figure of the new one. The measured gaps of the seats are still those of the whole season: the result a
// simulated move is compared with, never an input of it.

const SwapInputsSchema = "driver-swap-inputs/1"

type SwapInputs struct {
	Schema      string                 `json:"schema"`
	Season      int                    `json:"season"`
	AsOf        string                 `json:"as_of_event"`
	Before      string                 `json:"before_event,omitempty"`
	FitOutput   int64                  `json:"fit_output"`
	Sources     map[string][]int64     `json:"sources"`
	Fingerprint string                 `json:"fingerprint"`
	Sealed      []string               `json:"sealed_excluded"`
	Spreads     SwapSpreads            `json:"spreads"`
	Params      map[string][]SwapP     `json:"params"`
	Cov         map[string][][]float64 `json:"cov"`
	Cross       []SwapCross            `json:"race_qualifying_cov"`
	Correlation SwapCorrelation        `json:"race_qualifying_correlation"`
	Races       []SwapRace             `json:"races"`
	CarSeasons  []SwapCarSeason        `json:"car_seasons"`
}

type SwapSpreads struct {
	C       float64 `json:"c"`
	Tau     float64 `json:"tau"`
	TauQDry float64 `json:"tau_q_dry"`
	TauQWet float64 `json:"tau_q_wet"`
}

// SwapP is one fit parameter; Pos is its row in Cov (the fit's own index is Idx, the key of every coef map).
type SwapP struct {
	Pos    int     `json:"pos"`
	Idx    int     `json:"idx"`
	Param  string  `json:"param"`
	Driver string  `json:"driver"`
	Season *int    `json:"season"`
	Mean   float64 `json:"mean_pct"`
	SD     float64 `json:"sd_pct"`
	N      int     `json:"comparisons"`
}

type SwapCross struct {
	Driver     string  `json:"driver"`
	Season     int     `json:"season"`
	RaceIdx    int     `json:"race_idx"`
	QualiIdx   int     `json:"qualifying_idx"`
	Cov        float64 `json:"cov"`
	Correlated float64 `json:"correlation"`
}

type SwapCorrelation struct {
	Rho           float64 `json:"rho"`
	Observed      float64 `json:"observed"`
	DriverSeasons int     `json:"teammate_pairs"`
	TauRace       float64 `json:"tau_race_pct"`
	TauQuali      float64 `json:"tau_qualifying_pct"`
	Method        string  `json:"method"`
}

type SwapRace struct {
	Round int          `json:"round"`
	Event string       `json:"event_key"`
	Seats []SwapSeatIn `json:"seats"`
	Cars  []SwapCarIn  `json:"cars"`
}

type SwapSeatIn struct {
	Driver     string        `json:"driver"`
	Team       string        `json:"team"`
	Started    bool          `json:"started"`
	Race       *SwapGapRace  `json:"race"`
	Qualifying *SwapGapQuali `json:"qualifying"`
}

type SwapGapRace struct {
	Gap      float64 `json:"gap_pct"`
	RangeVar float64 `json:"range_var"`
	WetLaps  *int    `json:"wet_laps"`
	Laps     int     `json:"laps"`
}

type SwapGapQuali struct {
	Gap float64 `json:"gap_pct"`
	Wet bool    `json:"wet_segment"`
}

type SwapCarIn struct {
	Team       string        `json:"team"`
	Race       SwapCarFigure `json:"race"`
	Qualifying SwapCarFigure `json:"qualifying"`
}

// SwapCarFigure: the car without its drivers at one race. Basis 'measured' (its drivers that race), 'season median' (no
// driver of the car measured there: the car's median over the season's measured races, Reason says why) or 'none'.
type SwapCarFigure struct {
	Basis    string          `json:"basis"`
	Raw      *float64        `json:"raw_pct"`
	WetShare float64         `json:"wet_share"`
	NoiseVar float64         `json:"noise_var"`
	Coef     map[int]float64 `json:"coef"`
	Reason   *string         `json:"reason"`
}

type SwapCarSeason struct {
	Team        string   `json:"team"`
	RaceMedian  *float64 `json:"race_median_pct"`
	RaceN       int      `json:"race_races"`
	QualiMedian *float64 `json:"qualifying_median_pct"`
	QualiN      int      `json:"qualifying_races"`
}

// DriverSeason names one driver-season (a cross-year swap's X).
type DriverSeason struct {
	Driver string
	Season int
}

// teammates are two drivers of one car in one season.
type teammates struct{ a, b dseason }

// SwapInputsFor builds the file for a season; extra adds other driver-seasons (cross-year swaps) to the parameters. before: the
// skills as known before a weekend of the season, nil for those of every comparison.
func (s *Store) SwapInputsFor(ctx context.Context, season int, extra []DriverSeason, before *SkillsBefore) (SwapInputs, error) {
	out := SwapInputs{Schema: SwapInputsSchema, Season: season, Sealed: sealed.Events, Sources: map[string][]int64{},
		Params: map[string][]SwapP{}, Cov: map[string][][]float64{}, Cross: []SwapCross{}, Races: []SwapRace{}, CarSeasons: []SwapCarSeason{}}
	var f *fullFit
	var pairs []teammates
	var nz noiseSet
	var err error
	if before != nil {
		if before.Season != season {
			return out, fmt.Errorf("the driver skills are those before %s, not of %d", before.Event, season)
		}
		if f, pairs, err = before.fit(); err != nil {
			return out, err
		}
		nz = noiseSet{before.Spreads.C, before.Spreads.Tau, before.Spreads.QDry, before.Spreads.QWet}
		if err := s.pool.QueryRow(ctx, `select max(event_key) from analysis.event_results_current where session = 'race' and event_key < $1`, before.Event).
			Scan(&f.asOf); err != nil {
			return out, err
		}
		out.Before = before.Event
	} else {
		if f, err = s.loadFit(ctx, nil); err != nil {
			return out, err
		}
		if nz, err = s.noise(ctx, f, season); err != nil {
			return out, err
		}
		if pairs, err = s.teammatePairs(ctx, f); err != nil {
			return out, err
		}
	}
	out.AsOf, out.FitOutput = f.asOf, f.out
	out.Spreads = SwapSpreads{nz.c, nz.tau, nz.qDry, nz.qWet}
	st, err := s.starts(ctx, season)
	if err != nil {
		return out, err
	}
	measured := map[string]map[seatKey][]pacePoint{}
	for _, kind := range []string{"race", "qualifying"} {
		if measured[kind], err = s.measuredPace(ctx, kind, season); err != nil {
			return out, err
		}
	}
	for name, q := range map[string]string{
		"race_pace":   `select distinct output_id from analysis.race_pace_drivers_current where season = $1 order by 1`,
		"car_quali":   `select distinct c.output_id from analysis.car_quali_drivers c join analysis.outputs o on o.id = c.output_id and o.current where c.event_key like $1::text || '-%' order by 1`,
		"results":     `select distinct output_id from analysis.event_results_current where season = $1 order by 1`,
		"segment_wet": `select distinct output_id from analysis.qualifying_segment_conditions_current where season = $1 order by 1`,
	} {
		var arg any = season
		if name == "car_quali" {
			arg = fmt.Sprint(season)
		}
		rows, err := s.pool.Query(ctx, q, arg)
		if err != nil {
			return out, err
		}
		ids := []int64{}
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return out, err
			}
			ids = append(ids, id)
		}
		rows.Close()
		out.Sources[name] = ids
	}
	if before == nil {
		out.Sources["skills_full"] = []int64{f.out}
	}

	// the parameters: every driver-season of the season, the extra driver-seasons, the wet adjustments of those drivers
	want := map[dseason]bool{}
	for _, m := range measured {
		for k := range m {
			want[dseason{k.driver, season}] = true
		}
	}
	for k := range st {
		want[dseason{k.driver, season}] = true
	}
	for _, e := range extra {
		want[dseason{e.Driver, e.Season}] = true
	}
	drivers := map[string]bool{}
	for d := range want {
		drivers[d.driver] = true
	}
	for _, kind := range []string{"race", "qualifying"} {
		ps := []SwapP{}
		for d, p := range f.skill[kind] {
			if want[d] {
				y := d.season
				ps = append(ps, SwapP{Idx: p.idx, Param: "skill", Driver: d.driver, Season: &y, Mean: p.mean, SD: p.sd, N: p.n})
			}
		}
		for d, p := range f.wet[kind] {
			if drivers[d] {
				ps = append(ps, SwapP{Idx: p.idx, Param: "wet", Driver: d, Mean: p.mean, SD: p.sd, N: p.n})
			}
		}
		sort.Slice(ps, func(i, j int) bool { return ps[i].Idx < ps[j].Idx })
		idx := make([]int, len(ps))
		for i := range ps {
			ps[i].Pos, idx[i] = i, ps[i].Idx
		}
		if err := s.loadCov(ctx, f, kind, idx); err != nil {
			return out, err
		}
		cov := make([][]float64, len(ps))
		for i, a := range idx {
			row := f.cov[kind][a]
			cov[i] = make([]float64, len(ps))
			for j, b := range idx {
				if b >= len(row) {
					return out, fmt.Errorf("driver-skill fit %d: no covariance of parameters %d and %d (%s)", f.out, a, b, kind)
				}
				cov[i][j] = row[b]
			}
		}
		out.Params[kind], out.Cov[kind] = ps, cov
	}

	// race and qualifying drawn together: the two fits are separate, so their cross covariance is approximated
	corr, err := s.raceQualiCorrelation(ctx, f, pairs)
	if err != nil {
		return out, err
	}
	out.Correlation = corr
	for _, p := range out.Params["race"] {
		if p.Param != "skill" {
			continue
		}
		q, ok := f.skill["qualifying"][dseason{p.Driver, *p.Season}]
		if !ok {
			continue
		}
		c := postCorrelation(p.SD, q.sd, corr)
		out.Cross = append(out.Cross, SwapCross{Driver: p.Driver, Season: *p.Season, RaceIdx: p.Idx, QualiIdx: q.idx, Cov: c * p.SD * q.sd, Correlated: c})
	}

	// races: seats and car figures
	teams := map[string]bool{}
	rounds := map[int]string{}
	for k, rs := range st {
		teams[k.team] = true
		for _, r := range rs {
			rounds[r] = fmt.Sprintf("%d-%02d", season, r)
		}
	}
	for _, m := range measured {
		for k, pts := range m {
			teams[k.team] = true
			for _, p := range pts {
				rounds[p.round] = p.event
			}
		}
	}
	cars := map[string]map[string]map[int]carRace{"race": {}, "qualifying": {}}
	seasonMed := map[string]map[string]*float64{"race": {}, "qualifying": {}}
	seasonN := map[string]map[string]int{"race": {}, "qualifying": {}}
	for _, kind := range []string{"race", "qualifying"} {
		ofCars := measured[kind]
		if before != nil {
			var round int
			if _, err := fmt.Sscanf(before.Event[5:], "%d", &round); err != nil {
				return out, err
			}
			ofCars = withoutMoved(ofCars, st, round)
		}
		for t := range teams {
			cars[kind][t] = carRaces(f, nz, kind, season, ofCars, t)
			vs := []float64{}
			for _, c := range cars[kind][t] {
				vs = append(vs, c.raw)
			}
			seasonN[kind][t] = len(vs)
			if len(vs) >= minSessions {
				m := median(vs)
				seasonMed[kind][t] = &m
			}
		}
	}
	teamList := make([]string, 0, len(teams))
	for t := range teams {
		teamList = append(teamList, t)
	}
	sort.Strings(teamList)
	for _, t := range teamList {
		out.CarSeasons = append(out.CarSeasons, SwapCarSeason{Team: t, RaceMedian: seasonMed["race"][t], RaceN: seasonN["race"][t],
			QualiMedian: seasonMed["qualifying"][t], QualiN: seasonN["qualifying"][t]})
	}
	roundList := make([]int, 0, len(rounds))
	for r := range rounds {
		roundList = append(roundList, r)
	}
	sort.Ints(roundList)
	figure := func(kind, team string, r int) SwapCarFigure {
		if c, ok := cars[kind][team][r]; ok {
			raw := c.raw
			return SwapCarFigure{Basis: "measured", Raw: &raw, WetShare: c.share, NoiseVar: c.noise, Coef: c.coef}
		}
		if kind == "race" && season < firstRacePaceSeason {
			return SwapCarFigure{Basis: "none", Coef: map[int]float64{}, Reason: reason("Race pace is measured from 2018.")}
		}
		if m := seasonMed[kind][team]; m != nil {
			// the season median's own spread over its races stands in for the race-day noise
			vs := []float64{}
			for _, c := range cars[kind][team] {
				vs = append(vs, c.raw)
			}
			sort.Float64s(vs) // a sum's last digits depend on the order
			mean := 0.0
			for _, v := range vs {
				mean += v
			}
			mean /= float64(len(vs))
			ss := 0.0
			for _, v := range vs {
				ss += (v - mean) * (v - mean)
			}
			return SwapCarFigure{Basis: "season median", Raw: m, NoiseVar: ss / float64(len(vs)-1), Coef: map[int]float64{},
				Reason: reason("No driver of the car was measured at this race; the car's median over the season's measured races.")}
		}
		return SwapCarFigure{Basis: "none", Coef: map[int]float64{}, Reason: reason(fmt.Sprintf("Fewer than %d measured races of the car this season.", minSessions))}
	}
	for _, r := range roundList {
		race := SwapRace{Round: r, Event: rounds[r], Seats: []SwapSeatIn{}, Cars: []SwapCarIn{}}
		seats := map[seatKey]*SwapSeatIn{}
		seat := func(k seatKey) *SwapSeatIn {
			if seats[k] == nil {
				seats[k] = &SwapSeatIn{Driver: k.driver, Team: k.team}
			}
			return seats[k]
		}
		for k, rs := range st {
			if slices.Contains(rs, r) {
				seat(k).Started = true
			}
		}
		for k, pts := range measured["race"] {
			for _, p := range pts {
				if p.round == r {
					seat(k).Race = &SwapGapRace{Gap: p.gap, RangeVar: p.m2, WetLaps: p.wetLaps, Laps: p.laps}
				}
			}
		}
		for k, pts := range measured["qualifying"] {
			for _, p := range pts {
				if p.round == r {
					seat(k).Qualifying = &SwapGapQuali{Gap: p.gap, Wet: p.wet}
				}
			}
		}
		here := map[string]bool{}
		for k, v := range seats {
			race.Seats = append(race.Seats, *v)
			here[k.team] = true
		}
		sort.Slice(race.Seats, func(i, j int) bool {
			a, b := race.Seats[i], race.Seats[j]
			return a.Team < b.Team || a.Team == b.Team && a.Driver < b.Driver
		})
		for _, t := range teamList {
			if here[t] {
				race.Cars = append(race.Cars, SwapCarIn{Team: t, Race: figure("race", t, r), Qualifying: figure("qualifying", t, r)})
			}
		}
		out.Races = append(out.Races, race)
	}
	body, err := json.Marshal(struct {
		Params map[string][]SwapP
		Cov    map[string][][]float64
		Cross  []SwapCross
		Races  []SwapRace
		Cars   []SwapCarSeason
		Sp     SwapSpreads
		Src    map[string][]int64
	}{out.Params, out.Cov, out.Cross, out.Races, out.CarSeasons, out.Spreads, out.Sources})
	if err != nil {
		return out, err
	}
	sum := sha256.Sum256(append([]byte(SwapInputsSchema+"\n"), body...))
	out.Fingerprint = hex.EncodeToString(sum[:])
	return out, nil
}

// teammatePairs: every pair of teammates behind the race fit, once a season.
func (s *Store) teammatePairs(ctx context.Context, f *fullFit) ([]teammates, error) {
	rows, err := s.pool.Query(ctx, `select distinct season, least(driver_a, driver_b), greatest(driver_a, driver_b)
		from analysis.full_skill_links where output_id = $1 and kind = 'race' order by 1, 2, 3`, f.out)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	pairs := []teammates{}
	for rows.Next() {
		var y int
		var a, b string
		if err := rows.Scan(&y, &a, &b); err != nil {
			return nil, err
		}
		pairs = append(pairs, teammates{dseason{a, y}, dseason{b, y}})
	}
	return pairs, rows.Err()
}

// raceQualiCorrelation: the correlation of drivers' true race and qualifying skills, from teammate differences (what a swap
// moves: the gap between two drivers), each pair-season once. A posterior mean difference's variance is its reliability x the
// true variance (true = observed + mean error variance, the error from each fit's covariance), so the observed correlation
// is divided by sqrt(reliability race x reliability qualifying). tau per driver-season = the true difference SD / sqrt 2.
func (s *Store) raceQualiCorrelation(ctx context.Context, f *fullFit, pairs []teammates) (SwapCorrelation, error) {
	out := SwapCorrelation{Method: "teammate differences of the two fits' posterior means, reliability-corrected; per " +
		"driver-season the joint posterior of a bivariate normal prior (tau, rho) and each fit's own data precision"}
	var dr, dq, er, eq []float64
	for _, kind := range []string{"race", "qualifying"} {
		idx := []int{}
		for _, p := range pairs {
			for _, d := range []dseason{p.a, p.b} {
				if q, ok := f.skill[kind][d]; ok {
					idx = append(idx, q.idx)
				}
			}
		}
		if err := s.loadCov(ctx, f, kind, idx); err != nil {
			return out, err
		}
	}
	diff := func(kind string, p teammates) (float64, float64, bool) {
		a, oka := f.skill[kind][p.a]
		b, okb := f.skill[kind][p.b]
		if !oka || !okb {
			return 0, 0, false
		}
		ra, rb := f.cov[kind][a.idx], f.cov[kind][b.idx]
		if a.idx >= len(ra) || b.idx >= len(ra) || b.idx >= len(rb) {
			return 0, 0, false
		}
		return a.mean - b.mean, math.Max(ra[a.idx]+rb[b.idx]-2*ra[b.idx], 0), true
	}
	for _, p := range pairs {
		r, vr, okr := diff("race", p)
		q, vq, okq := diff("qualifying", p)
		if okr && okq {
			dr, dq, er, eq = append(dr, r), append(dq, q), append(er, vr), append(eq, vq)
		}
	}
	n := len(dr)
	out.DriverSeasons = n
	if n < 3 {
		return out, nil
	}
	mean := func(v []float64) float64 {
		t := 0.0
		for _, x := range v {
			t += x
		}
		return t / float64(len(v))
	}
	ar, aq := mean(dr), mean(dq)
	var sr, sq, srq float64
	for i := range dr {
		sr += (dr[i] - ar) * (dr[i] - ar)
		sq += (dq[i] - aq) * (dq[i] - aq)
		srq += (dr[i] - ar) * (dq[i] - aq)
	}
	sr, sq, srq = sr/float64(n-1), sq/float64(n-1), srq/float64(n-1)
	tr, tq := sr+mean(er), sq+mean(eq)
	out.Observed = srq / math.Sqrt(sr*sq)
	rho := out.Observed / math.Sqrt((sr/tr)*(sq/tq))
	out.Rho, out.TauRace, out.TauQuali = math.Max(-0.95, math.Min(0.95, rho)), math.Sqrt(tr/2), math.Sqrt(tq/2)
	return out, nil
}

// postCorrelation: the race-qualifying correlation of one driver-season's skills after its data, from the prior (tau, rho)
// and each separate fit's data precision (1/sd^2 - 1/tau^2, its posterior precision less the prior's).
func postCorrelation(sdR, sdQ float64, c SwapCorrelation) float64 {
	if c.TauRace <= 0 || c.TauQuali <= 0 || sdR <= 0 || sdQ <= 0 {
		return 0
	}
	lr := math.Max(1/(sdR*sdR)-1/(c.TauRace*c.TauRace), 0)
	lq := math.Max(1/(sdQ*sdQ)-1/(c.TauQuali*c.TauQuali), 0)
	// prior covariance and its inverse
	a, d, b := c.TauRace*c.TauRace, c.TauQuali*c.TauQuali, c.Rho*c.TauRace*c.TauQuali
	det := a*d - b*b
	ia, id, ib := d/det+lr, a/det+lq, -b/det
	// the posterior covariance is the inverse of [[ia, ib], [ib, id]]; its correlation = -ib / sqrt(ia id)
	return -ib / math.Sqrt(ia*id)
}
