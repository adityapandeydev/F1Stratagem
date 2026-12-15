package analysis

import (
	"context"
	"strconv"
)

// Careers: a driver's speed in every season they started, with a typical career beside it, and the typical driver by year in F1 and
// by age. All figures come from the analysis output (drivers.careers); the method is the fastest drivers'.

type CareerResponse struct {
	AsOf    string    `json:"as_of_event"`
	Session string    `json:"session"`
	Driver  DriverRef `json:"driver"`
	// every season started, in order
	Seasons []CareerSeason `json:"seasons"`
	// the best three measured seasons in a row; none with fewer than four measured seasons or 40 comparisons
	Best *CareerBest `json:"best"`
	// the year in F1 a typical driver is at their best
	Typical CareerPeak `json:"typical"`
}

// CareerSeason: one season of a driver. Gap: % of lap time ahead of the average driver of the season (minus: behind), or the reason
// there is none. Typical: a typical driver in the same year of their career (1980 on, up to the 19th year).
type CareerSeason struct {
	Season int `json:"season"`
	// the year in F1, counted from the first start
	Year        int     `json:"year"`
	Team        TeamRef `json:"team"`
	Comparisons int     `json:"comparisons"`
	Gap         *Ranged `json:"gap"`
	Typical     *Ranged `json:"typical"`
	Reason      *string `json:"reason"`
}

// CareerBest: the seasons, their years in F1, and the years they could lie in (80 %).
type CareerBest struct {
	First     int `json:"first"`
	Last      int `json:"last"`
	FirstYear int `json:"first_year"`
	LastYear  int `json:"last_year"`
	YearLo    int `json:"year_lo"`
	YearHi    int `json:"year_hi"`
}

// CareerPeak: the year in F1 or the age of the best, its 80 % range and the drivers it comes from.
type CareerPeak struct {
	At      int `json:"at"`
	Lo      int `json:"lo"`
	Hi      int `json:"hi"`
	Drivers int `json:"drivers"`
}

type TypicalCareerResponse struct {
	AsOf    string       `json:"as_of_event"`
	Session string       `json:"session"`
	ByYear  TypicalCurve `json:"by_year"`
	ByAge   TypicalCurve `json:"by_age"`
}

type TypicalCurve struct {
	Peak   CareerPeak     `json:"peak"`
	Points []TypicalPoint `json:"points"`
}

// TypicalPoint: how far behind their own best a typical driver is, % of lap time.
type TypicalPoint struct {
	At     int    `json:"at"`
	Behind Ranged `json:"behind"`
}

// measuredAsOf: the race a one-output kind was last computed for.
func (s *Store) measuredAsOf(ctx context.Context, kind, missing string) (string, error) {
	var asOf *string
	if err := s.pool.QueryRow(ctx, `select max(as_of_event) from analysis.outputs where kind = $1 and current`, kind).Scan(&asOf); err != nil {
		return "", err
	}
	if asOf == nil {
		return "", notFound("%s", missing)
	}
	return *asOf, nil
}

func (s *Store) careerPeak(ctx context.Context, session, axis string) (CareerPeak, error) {
	var p CareerPeak
	err := s.pool.QueryRow(ctx, `select peak, peak_lo, peak_hi, drivers from analysis.career_peak_current where session = $1 and axis = $2`,
		session, axis).Scan(&p.At, &p.Lo, &p.Hi, &p.Drivers)
	return p, err
}

func ranged(pct, lo, hi *float64) *Ranged {
	if pct == nil || lo == nil || hi == nil {
		return nil
	}
	return &Ranged{*pct, *lo, *hi}
}

func (s *Store) Career(ctx context.Context, id, session string) (CareerResponse, error) {
	out := CareerResponse{Session: session, Driver: DriverRef{ID: id}, Seasons: []CareerSeason{}}
	var err error
	if out.AsOf, err = s.measuredAsOf(ctx, "drivers.careers", "careers are not measured yet"); err != nil {
		return out, err
	}
	years, names, _, teams, err := s.seats(ctx, 1950)
	if err != nil {
		return out, err
	}
	name, ok := names[id]
	if !ok {
		return out, notFound("no driver %s has started a Grand Prix", id)
	}
	out.Driver.Name = name
	// the rows come per season, a driver's main team first
	main := map[int]TeamRef{}
	for _, y := range years {
		if _, ok := main[y.season]; y.driver == id && !ok {
			main[y.season] = TeamRef{ID: y.team, Name: teams[y.team+"|"+strconv.Itoa(y.season)]}
		}
	}
	rows, err := s.pool.Query(ctx, `select season, year, comparisons, pct, pct_lo, pct_hi, typical_pct, typical_lo, typical_hi, reason
		from analysis.career_seasons_current where session = $1 and driver_id = $2 order by season`, session, id)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var c CareerSeason
		var g, t [3]*float64
		if err := rows.Scan(&c.Season, &c.Year, &c.Comparisons, &g[0], &g[1], &g[2], &t[0], &t[1], &t[2], &c.Reason); err != nil {
			rows.Close()
			return out, err
		}
		c.Team, c.Gap, c.Typical = main[c.Season], ranged(g[0], g[1], g[2]), ranged(t[0], t[1], t[2])
		out.Seasons = append(out.Seasons, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	best, err := s.pool.Query(ctx, `select first_season, last_season, first_year, last_year, year_lo, year_hi
		from analysis.career_best_current where session = $1 and driver_id = $2`, session, id)
	if err != nil {
		return out, err
	}
	if best.Next() {
		out.Best = &CareerBest{}
		b := out.Best
		if err := best.Scan(&b.First, &b.Last, &b.FirstYear, &b.LastYear, &b.YearLo, &b.YearHi); err != nil {
			best.Close()
			return out, err
		}
	}
	best.Close()
	if err := best.Err(); err != nil {
		return out, err
	}
	out.Typical, err = s.careerPeak(ctx, session, "year")
	return out, err
}

func (s *Store) TypicalCareer(ctx context.Context, session string) (TypicalCareerResponse, error) {
	out := TypicalCareerResponse{Session: session}
	var err error
	if out.AsOf, err = s.measuredAsOf(ctx, "drivers.careers", "careers are not measured yet"); err != nil {
		return out, err
	}
	for axis, c := range map[string]*TypicalCurve{"year": &out.ByYear, "age": &out.ByAge} {
		c.Points = []TypicalPoint{}
		if c.Peak, err = s.careerPeak(ctx, session, axis); err != nil {
			return out, err
		}
		rows, err := s.pool.Query(ctx, `select at, behind_pct, behind_lo, behind_hi from analysis.career_typical_current
			where session = $1 and axis = $2 order by at`, session, axis)
		if err != nil {
			return out, err
		}
		for rows.Next() {
			var p TypicalPoint
			if err := rows.Scan(&p.At, &p.Behind.Pct, &p.Behind.Lo, &p.Behind.Hi); err != nil {
				rows.Close()
				return out, err
			}
			c.Points = append(c.Points, p)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return out, err
		}
	}
	return out, nil
}
