package analysis

import (
	"context"
	"strconv"
)

// Teammate pairs with 15 counted sessions together or more since 1996, from the closest to the most one-sided. All figures come
// from the analysis output (teammates.pairs).

// roundLapS: figures over many seasons and calendars are read in seconds on one lap of this length, so that nobody looks further
// apart only for having raced on longer circuits.
const roundLapS = 90.0

type TeammatePairsResponse struct {
	AsOf    string `json:"as_of_event"`
	Session string `json:"session"`
	// the lap (s) on which the % can be read in seconds
	LapS float64 `json:"lap_s"`
	// the most one-sided pair first
	Pairs []TeammatePair `json:"pairs"`
}

// TeammatePair: the quicker driver (A) and the other. Gap: A's lead in % of lap time, pulled towards level by its uncertainty
// (80 % range; below zero the other driver could be the quicker one).
type TeammatePair struct {
	A     DriverRef `json:"a"`
	B     DriverRef `json:"b"`
	First int       `json:"first"`
	Last  int       `json:"last"`
	// the season of most sessions together and its team (the colour)
	MainSeason int     `json:"main_season"`
	Team       TeamRef `json:"team"`
	// every team they shared, in order
	Teams    []TeamRef `json:"teams"`
	Sessions int       `json:"sessions"`
	// the sessions in which A was ahead
	Ahead int    `json:"ahead"`
	Gap   Ranged `json:"gap"`
	// 1 = the largest gap; 1 = surest to be close
	OneSided int `json:"one_sided_rank"`
	Closest  int `json:"closest_rank"`
}

func (s *Store) TeammatePairs(ctx context.Context, session string) (TeammatePairsResponse, error) {
	out := TeammatePairsResponse{Session: session, LapS: roundLapS, Pairs: []TeammatePair{}}
	var err error
	if out.AsOf, err = s.measuredAsOf(ctx, "teammates.pairs", "the teammate pairs are not measured yet"); err != nil {
		return out, err
	}
	_, names, _, teams, err := s.seats(ctx, 1996)
	if err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `select driver_a, driver_b, first_season, last_season, main_season, team_id, teams, sessions, ahead, gap_pct, gap_lo, gap_hi,
			one_sided_rank, closest_rank from analysis.teammate_pairs_current where session = $1 order by one_sided_rank`, session)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var p TeammatePair
		var shared []string
		if err := rows.Scan(&p.A.ID, &p.B.ID, &p.First, &p.Last, &p.MainSeason, &p.Team.ID, &shared, &p.Sessions, &p.Ahead, &p.Gap.Pct, &p.Gap.Lo, &p.Gap.Hi,
			&p.OneSided, &p.Closest); err != nil {
			return out, err
		}
		p.A.Name, p.B.Name, p.Teams = names[p.A.ID], names[p.B.ID], []TeamRef{}
		for _, id := range shared {
			t := TeamRef{ID: id, Name: id}
			for y := p.First; y <= p.Last; y++ {
				if n, ok := teams[id+"|"+strconv.Itoa(y)]; ok {
					t.Name = n
					break
				}
			}
			p.Teams = append(p.Teams, t)
			if id == p.Team.ID {
				p.Team.Name = t.Name
			}
		}
		out.Pairs = append(out.Pairs, p)
	}
	return out, rows.Err()
}
