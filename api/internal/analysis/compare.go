package analysis

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

// Two driver-seasons side by side beyond their skills: what each won, and the teammates that link them, drawn step by step.

// gapLapS: the lap the gap is also given on, in seconds.
const gapLapS = 80

// CompareRecord: a driver's Grands Prix in the compared season and over the career so far, and the championship place that
// season (none, with the source's text, when excluded from it).
type CompareRecord struct {
	Place     *int        `json:"place"`
	PlaceText *string     `json:"place_text"`
	Season    CompareWins `json:"season"`
	Career    CompareWins `json:"career"`
}

// CompareWins: counts over Grand Prix starts, each with its share of them.
type CompareWins struct {
	Starts      int   `json:"starts"`
	Titles      int   `json:"titles"`
	Wins        Count `json:"wins"`
	Podiums     Count `json:"podiums"`
	Poles       Count `json:"poles"`
	FastestLaps Count `json:"fastest_laps"`
	Retirements Count `json:"retirements"`
}

func (s *Store) compareRecord(ctx context.Context, driver string, season int, asOf string) (CompareRecord, error) {
	var out CompareRecord
	for scope, to := range map[string]*CompareWins{"season": &out.Season, "career": &out.Career} {
		var wins, podiums, poles, laps, out int
		err := s.pool.QueryRow(ctx, `select starts, titles, wins, podiums, poles, fastest_laps, retirements from analysis.stats_current
			where entity_type = 'driver' and entity_id = $1 and scope = $2 and event_key <= $3 and ($2 = 'career' or season = $4)
			  and not (event_key = any($5)) order by event_key desc limit 1`, driver, scope, asOf, season, sealed.Events()).
			Scan(&to.Starts, &to.Titles, &wins, &podiums, &poles, &laps, &out)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return CompareRecord{}, err
		}
		n := to.Starts
		to.Wins, to.Podiums, to.Poles, to.FastestLaps, to.Retirements = count(wins, n), count(podiums, n), count(poles, n), count(laps, n), count(out, n)
	}
	err := s.pool.QueryRow(ctx, `select position, position_text from analysis.standings_current
		where championship = 'drivers' and entity_id = $1 and season = $2 and event_key <= $3 and not (event_key = any($4))
		order by event_key desc limit 1`, driver, season, asOf, sealed.Events()).Scan(&out.Place, &out.PlaceText)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return CompareRecord{}, err
	}
	return out, nil
}

// apart: the drivers of one kind whose teammates never link them to the main group of drivers, so their skill leans on
// who they were seen against alone and cannot be ranked against anyone else's.
func (s *Store) apart(ctx context.Context, f *fullFit, kind string) (map[string]bool, error) {
	rows, err := s.pool.Query(ctx, `select distinct driver_a, driver_b from analysis.full_skill_links where output_id = $1 and kind = $2`, f.out, kind)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	pairs := [][2]string{}
	for rows.Next() {
		var p [2]string
		if err := rows.Scan(&p[0], &p[1]); err != nil {
			return nil, err
		}
		pairs = append(pairs, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	main := mainGroup(pairs)
	out := map[string]bool{}
	for k := range f.skill[kind] {
		if !main[k.driver] {
			out[k.driver] = true
		}
	}
	return out, nil
}

// mainGroup: the largest group of drivers linked through pairs.
func mainGroup(pairs [][2]string) map[string]bool {
	mates := map[string][]string{}
	for _, p := range pairs {
		mates[p[0]], mates[p[1]] = append(mates[p[0]], p[1]), append(mates[p[1]], p[0])
	}
	seen, best := map[string]bool{}, map[string]bool{}
	for d := range mates {
		if seen[d] {
			continue
		}
		seen[d] = true
		group, queue := map[string]bool{d: true}, []string{d}
		for len(queue) > 0 {
			cur := queue[0]
			queue = queue[1:]
			for _, m := range mates[cur] {
				if !seen[m] {
					seen[m], group[m] = true, true
					queue = append(queue, m)
				}
			}
		}
		if len(group) > len(best) {
			best = group
		}
	}
	return best
}

// CompareRoute: the shortest route of teammates from one driver-season to the other. Leg i joins point i to point i+1; a driver's
// own change is one leg, whatever the years between. Empty when nothing links them.
type CompareRoute struct {
	Points []RoutePoint `json:"points"`
	Legs   []RouteLeg   `json:"legs"`
}

// RoutePoint: a driver-season and its skill, % of lap time against the average driver of that season (lower = quicker),
// on a lap of the later of the two seasons compared.
type RoutePoint struct {
	Driver   DriverRef `json:"driver"`
	Season   int       `json:"season"`
	SkillPct float64   `json:"skill_pct"`
}

// RouteLeg: teammates compared in one car, or one driver's change between two seasons. GapPct: the second point's skill minus
// the first's (below 0 = the second is quicker); the legs add up to the whole gap.
type RouteLeg struct {
	Teammates   bool     `json:"teammates"`
	Team        *TeamRef `json:"team"`
	Comparisons int      `json:"comparisons"`
	GapPct      float64  `json:"gap_pct"`
}

func (s *Store) compareRoute(ctx context.Context, f *fullFit, kind string, from, to dseason) (CompareRoute, error) {
	steps, err := s.chain(ctx, f, kind, true, from, to)
	if err != nil {
		return CompareRoute{}, err
	}
	return routeOf(steps, func(d string, season int) (float64, bool) {
		p, ok := f.skill[kind][dseason{d, season}]
		return p.mean * f.in(kind, season, max(from.season, to.season)), ok
	}), nil
}

// routeOf joins a chain's steps into points and legs; empty when a step has no skill.
func routeOf(steps []ChainStep, skill func(driver string, season int) (float64, bool)) CompareRoute {
	empty := CompareRoute{Points: []RoutePoint{}, Legs: []RouteLeg{}}
	if len(steps) < 2 {
		return empty
	}
	out := empty
	for i, st := range steps {
		v, ok := skill(st.Driver.ID, st.Season)
		if !ok {
			return empty
		}
		p := RoutePoint{Driver: st.Driver, Season: st.Season, SkillPct: v}
		if i == 0 {
			out.Points = append(out.Points, p)
			continue
		}
		mates, n := st.Link == "teammates", len(out.Legs)
		if !mates && n > 0 && !out.Legs[n-1].Teammates {
			out.Points[n] = p
			out.Legs[n-1].GapPct = v - out.Points[n-1].SkillPct
			continue
		}
		leg := RouteLeg{Teammates: mates, Comparisons: st.Comparisons, GapPct: v - out.Points[n].SkillPct}
		if mates {
			leg.Team = st.Team
		}
		out.Points, out.Legs = append(out.Points, p), append(out.Legs, leg)
	}
	return out
}
