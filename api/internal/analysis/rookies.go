package analysis

import (
	"context"
	"math"
	"net/http"
	"strings"
)

// Rookies: every driver's first season against the teammate in the same car or against the average driver, Grand Prix by
// Grand Prix, and what the typical rookie gains over it. Every figure comes from the analysis job skills.rookies; the API adds
// names and says whose change after five Grands Prix is larger than its range.

// The two periods: from 1996 qualifying and races, against the teammate or the average driver; 1980-1995 qualifying times
// only, against the teammate.
const (
	rookiesModern = 1996
	rookiesEarly  = 1980
)

type RookiesResponse struct {
	AsOf string `json:"as_of_event"`
	// the debut seasons listed: 1996 to now, or 1980 to 1995
	From int `json:"from"`
	To   int `json:"to"`
	// "qualifying" or "race"
	Session string `json:"session"`
	// what every gap is measured against: "average" (the average driver) or "teammate"
	Against string `json:"against"`
	// the lap (s) on which the % can be read in seconds
	LapS float64 `json:"lap_s"`
	// per session of the period: the same rookies at the start, in the middle and at the end of their first season
	Stages []RookieStages `json:"stages"`
	// the typical rookie at each Grand Prix of the career
	Typical []RookiePoint `json:"typical"`
	Rookies []Rookie      `json:"rookies"`
	// drivers with 8 starts or more before their first full season: not rookies in it
	Late []LateStarter `json:"late"`
}

// RookieStages: the middle rookie over Grands Prix 1-3, 4-12 and from 13, % of lap time (plus = slower). Change: the middle
// rookie's change from the first to the last with its 80 % range (minus = quicker).
type RookieStages struct {
	Session string  `json:"session"`
	Rookies int     `json:"rookies"`
	First   float64 `json:"first"`
	Middle  float64 `json:"middle"`
	Last    float64 `json:"last"`
	Change  Ranged  `json:"change"`
}

// RookiePoint: the middle rookie at a Grand Prix of the career, and the middle half of the rookies.
type RookiePoint struct {
	Number  int     `json:"number"`
	Rookies int     `json:"rookies"`
	Pct     float64 `json:"pct"`
	Lo      float64 `json:"lo"`
	Hi      float64 `json:"hi"`
}

// Rookie: a driver's first season with 8 starts or more. Number of a gap: the Grand Prix of the career, so it begins after the
// starts before that season; Last: the number of the season's last one. Figure: none with too few counted gaps.
type Rookie struct {
	Driver       DriverRef     `json:"driver"`
	Surname      string        `json:"surname"`
	Season       int           `json:"season"`
	Team         TeamRef       `json:"team"`
	Starts       int           `json:"starts"`
	StartsBefore int           `json:"starts_before"`
	Last         int           `json:"last"`
	Gaps         []RookieGap   `json:"gaps"`
	Figure       *RookieFigure `json:"figure"`
}

// RookieGap: one session, % of lap time (plus = the rookie slower). LeftOut: why it is not counted (wet, unclear weather,
// apart: more than 5 % between the two), empty when it is.
type RookieGap struct {
	Number      int      `json:"number"`
	Event       string   `json:"event_key"`
	Race        string   `json:"race"`
	Teammates   []string `json:"teammates"`
	Pct         float64  `json:"pct"`
	TeammatePct float64  `json:"teammate_pct"`
	LeftOut     string   `json:"left_out"`
}

// RookieFigure: the season (the middle gap, with half its 80 % range), the first five Grands Prix and the rest (null with
// under three gaps in either), and the line drawn through the gaps, one value per Grand Prix from LineFrom. Clear: "gained" or
// "lost" when the change after five is larger than its 80 % range.
type RookieFigure struct {
	Counted     int       `json:"counted"`
	Pct         float64   `json:"pct"`
	Range       float64   `json:"range"`
	First       *float64  `json:"first"`
	Rest        *float64  `json:"rest"`
	ChangeRange *float64  `json:"change_range"`
	Clear       string    `json:"clear"`
	LineFrom    int       `json:"line_from"`
	Line        []float64 `json:"line"`
}

