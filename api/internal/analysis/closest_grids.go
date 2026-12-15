package analysis

import "context"

// The closest grids: every season ranked by how far its middle team, and its last one, was behind the quickest. The same season
// figures as the champions' "How close the field was", on team pace (champions.cars).

type ClosestGridsResponse struct {
	AsOf    string       `json:"as_of_event"`
	Session string       `json:"session"`
	Seasons []GridSeason `json:"seasons"`
}

type GridSeason struct {
	Season int `json:"season"`
	// the Grand Prix measured
	Events int `json:"events"`
	// the gap to the quickest team and the season's place by it, 1 = the closest
	Middle GridPlace `json:"middle"`
	Last   GridPlace `json:"last"`
	// 2003-2005 qualifying: one lap, run in championship order
	Weak bool `json:"weak"`
	// the teams measured in at least half of the season's Grand Prix, the quickest first
	Teams []GridTeam `json:"teams"`
}

// GridPlace: a gap with its 80 % range, the gap in seconds on an 80-second lap, and the season's place with the places it could
// hold (80 %).
type GridPlace struct {
	Gap     Ranged  `json:"gap"`
	Seconds float64 `json:"seconds"`
	Rank    int     `json:"rank"`
	RankLo  int     `json:"rank_lo"`
	RankHi  int     `json:"rank_hi"`
}

type GridTeam struct {
	Team TeamRef `json:"team"`
	Pct  float64 `json:"pct"`
}

func (s *Store) ClosestGrids(ctx context.Context, session string) (ClosestGridsResponse, error) {
	out := ClosestGridsResponse{Session: session, Seasons: []GridSeason{}}
	var err error
	if out.AsOf, err = s.measuredAsOf(ctx, "champions.cars", "the seasons' fields are not measured yet"); err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `select season, events, weak, middle_pct, middle_lo, middle_hi, middle_rank, middle_rank_lo, middle_rank_hi,
			last_pct, last_lo, last_hi, last_rank, last_rank_lo, last_rank_hi
		from analysis.champion_field_current where session = $1 and basis = 'team' and middle_rank is not null and last_rank is not null order by season`, session)
	if err != nil {
		return out, err
	}
	at := map[int]int{}
	for rows.Next() {
		g := GridSeason{Teams: []GridTeam{}}
		m, l := &g.Middle, &g.Last
		if err := rows.Scan(&g.Season, &g.Events, &g.Weak, &m.Gap.Pct, &m.Gap.Lo, &m.Gap.Hi, &m.Rank, &m.RankLo, &m.RankHi,
			&l.Gap.Pct, &l.Gap.Lo, &l.Gap.Hi, &l.Rank, &l.RankLo, &l.RankHi); err != nil {
			rows.Close()
			return out, err
		}
		m.Seconds, l.Seconds = m.Gap.Pct*0.8, l.Gap.Pct*0.8
		at[g.Season] = len(out.Seasons)
		out.Seasons = append(out.Seasons, g)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	cars, err := s.pool.Query(ctx, `select season, team_id, team_name, gap_pct from analysis.champion_cars_current
		where session = $1 and basis = 'team' and regular order by season, gap_pct, team_id`, session)
	if err != nil {
		return out, err
	}
	defer cars.Close()
	for cars.Next() {
		var season int
		var t GridTeam
		if err := cars.Scan(&season, &t.Team.ID, &t.Team.Name, &t.Pct); err != nil {
			return out, err
		}
		if i, ok := at[season]; ok {
			out.Seasons[i].Teams = append(out.Seasons[i].Teams, t)
		}
	}
	return out, cars.Err()
}
