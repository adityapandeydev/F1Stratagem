package analysis

import (
	"context"
	"net/http"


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

// loadSwapFit: the skills a swap in a season is made with, as known at its end and nothing after it (analysis service, job
// skills.season_end), in the form of the full-data fit. The race-day spreads and the teammate pairings are the full fit's own.
//
// `guest`: a driver of another season, as good as at the end of that one: as far from the average driver here as from the one there, in
// what a usual gap between teammates is in each season.
func (s *Store) loadSwapFit(ctx context.Context, season int, guest *dseason) (*fullFit, error) {
	years := []int{season}
	if guest != nil && guest.driver != "" {
		years = append(years, guest.season)
	}
	if err := s.swapClosed(ctx, years...); err != nil {
		return nil, err
	}
	f := &fullFit{skill: map[string]map[dseason]fullParam{"race": {}, "qualifying": {}}, wet: map[string]map[string]fullParam{"race": {}, "qualifying": {}},
		rain: map[string]map[string]fullParam{"race": {}, "qualifying": {}}, unit: map[string]map[int]float64{"race": {}, "qualifying": {}},
		guestWet: map[string]map[dseason]fullParam{"race": {}, "qualifying": {}}, cov: map[string]map[int][]float64{"race": {}, "qualifying": {}}, through: season}
	err := s.pool.QueryRow(ctx, `select f.output_id, coalesce((select as_of_event from analysis.season_skill_fits_current where season = $1), '')
		from analysis.full_skill_fits_current f where f.kind = 'race'`, season).Scan(&f.out, &f.asOf)
	if err != nil {
		return nil, notFound("driver skills from every comparison are not measured yet")
	}
	n := map[string]int{}
	read := func(year int, driver string, each func(kind, param, d string, pos int, p, rain fullParam, cov []float64)) error {
		rows, err := s.pool.Query(ctx, `select kind, param, driver_id, pos, comparisons, mean_pct, sd_pct, cov, coalesce(own_pct, 0), coalesce(own_sd_pct, 0) from analysis.season_skills_current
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
			if err := rows.Scan(&kind, &param, &d, &pos, &p.n, &p.mean, &p.sd, &cov, &rain.mean, &rain.sd); err != nil {
				return err
			}
			rain.n = p.n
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
				f.rain[kind][d] = rain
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