type LateStarter struct {
	Driver       DriverRef `json:"driver"`
	Season       int       `json:"season"`
	StartsBefore int       `json:"starts_before"`
}

// clearChange says whether the change after five Grands Prix is larger than its range.
func clearChange(first, rest, half *float64) string {
	switch {
	case first == nil || rest == nil || half == nil:
		return ""
	case *rest-*first < -*half:
		return "gained"
	case *rest-*first > *half:
		return "lost"
	}
	return ""
}

func milli(v float64) float64 { return math.Round(v*1000) / 1000 }

func milliPtr(v *float64) *float64 {
	if v == nil {
		return nil
	}
	m := milli(*v)
	return &m
}

// nameOfID makes a name from an id, for the few teammates who only ever took part in qualifying (no result row).
func nameOfID(id string) string {
	words := strings.Split(id, "_")
	for i, w := range words {
		if w != "" {
			words[i] = strings.ToUpper(w[:1]) + w[1:]
		}
	}
	return strings.Join(words, " ")
}

// rookiesQuery: ?from=1996|1980, ?session=qualifying|race, ?against=average|teammate. Before 1996 there are no lap times and no
// driver skills, so only qualifying against the teammate.
func rookiesQuery(r *http.Request) (from int, session, against string, err error) {
	q := r.URL.Query()
	from, session = rookiesModern, "qualifying"
	switch q.Get("from") {
	case "", "1996":
	case "1980":
		from = rookiesEarly
	default:
		return 0, "", "", invalid("from", "from must be 1996 or 1980")
	}
	switch s := q.Get("session"); s {
	case "", "qualifying":
	case "race":
		session = s
	default:
		return 0, "", "", invalid("session", "session must be qualifying or race")
	}
	switch a := q.Get("against"); a {
	case "":
		if against = "average"; from == rookiesEarly {
			against = "teammate"
		}
	case "average", "teammate":
		against = a
	default:
		return 0, "", "", invalid("against", "against must be average or teammate")
	}
	if from == rookiesEarly && (session == "race" || against == "average") {
		return 0, "", "", invalid("from", "before 1996 there is only qualifying against the teammate")
	}
	return from, session, against, nil
}

