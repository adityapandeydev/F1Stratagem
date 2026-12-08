package history

import (
	"context"
	"sort"
)

// ---- circuit leaderboards ------------------------------------------------------------

// CircuitLeaderboard is every driver's (or constructor's) record at a circuit over a range
// of seasons.
type CircuitLeaderboard struct {
	CircuitID string `json:"circuit_id"`
	Entity    string `json:"entity"`
	From      int    `json:"from"`
	To        int    `json:"to"`
	// the newest season with results: its entrants are current
	CurrentSeason int             `json:"current_season"`
	Rows          []CircuitRecord `json:"rows"`
}

// CircuitRecord is one driver's or constructor's figures at the circuit.
type CircuitRecord struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	LastSeason int    `json:"last_season"`
	// raced in the current season (anywhere)
	Current bool   `json:"current"`
	Counts  Counts `json:"counts"`
}

// CircuitLeaderboard sums the event statistics of the circuit's races in [from, to].
func (s *Store) CircuitLeaderboard(ctx context.Context, circuit, entity string, from, to int) (CircuitLeaderboard, error) {
	out := CircuitLeaderboard{CircuitID: circuit, Entity: entity, From: from, To: to, Rows: []CircuitRecord{}}
	if err := s.pool.QueryRow(ctx, `select coalesce(max(season), 0) from analysis.stats_current where `+notSealed,
		sealed).Scan(&out.CurrentSeason); err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, `
		select st.entity_id, (array_agg(st.entity_name order by st.event_key desc))[1], max(st.season)::int,
		       st.entity_id in (select entity_id from analysis.stats_current where entity_type = $2 and scope = 'event'
		                        and season = $5 and not (event_key = any($1))),
		       sum(entries)::int, sum(starts)::int, sum(wins)::int, sum(podiums)::int, sum(poles)::int,
		       case when bool_and(fastest_laps is not null) then sum(fastest_laps)::int end, sum(points)::float8,
		       sum(points_finishes)::int, sum(classified)::int, sum(retirements)::int, sum(disqualifications)::int,
		       sum(st.laps)::bigint, sum(sprint_starts)::int, sum(sprint_wins)::int, sum(sprint_podiums)::int, sum(one_twos)::int,
		       0, 0, min(best_finish), min(best_grid), sum(top10s)::int, sum(finish_sum)::bigint, sum(finish_n)::int,
		       sum(grid_sum)::bigint, sum(grid_n)::int, sum(quali_sum)::bigint, sum(quali_n)::int, sum(gained_sum)::bigint,
		       sum(gained_n)::int, max(worst_finish), sum(car_starts)::int
		from analysis.stats_current st
		join analysis.event_circuits_current ec on ec.event_key = st.event_key
		where not (st.event_key = any($1)) and st.entity_type = $2 and st.scope = 'event' and ec.circuit_id = $3
		  and st.season between $4 and $6
		group by st.entity_id`, sealed, entity, circuit, from, out.CurrentSeason, to)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var r CircuitRecord
		if err := rows.Scan(append([]any{&r.ID, &r.Name, &r.LastSeason, &r.Current}, r.Counts.dest()...)...); err != nil {
			return out, err
		}
		out.Rows = append(out.Rows, r)
	}
	sort.SliceStable(out.Rows, func(i, j int) bool {
		a, b := out.Rows[i].Counts, out.Rows[j].Counts
		if a.Wins != b.Wins {
			return a.Wins > b.Wins
		}
		if a.Podiums != b.Podiums {
			return a.Podiums > b.Podiums
		}
		return a.Points > b.Points
	})
	return out, rows.Err()
}

// ---- teammate head-to-heads ----------------------------------------------------------

// TeammatesResponse is a season's teammate head-to-heads, team by team.
type TeammatesResponse struct {
	Season int            `json:"season"`
	AsOf   string         `json:"as_of_event"`
	Pairs  []TeammatePair `json:"pairs"`
}

// TeammatePair is two drivers of one constructor over the season's races they shared.
type TeammatePair struct {
	Constructor Ref `json:"constructor"`
	A           Ref `json:"a"`
	B           Ref `json:"b"`
	// races won by each, and races left undecided (a missing position, or not both classified)
	Quali Tally2 `json:"quali"`
	Race  Tally2 `json:"race"`
	// the current run of the latest decided races won by one driver (undecided races skipped)
	QualiStreak *Streak    `json:"quali_streak"`
	RaceStreak  *Streak    `json:"race_streak"`
	Races       []PairRace `json:"races"`
}

