package analysis

import (
	"cmp"
	"context"
	"math"
	"slices"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// A car's pace with its drivers taken out, race by race: the analysis car-only pace (design/analysis/car-only-race-pace.md)
// with the swap's skills, race by race. Each measured driver of the car gives gap - (skill + wet share x wet adjustment); the car combines
// its drivers with weights 1 / (skill variance + race-day noise), race-day noise = c x the gap's stated range variance + tau^2/2
// in a race, tau_q^2/2 in qualifying (the wet spread in a wet or mixed segment), the spreads pinned for that season. A driver put
// in the car = that figure + his skill (+ the car's wet share x his wet adjustment).

type noiseSet struct{ c, tau, qDry, qWet float64 }

func (s *Store) noise(ctx context.Context, f *fullFit, season int) (noiseSet, error) {
	var n noiseSet
	err := s.pool.QueryRow(ctx, `select c, tau, tau_q_dry, tau_q_wet from analysis.full_skill_noise where output_id = $2 and season = $1`, season, f.out).
		Scan(&n.c, &n.tau, &n.qDry, &n.qWet)
	if err != nil {
		return n, notFound("no race-day spreads for %d in the driver-skill fit", season)
	}
	return n, nil
}

// starts: the rounds each driver started in each car (Grand Prix results), the races a swap hands over.
func (s *Store) starts(ctx context.Context, season int) (map[seatKey][]int, error) {
	rows, err := s.pool.Query(ctx, `select distinct driver_id, constructor_id, split_part(event_key, '-', 2)::int
		from analysis.event_results_current where season = $1 and session = 'race' and driver_id is not null and constructor_id is not null
		  and not (event_key = any($2)) order by 3`, season, sealed.Events())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[seatKey][]int{}
	for rows.Next() {
		var d, t string
		var r int
		if err := rows.Scan(&d, &t, &r); err != nil {
			return nil, err
		}
		out[seatKey{d, t}] = append(out[seatKey{d, t}], r)
	}
	return out, rows.Err()
}

// carRace is one car at one race (or qualifying session) without its drivers.
type carRace struct {
	raw   float64         // % of lap time, on the race's gap-to-the-quickest scale
	share float64         // the drivers' weighted wet share (race) or 1 in a wet qualifying segment
	coef  map[int]float64 // the fit parameters behind raw: -w on each driver's skill, -w x share on his wet adjustment
	noise float64         // the race-day variance left in raw
}

// carRaces: every race of one car (team) in a season with at least one measured driver who has a skill.
func carRaces(f *fullFit, nz noiseSet, kind string, season int, measured map[seatKey][]pacePoint, team string) map[int]carRace {
	type est struct {
		v, w, share, noise float64
		skill, wet         int // fit indexes (wet -1 when none)
	}
	byRound := map[int][]est{}
	for k, pts := range measured {
		if k.team != team {
			continue
		}
		sk, ok := f.skill[kind][dseason{k.driver, season}]
		if !ok {
			continue
		}
		wp, hasWet := f.wetOf(kind, dseason{k.driver, season})
		for _, p := range pts {
			share := 0.0
			noise := nz.c*p.m2 + nz.tau*nz.tau/2
			if kind == "qualifying" {
				noise = nz.qDry * nz.qDry / 2
				if p.wet {
					share, noise = 1, nz.qWet*nz.qWet/2
				}
			} else if p.wetLaps != nil && *p.wetLaps > 0 && p.laps > 0 {
				share = float64(*p.wetLaps) / float64(p.laps)
			}
			here := []int{p.round}
			e := est{v: p.gap - sk.over(here), share: share, noise: noise, skill: sk.idx, wet: -1}
			if hasWet && share > 0 {
				e.v -= share * wp.over(here)
				e.wet = wp.idx
			}
			e.w = 1 / (sk.sd*sk.sd + noise)
			byRound[p.round] = append(byRound[p.round], e)
		}
	}
	out := map[int]carRace{}
	for r, es := range byRound {
		// a fixed order: a sum's last digits depend on it
		slices.SortFunc(es, func(a, b est) int { return cmp.Compare(a.skill, b.skill) })
		wsum := 0.0
		for _, e := range es {
			wsum += e.w
		}
		c := carRace{coef: map[int]float64{}}
		for _, e := range es {
			a := e.w / wsum
			c.raw += a * e.v
			c.share += a * e.share
			c.noise += a * a * e.noise
			c.coef[e.skill] -= a
			if e.wet >= 0 {
				c.coef[e.wet] -= a * e.share
			}
		}
		out[r] = c
	}
	return out
}

// inCar: driver x (season xs) in the car at one race (round): the car's figure + his skill (+ the wet share x his wet adjustment).
func inCar(c carRace, round int, f *fullFit, kind, x string, xs int) (float64, map[int]float64, bool) {
	sx, ok := f.skill[kind][dseason{x, xs}]
	if !ok {
		return 0, nil, false
	}
	coef := make(map[int]float64, len(c.coef)+2)
	for i, v := range c.coef {
		coef[i] = v
	}
	here := []int{round}
	v := c.raw + sx.over(here)
	coef[sx.idx]++
	if c.share > 0 {
		if wx, ok := f.wetOf(kind, dseason{x, xs}); ok {
			v += c.share * wx.over(here)
			coef[wx.idx] += c.share
		}
	}
	return v, coef, true
}

// carPace: driver x in the car over the given races (the replaced driver's starts), or at one race. The value is the median
// over the races; coef the average parameter coefficients (for the skill part of the variance), and spread the variance not
// in the skills: the race-day noise at one race, the squared standard error of the median over a season.
type carPaceResult struct {
	value, spread float64
	coef          map[int]float64
	races         int
	share         float64
	// the races it is over
	rounds []int
}

func carPace(cars map[int]carRace, rounds []int, round *int, f *fullFit, kind, x string, xs int) (carPaceResult, bool) {
	if round != nil {
		// only a race the replaced driver started in the car
		if !slices.Contains(rounds, *round) {
			return carPaceResult{}, false
		}
		c, ok := cars[*round]
		if !ok {
			return carPaceResult{}, false
		}
		v, coef, ok := inCar(c, *round, f, kind, x, xs)
		return carPaceResult{value: v, spread: c.noise, coef: coef, races: 1, share: c.share, rounds: []int{*round}}, ok
	}
	vs := []float64{}
	used := []int{}
	sum := map[int]float64{}
	for _, r := range rounds {
		c, ok := cars[r]
		if !ok {
			continue
		}
		v, coef, ok := inCar(c, r, f, kind, x, xs)
		if !ok {
			return carPaceResult{}, false
		}
		vs = append(vs, v)
		used = append(used, r)
		for i, a := range coef {
			sum[i] += a
		}
	}
	n := len(vs)
	if n < minSessions {
		return carPaceResult{races: n}, false
	}
	for i := range sum {
		sum[i] /= float64(n)
	}
	mean := 0.0
	for _, v := range vs {
		mean += v
	}
	mean /= float64(n)
	ss := 0.0
	for _, v := range vs {
		ss += (v - mean) * (v - mean)
	}
	se := 1.2533 * math.Sqrt(ss/float64(n-1)) / math.Sqrt(float64(n))
	return carPaceResult{value: median(vs), spread: se * se, coef: sum, races: n, rounds: used}, true
}
