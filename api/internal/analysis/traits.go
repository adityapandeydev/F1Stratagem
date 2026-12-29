package analysis

import (
	"context"
	"strconv"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// "What he brings": a driver-season's figures, each ranked among that season's drivers. Race pace, qualifying and wet weather
// are the driver skills of that season as known at its end (the car taken out). Tyre management, starts, overtaking and consistency are
// measured against his own teammates race by race (the same car), so a fast car does not lift them; 2018 on.

const firstTraitSeason = 2018

type traitDef struct {
	key, label, unit, better, basis string
}

var traitDefs = []traitDef{
	{"race", "Race pace", "%", "lower", "skill"},
	{"qualifying", "Qualifying", "%", "lower", "skill"},
	{"tyres", "Tyre management", "s/lap", "lower", "teammate"},
	{"starts", "Starts", "places", "higher", "teammate"},
	{"overtaking", "Overtaking", "passes", "higher", "teammate"},
	{"wet", "Wet weather", "%", "lower", "skill"},
	{"consistency", "Consistency", "s", "lower", "teammate"},
}

type traitValue struct {
	v  float64
	sd *float64
	n  int
}

// seasonTraits: every trait of every driver of a season.
func (s *Store) seasonTraits(ctx context.Context, f *fullFit, season int) (map[string]map[string]traitValue, error) {
	out := map[string]map[string]traitValue{}
	put := func(key, d string, t traitValue) {
		if out[key] == nil {
			out[key] = map[string]traitValue{}
		}
		out[key][d] = t
	}
	// skills: the season's driver-seasons in the full fit
	drivers := map[string]bool{}
	for _, kind := range []string{"race", "qualifying"} {
		apart, err := s.apart(ctx, f, kind)
		if err != nil {
			return nil, err
		}
		for k, p := range f.skill[kind] {
			if k.season == season && !apart[k.driver] {
				sd := p.sd
				put(kind, k.driver, traitValue{v: p.mean, sd: &sd, n: p.n})
				if kind == "race" {
					drivers[k.driver] = true
				}
			}
		}
	}
	if season >= firstWetSeason {
		for d := range drivers {
			if w, ok := f.rain["race"][dseason{d, season}]; ok {
				sd := w.sd
				put("wet", d, traitValue{v: w.mean, sd: &sd, n: w.n})
			}
		}
	}
	if season < firstTraitSeason {
		return out, nil
	}
	type obs struct {
		event, team, driver string
		v, w                float64
	}
	// race by race against the teammates: driver's value minus the mean of the team's other drivers' that race
	vsTeammates := func(rows []obs) map[string][]obs {
		byCar := map[[2]string][]obs{}
		for _, r := range rows {
			k := [2]string{r.event, r.team}
			byCar[k] = append(byCar[k], r)
		}
		diffs := map[string][]obs{}
		for _, rs := range byCar {
			for i, r := range rs {
				sum, wsum, n := 0.0, 0.0, 0
				for j, o := range rs {
					if j != i {
						sum += o.v
						wsum += o.w
						n++
					}
				}
				if n == 0 {
					continue
				}
				// weight of a difference: harmonic combination of both sides' weights (tyres); 1 otherwise
				w := 1.0
				if r.w > 0 && wsum > 0 {
					w = 1 / (1/r.w + 1/(wsum/float64(n)))
				}
				diffs[r.driver] = append(diffs[r.driver], obs{event: r.event, v: r.v - sum/float64(n), w: w})
			}
		}
		return diffs
	}
	query := func(q string) ([]obs, error) {
		rows, err := s.pool.Query(ctx, q, season, sealed.Events())
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		out := []obs{}
		for rows.Next() {
			var o obs
			if err := rows.Scan(&o.event, &o.team, &o.driver, &o.v, &o.w); err != nil {
				return nil, err
			}
			out = append(out, o)
		}
		return out, rows.Err()
	}
	// consistency: lap-time scatter around the race fit (s), the median race
	cons, err := query(`select event_key, coalesce(team_id, team_name), driver_id, consistency_sd_s, 0::float8 from analysis.traffic_drivers_current
		where season = $1 and session = 'race' and driver_id is not null and consistency_sd_s is not null and not (event_key = any($2))`)
	if err != nil {
		return nil, err
	}
	for d, ds := range vsTeammates(cons) {
		if len(ds) >= minTraitRaces {
			v := make([]float64, len(ds))
			for i, x := range ds {
				v[i] = x.v
			}
			put("consistency", d, traitValue{v: median(v), n: len(ds)})
		}
	}
	// starts: places gained from the grid to the end of lap 1 (pit lane starts and first-lap retirements left out)
	starts, err := query(`select s.event_key, coalesce(d.team_id, d.team_name), d.driver_id, (d.grid - d.lap1)::float8, 0::float8
		from analysis.race_event_drivers_current d join analysis.race_event_sessions_current s on s.output_id = d.output_id and s.session_id = d.session_id
		where s.season = $1 and s.session = 'race' and d.driver_id is not null and d.grid > 0 and d.lap1 is not null and not d.pit_lane_start
		  and not (s.event_key = any($2))`)
	if err != nil {
		return nil, err
	}
	meanOf := func(key string, rows []obs) {
		for d, ds := range vsTeammates(rows) {
			if len(ds) >= minTraitRaces {
				sum := 0.0
				for _, x := range ds {
					sum += x.v
				}
				put(key, d, traitValue{v: sum / float64(len(ds)), n: len(ds)})
			}
		}
	}
	meanOf("starts", starts)
	// overtaking: passes made on track (pit cycles left out), every driver who started
	passes, err := query(`select s.event_key, coalesce(d.team_id, d.team_name), d.driver_id, d.passes_made::float8, 0::float8
		from analysis.race_event_drivers_current d join analysis.race_event_sessions_current s on s.output_id = d.output_id and s.session_id = d.session_id
		where s.season = $1 and s.session = 'race' and d.driver_id is not null and coalesce(d.laps, 0) > 0 and not (s.event_key = any($2))`)
	if err != nil {
		return nil, err
	}
	meanOf("overtaking", passes)
	// tyre management: time lost per lap of tyre age on dry compounds, each race and compound against the teammate on the
	// same compound, weighted by the stints' spread of tyre age
	wear, err := query(`select event_key, coalesce(team_id, team_name) || '|' || compound, driver_id, sum(rate_s * sxx) / sum(sxx), sum(sxx)
		from analysis.tyre_wear_stints_current
		where season = $1 and session = 'race' and driver_id is not null and compound in ('SOFT', 'MEDIUM', 'HARD') and sxx > 0
		  and not (event_key = any($2))
		group by event_key, coalesce(team_id, team_name), compound, driver_id`)
	if err != nil {
		return nil, err
	}
	for d, ds := range vsTeammates(wear) {
		races := map[string]bool{}
		sum, wsum := 0.0, 0.0
		for _, x := range ds {
			races[x.event] = true
			sum += x.w * x.v
			wsum += x.w
		}
		if len(races) >= minTraitRaces && wsum > 0 {
			put("tyres", d, traitValue{v: sum / wsum, n: len(races)})
		}
	}
	return out, nil
}

func hasSkill(f *fullFit, kind, driver string, season int) bool {
	_, ok := f.skill[kind][dseason{driver, season}]
	return ok
}

// traits: one driver-season's figures with their ranks among the season's drivers.
func (s *Store) traits(ctx context.Context, f *fullFit, d string, season int) ([]Trait, error) {
	all, err := s.seasonTraits(ctx, f, season)
	if err != nil {
		return nil, err
	}
	out := []Trait{}
	for _, def := range traitDefs {
		t := Trait{Key: def.key, Label: def.label, Unit: def.unit, Better: def.better, Basis: def.basis}
		vals := all[def.key]
		t.Of = len(vals)
		if v, ok := vals[d]; ok {
			t.Value, t.SD, t.Sessions = some(v.v), v.sd, v.n
			others := []float64{}
			for o, w := range vals {
				if o != d {
					others = append(others, w.v)
				}
			}
			r := 1
			for _, w := range others {
				if (def.better == "lower" && w < v.v) || (def.better == "higher" && w > v.v) {
					r++
				}
			}
			t.Rank = &r
		} else {
			switch {
			case def.key == "wet" && season < firstWetSeason:
				t.Reason = reason("Wet skill is measured from 2018.")
			case def.basis == "teammate" && season < firstTraitSeason:
				t.Reason = reason("Not measured before 2018.")
			case def.key == "wet":
				t.Reason = reason("No wet race against a teammate yet.")
			case def.basis == "teammate":
				t.Reason = reason("Fewer than " + strconv.Itoa(minTraitRaces) + " races against a teammate.")
			case hasSkill(f, def.key, d, season):
				t.Reason = reason("No teammates link this driver to the rest of the field.")
			default:
				t.Reason = reason("No teammate comparison that season.")
			}
		}
		out = append(out, t)
	}
	return out, nil
}
