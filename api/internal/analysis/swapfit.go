package analysis

import (
	"context"
	"math"
	"net/http"
	"sort"
	"strconv"

	"github.com/aditya/f1stratagem/api/internal/web"
)

// firstClosedSwapSeason: from this season on a season's cars and drivers are swapped only once its numbers are final. 2026 came before
// the rule.
const firstClosedSwapSeason = 2027

// swapOpen: a season is over and its numbers are final when its year-end check of the source data is recorded and
// covers its last race (`analysis record-sweep --kind year_end`).
func (s *Store) swapOpen(ctx context.Context, season int) (bool, error) {
	if season < firstClosedSwapSeason {
		return true, nil
	}
	var done bool
	err := s.pool.QueryRow(ctx, `select exists (select 1 from analysis.data_sweeps where kind = 'year_end' and season = $1
		and through_event >= (select max(event_key) from analysis.event_results_current where season = $1 and session = 'race'))`, season).Scan(&done)
	return done, err
}

// swapClosed: the error for the first of the seasons that is not open; nil when all are.
func (s *Store) swapClosed(ctx context.Context, seasons ...int) error {
	for _, y := range seasons {
		if open, err := s.swapOpen(ctx, y); err != nil {
			return err
		} else if !open {
			return web.Errorf(http.StatusNotFound, "season_open", "The cars and drivers of %d can be swapped once the season is over and its numbers are final, after the check of 31 December.", y)
		}
	}
	return nil
}

// openSeasons keeps the seasons that can be swapped.
func (s *Store) openSeasons(ctx context.Context, seasons []int) ([]int, error) {
	out := []int{}
	for _, y := range seasons {
		open, err := s.swapOpen(ctx, y)
		if err != nil {
			return nil, err
		}
		if open {
			out = append(out, y)
		}
	}
	return out, nil
}

// everyRace: a driver's figure at every race of their season; one they missed lies between the races around it. The analysis service
// does the same (swap/inputs.rs).
func everyRace(v []*float64) []float64 {
	at, own := []float64{}, []float64{}
	for i, x := range v {
		if x != nil {
			at, own = append(at, float64(i)), append(own, *x)
		}
	}
	out := make([]float64, len(v))
	for i := range v {
		out[i] = between(at, own, float64(i))
	}
	return out
}

// carried: a driver's own races of one season over the n races of another: the first at the first, the last at the last, stretched
// between.
func carried(v []*float64, n int) []float64 {
	at, own := []float64{}, []float64{}
	for _, x := range v {
		if x != nil {
			at, own = append(at, float64(len(at))), append(own, *x)
		}
	}
	out := make([]float64, n)
	for i := range out {
		x := 0.0
		if n > 1 {
			x = float64(i) * float64(len(own)-1) / float64(n-1)
		}
		out[i] = between(at, own, x)
	}
	return out
}

// between: straight between the values, held at the ends.
func between(at, v []float64, x float64) float64 {
	i := sort.Search(len(at), func(i int) bool { return at[i] > x })
	switch {
	case len(at) == 0:
		return math.NaN()
	case i == 0:
		return v[0]
	case i == len(at):
		return v[i-1]
	}
	return v[i-1] + (v[i]-v[i-1])*(x-at[i-1])/(at[i]-at[i-1])
}