// Tally2 counts a pair's decisions.
type Tally2 struct {
	A         int `json:"a"`
	B         int `json:"b"`
	Undecided int `json:"undecided"`
}

// Streak is a driver's run of wins over the teammate.
type Streak struct {
	Driver string `json:"driver"`
	Count  int    `json:"count"`
}

// PairRace is one race of a pair.
type PairRace struct {
	EventKey    string  `json:"event_key"`
	Round       int     `json:"round"`
	QualiBasis  *string `json:"quali_basis"`
	QualiWinner *string `json:"quali_winner"`
	QualiReason string  `json:"quali_reason"`
	RaceWinner  *string `json:"race_winner"`
	RaceReason  string  `json:"race_reason"`
}

// Teammates returns a season's head-to-heads up to an event (default: the season's latest).
func (s *Store) Teammates(ctx context.Context, season int, asOfParam string) (TeammatesResponse, error) {
	out := TeammatesResponse{Season: season, Pairs: []TeammatePair{}}
	asOf, err := s.asOf(ctx, asOfParam, season)
	if err != nil {
		return out, err
	}
	out.AsOf = asOf.EventKey
	rows, err := s.pool.Query(ctx, `
		select h.constructor_id, h.constructor_name, h.driver_a, h.driver_b, h.event_key, h.round, h.quali_basis,
		       h.quali_winner, h.quali_reason, h.race_winner, h.race_reason,
		       coalesce((select fullname from (select coalesce(driver_given_name, '') || ' ' || coalesce(driver_family_name, '') fullname
		         from analysis.event_results_current r where r.event_key = h.event_key and r.driver_id = h.driver_a limit 1) x), h.driver_a),
		       coalesce((select fullname from (select coalesce(driver_given_name, '') || ' ' || coalesce(driver_family_name, '') fullname
		         from analysis.event_results_current r where r.event_key = h.event_key and r.driver_id = h.driver_b limit 1) x), h.driver_b)
		from analysis.teammate_h2h_current h
		where not (h.event_key = any($1)) and h.season = $2 and h.event_key <= $3
		order by h.constructor_id, h.driver_a, h.driver_b, h.event_key`, sealed, season, asOf.EventKey)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	idx := map[string]int{}
	for rows.Next() {
		var c, cn, a, b, an, bn string
		var r PairRace
		if err := rows.Scan(&c, &cn, &a, &b, &r.EventKey, &r.Round, &r.QualiBasis, &r.QualiWinner, &r.QualiReason,
			&r.RaceWinner, &r.RaceReason, &an, &bn); err != nil {
			return out, err
		}
		k := c + "|" + a + "|" + b
		i, ok := idx[k]
		if !ok {
			i = len(out.Pairs)
			idx[k] = i
			out.Pairs = append(out.Pairs, TeammatePair{Constructor: Ref{ID: c, Name: cn}, A: Ref{ID: a, Name: an}, B: Ref{ID: b, Name: bn}, Races: []PairRace{}})
		}
		p := &out.Pairs[i]
		p.Constructor.Name = cn // the latest name in the season
		count := func(t *Tally2, winner *string) {
			switch {
			case winner == nil:
				t.Undecided++
			case *winner == a:
				t.A++
			default:
				t.B++
			}
		}
		count(&p.Quali, r.QualiWinner)
		count(&p.Race, r.RaceWinner)
		p.Races = append(p.Races, r)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	for i := range out.Pairs {
		p := &out.Pairs[i]
		p.QualiStreak = streak(p.Races, func(r PairRace) *string { return r.QualiWinner })
		p.RaceStreak = streak(p.Races, func(r PairRace) *string { return r.RaceWinner })
	}
	// most races together first, then by constructor
	sort.SliceStable(out.Pairs, func(i, j int) bool { return len(out.Pairs[i].Races) > len(out.Pairs[j].Races) })
	return out, nil
}

func streak(races []PairRace, winner func(PairRace) *string) *Streak {
	var s *Streak
	for i := len(races) - 1; i >= 0; i-- {
		w := winner(races[i])
		if w == nil {
			continue
		}
		if s == nil {
			s = &Streak{Driver: *w}
		}
		if *w != s.Driver {
			break
		}
		s.Count++
	}
	return s
}