func (s *Store) Rookies(ctx context.Context, from int, session, against string) (RookiesResponse, error) {
	out := RookiesResponse{From: from, Session: session, Against: against, LapS: roundLapS, Stages: []RookieStages{}, Typical: []RookiePoint{}, Rookies: []Rookie{}, Late: []LateStarter{}}
	var asOf *string
	if err := s.pool.QueryRow(ctx, `select max(as_of_event) from analysis.outputs where kind = 'skills.rookies' and current`).Scan(&asOf); err != nil {
		return out, err
	}
	if asOf == nil {
		return out, notFound("the rookies are not measured yet")
	}
	out.AsOf = *asOf
	modern := from == rookiesModern
	out.To = rookiesModern - 1

	rows, err := s.pool.Query(ctx, `select session, rookies, first_pct, middle_pct, last_pct, change_pct, change_lo, change_hi
		from analysis.rookie_stages_current where from_1996 = $1 and basis = $2 order by session`, modern, against)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var x RookieStages
		if err := rows.Scan(&x.Session, &x.Rookies, &x.First, &x.Middle, &x.Last, &x.Change.Pct, &x.Change.Lo, &x.Change.Hi); err != nil {
			rows.Close()
			return out, err
		}
		out.Stages = append(out.Stages, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}

	rows, err = s.pool.Query(ctx, `select number, rookies, middle_pct, lo_pct, hi_pct from analysis.rookie_curves_current
		where from_1996 = $1 and session = $2 and basis = $3 order by number`, modern, session, against)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var p RookiePoint
		if err := rows.Scan(&p.Number, &p.Rookies, &p.Pct, &p.Lo, &p.Hi); err != nil {
			rows.Close()
			return out, err
		}
		out.Typical = append(out.Typical, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}

	names, err := s.rookieNames(ctx)
	if err != nil {
		return out, err
	}
	// the team of the season's last race
	rows, err = s.pool.Query(ctx, `select distinct on (r.driver_id) r.driver_id, r.season, r.starts, r.starts_before, r.rookie,
			e.driver_given_name || ' ' || e.driver_family_name, e.driver_family_name, e.constructor_id, e.constructor_name
		from analysis.rookie_seasons_current r
		join analysis.event_results_current e on e.driver_id = r.driver_id and e.season = r.season and e.session = 'race'
		where (r.season >= $1) = $2 order by r.driver_id, e.event_key desc`, rookiesModern, modern)
	if err != nil {
		return out, err
	}
	at := map[string]int{}
	for rows.Next() {
		var x Rookie
		var rookie bool
		if err := rows.Scan(&x.Driver.ID, &x.Season, &x.Starts, &x.StartsBefore, &rookie, &x.Driver.Name, &x.Surname, &x.Team.ID, &x.Team.Name); err != nil {
			rows.Close()
			return out, err
		}
		if !rookie {
			out.Late = append(out.Late, LateStarter{Driver: x.Driver, Season: x.Season, StartsBefore: x.StartsBefore})
			continue
		}
		if modern && x.Season > out.To {
			out.To = x.Season
		}
		x.Last, x.Gaps = x.StartsBefore+x.Starts, []RookieGap{}
		at[x.Driver.ID] = len(out.Rookies)
		out.Rookies = append(out.Rookies, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}

	rows, err = s.pool.Query(ctx, `select g.driver_id, g.number, g.event_key, n.race_name, g.teammates, g.teammate_pct, g.average_pct, coalesce(g.left_out, '')
		from analysis.rookie_gaps_current g
		join (select distinct event_key, race_name from analysis.event_results_current where session = 'race') n on n.event_key = g.event_key
		where g.session = $1 order by g.driver_id, g.number`, session)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var id string
		var g RookieGap
		var mates []string
		var average *float64
		if err := rows.Scan(&id, &g.Number, &g.Event, &g.Race, &mates, &g.TeammatePct, &average, &g.LeftOut); err != nil {
			rows.Close()
			return out, err
		}
		i, ok := at[id]
		if !ok {
			continue
		}
		if x := &out.Rookies[i]; g.Number > x.Last {
			x.Last = g.Number
		}
		g.Pct = milli(g.TeammatePct)
		if against == "average" {
			// no skill for the teammate: only with a session the skills leave out
			if average == nil {
				continue
			}
			g.Pct = milli(*average)
		}
		g.TeammatePct = milli(g.TeammatePct)
		for _, m := range mates {
			n, ok := names[m]
			if !ok {
				n = nameOfID(m)
			}
			g.Teammates = append(g.Teammates, n)
		}
		out.Rookies[i].Gaps = append(out.Rookies[i].Gaps, g)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}

	rows, err = s.pool.Query(ctx, `select driver_id, counted, season_pct, season_range, first_pct, rest_pct, change_range, line_from, line
		from analysis.rookie_figures_current where session = $1 and basis = $2`, session, against)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var f RookieFigure
		if err := rows.Scan(&id, &f.Counted, &f.Pct, &f.Range, &f.First, &f.Rest, &f.ChangeRange, &f.LineFrom, &f.Line); err != nil {
			return out, err
		}
		i, ok := at[id]
		if !ok {
			continue
		}
		f.Clear = clearChange(f.First, f.Rest, f.ChangeRange)
		f.Pct, f.Range, f.First, f.Rest, f.ChangeRange = milli(f.Pct), milli(f.Range), milliPtr(f.First), milliPtr(f.Rest), milliPtr(f.ChangeRange)
		for k := range f.Line {
			f.Line[k] = milli(f.Line[k])
		}
		out.Rookies[i].Figure = &f
	}
	return out, rows.Err()
}

func (s *Store) rookieNames(ctx context.Context) (map[string]string, error) {
	rows, err := s.pool.Query(ctx, `select distinct driver_id, driver_given_name || ' ' || driver_family_name from analysis.event_results_current
		where session = 'race' and driver_given_name is not null`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	names := map[string]string{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		names[id] = name
	}
	return names, rows.Err()
}