// loadSwapFit: the skills a swap in a season is made with, race by race as known at its end and nothing after it (analysis service, job
// skills.season_end). The race-day spreads and the teammate pairings are those of the comparison (loadFit).
//
// `guest`: a driver of another season, as good as in that one, their first race at the first here and their last at the last: as far from
// the average driver here as from the one there, in what a usual gap between teammates is in each season.
func (s *Store) loadSwapFit(ctx context.Context, season int, guest *dseason) (*fullFit, error) {
	years := []int{season}
	if guest != nil && guest.driver != "" {
		years = append(years, guest.season)
	}
	if err := s.swapClosed(ctx, years...); err != nil {
		return nil, err
	}
	f := &fullFit{skill: map[string]map[dseason]fullParam{"race": {}, "qualifying": {}}, wet: map[string]map[string]fullParam{"race": {}, "qualifying": {}},
		rain: map[string]map[dseason]fullParam{"race": {}, "qualifying": {}}, unit: map[string]map[int]float64{"race": {}, "qualifying": {}},
		guestWet: map[string]map[dseason]fullParam{"race": {}, "qualifying": {}}, cov: map[string]map[int][]float64{"race": {}, "qualifying": {}}, through: season}
	var events []string
	err := s.pool.QueryRow(ctx, `select f.output_id, coalesce(e.as_of_event, ''), coalesce(e.events, '{}')
		from analysis.full_skill_fits_current f left join analysis.season_skill_fits_current e on e.season = $1 where f.kind = 'race'`, season).Scan(&f.out, &f.asOf, &events)
	if err != nil {
		return nil, notFound("driver skills from every comparison are not measured yet")
	}
	rounds := make([]int, len(events))
	for i, e := range events {
		if rounds[i], err = strconv.Atoi(e[5:]); err != nil {
			return nil, err
		}
	}
	n := map[string]int{}
	read := func(year int, driver string, each func(kind, param, d string, pos int, p, rain fullParam, cov []float64)) error {
		rows, err := s.pool.Query(ctx, `select kind, param, driver_id, pos, comparisons, mean_pct, sd_pct, cov, coalesce(own_pct, 0), coalesce(own_sd_pct, 0), by_race from analysis.season_skills_current
			where season = $1 and ($2 = '' or driver_id = $2) order by kind, pos`, year, driver)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var kind, param, d string
			var pos int
			var p, rain fullParam
			var cov []float64
			var races []*float64
			if err := rows.Scan(&kind, &param, &d, &pos, &p.n, &p.mean, &p.sd, &cov, &rain.mean, &rain.sd, &races); err != nil {
				return err
			}
			rain.n = p.n
			figures := everyRace(races)
			if year != season {
				figures = carried(races, len(rounds))
			}
			p.at = map[int]float64{}
			for i, r := range rounds {
				p.at[r] = figures[i]
			}
			each(kind, param, d, pos, p, rain, cov)
		}
		return rows.Err()
	}
	if err := read(season, "", func(kind, param, d string, pos int, p, rain fullParam, cov []float64) {
		p.idx = pos
		if param == "skill" {
			f.skill[kind][dseason{d, season}] = p
		} else {
			f.wet[kind][d] = p
			if rain.n > 0 {
				f.rain[kind][dseason{d, season}] = rain
			}
		}
		f.cov[kind][pos] = cov
		n[kind] = len(cov)
	}); err != nil {
		return nil, err
	}
	if guest == nil || guest.driver == "" || guest.season == season {
		return f, nil
	}
	f.through = max(season, guest.season)
	units, err := s.pool.Query(ctx, `select season, race_pct, quali_pct from analysis.season_skill_fits_current where season = any($1)`, []int{season, guest.season})
	if err != nil {
		return nil, err
	}
	for units.Next() {
		var y int
		var race, quali float64
		if err := units.Scan(&y, &race, &quali); err != nil {
			units.Close()
			return nil, err
		}
		f.unit["race"][y], f.unit["qualifying"][y] = race, quali
	}
	units.Close()
	if err := units.Err(); err != nil {
		return nil, err
	}
	// the guest's own rows come last; they are independent of the season's drivers
	type row struct {
		pos, idx int
		cov      []float64
	}
	mine := map[string][]row{}
	if err := read(guest.season, guest.driver, func(kind, param, d string, pos int, p, _ fullParam, cov []float64) {
		p.idx = n[kind] + len(mine[kind])
		mine[kind] = append(mine[kind], row{pos, p.idx, cov})
		by := f.in(kind, guest.season, season)
		p.mean, p.sd = p.mean*by, p.sd*by
		for r := range p.at {
			p.at[r] *= by
		}
		if param == "skill" {
			f.skill[kind][*guest] = p
		} else {
			f.guestWet[kind][*guest] = p
		}
	}); err != nil {
		return nil, err
	}
	for kind, rows := range mine {
		size, by := n[kind]+len(rows), f.in(kind, guest.season, season)
		for i, c := range f.cov[kind] {
			f.cov[kind][i] = append(c, make([]float64, len(rows))...)
		}
		for _, a := range rows {
			c := make([]float64, size)
			for _, b := range rows {
				c[b.idx] = by * by * a.cov[b.pos]
			}
			f.cov[kind][a.idx] = c
		}
	}
	return f, nil
}

// wetOf: a driver-season's wet adjustment.
func (f *fullFit) wetOf(kind string, d dseason) (fullParam, bool) {
	if p, ok := f.guestWet[kind][d]; ok {
		return p, true
	}
	p, ok := f.wet[kind][d.driver]
	return p, ok
}
