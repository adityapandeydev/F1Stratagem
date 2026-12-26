package history

import (
	"context"
	"sort"
	"strings"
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
		sealed()).Scan(&out.CurrentSeason); err != nil {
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
		group by st.entity_id`, sealed(), entity, circuit, from, out.CurrentSeason, to)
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
	// teams that raced with no pair of teammates, by event, and why
	NoPair []NoPair `json:"no_pair"`
}

// NoPair is a team whose two drivers did not both start a race.
type NoPair struct {
	EventKey    string `json:"event_key"`
	Round       int    `json:"round"`
	Constructor Ref    `json:"constructor"`
	Why         string `json:"why"`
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
	// the measured pace gaps of the weekend (qualifying, sprint qualifying, sprint, race)
	Gaps []PairGap `json:"gaps"`
	// why qualifying or the race has no gap, by session
	GapReasons map[string]string `json:"gap_reasons"`
}

// PairGap is one measured pace gap between teammates: B's time minus A's, so a positive gap means A was quicker.
// Qualifying: the furthest segment both set a valid time in (a dry one preferred); race and sprint: the race pace fit.
type PairGap struct {
	Session   string   `json:"session"`
	Segment   string   `json:"segment"`
	GapPct    float64  `json:"gap_pct"`
	GapS      *float64 `json:"gap_s"`
	Condition string   `json:"condition"`
	LapsA     *int     `json:"laps_a"`
	LapsB     *int     `json:"laps_b"`
	// times or sessions left out and why
	Note string `json:"note"`
	// a race gap of which one driver was in traffic most of the race: his pace has a range of more than 0.75 % either way
	Unsure bool `json:"unsure"`
}

// Teammates returns a season's head-to-heads up to an event (default: the season's latest).
func (s *Store) Teammates(ctx context.Context, season int, asOfParam string) (TeammatesResponse, error) {
	out := TeammatesResponse{Season: season, Pairs: []TeammatePair{}, NoPair: []NoPair{}}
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
		order by h.constructor_id, h.driver_a, h.driver_b, h.event_key`, sealed(), season, asOf.EventKey)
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
		r.Gaps, r.GapReasons = []PairGap{}, map[string]string{}
		p.Races = append(p.Races, r)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if err := s.pairGaps(ctx, season, asOf.EventKey, sealed(), &out); err != nil {
		return out, err
	}
	if err := s.noPairs(ctx, season, asOf.EventKey, sealed(), &out); err != nil {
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

// noPairs lists the teams of each race that have no head-to-head there: a driver who did not start, or only one entered.
func (s *Store) noPairs(ctx context.Context, season int, asOf string, sealed []string, out *TeammatesResponse) error {
	rows, err := s.pool.Query(ctx, `
		select r.event_key, r.round, r.constructor_id, max(r.constructor_name), count(*)::int,
		       coalesce(string_agg(concat_ws(' ', r.driver_given_name, r.driver_family_name), ' and ' order by r.driver_id)
		         filter (where r.position_text in ('W', 'F') or r.status ilike 'did not start%'), '')
		from analysis.event_results_current r
		where r.season = $1 and r.session = 'race' and r.event_key <= $2 and not (r.event_key = any($3))
		  and not exists (select 1 from analysis.teammate_h2h_current h where h.event_key = r.event_key and h.constructor_id = r.constructor_id)
		group by 1, 2, 3 order by 1, 4`, season, asOf, sealed)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var n NoPair
		var entered int
		var absent string
		if err := rows.Scan(&n.EventKey, &n.Round, &n.Constructor.ID, &n.Constructor.Name, &entered, &absent); err != nil {
			return err
		}
		switch {
		case absent != "":
			n.Why = absent + " did not start"
		case entered < 2:
			n.Why = "only one car was entered"
		default:
			n.Why = "no two drivers to compare"
		}
		out.NoPair = append(out.NoPair, n)
	}
	return rows.Err()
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

// pairGaps adds every race's measured teammate gaps to the pairs, and the reason when qualifying or the race has none.
func (s *Store) pairGaps(ctx context.Context, season int, asOf string, sealed []string, out *TeammatesResponse) error {
	rows, err := s.pool.Query(ctx, `
		select event_key, driver_a, driver_b, case when session = 'qualifying_1' then 'qualifying' else session end, coalesce(segment, ''), gap_pct, gap_s,
		       coalesce(fit_condition, session_condition, ''), laps_a, laps_b, coalesce(eligibility_note, '')
		from analysis.teammate_gaps_current
		where season = $1 and event_key <= $2 and not (event_key = any($3)) and session in ('qualifying', 'qualifying_1', 'sprint', 'race')
		union all
		select event_key, driver_a, driver_b, 'sprint_qualifying', segment, gap_pct, (time_b_ms - time_a_ms) / 1000,
		       condition, null, null, rejected
		from analysis.teammate_sprint_qualifying_gaps_current
		where season = $1 and event_key <= $2 and not (event_key = any($3))`, season, asOf, sealed)
	if err != nil {
		return err
	}
	defer rows.Close()
	gaps := map[string][]PairGap{}
	for rows.Next() {
		var ev, a, b string
		var g PairGap
		if err := rows.Scan(&ev, &a, &b, &g.Session, &g.Segment, &g.GapPct, &g.GapS, &g.Condition, &g.LapsA, &g.LapsB, &g.Note); err != nil {
			return err
		}
		gaps[ev+"|"+a+"|"+b] = append(gaps[ev+"|"+a+"|"+b], g)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	// who had a valid first-segment qualifying time, and who was measured in the race
	timed, raced, racesMeasured, unsure := map[string]bool{}, map[string]bool{}, map[string]bool{}, map[string]bool{}
	q, err := s.pool.Query(ctx, `
		select q.event_key, q.driver_id from analysis.qualifying_valid_times q join analysis.outputs o on o.id = q.output_id and o.current
		where q.season = $1 and q.session in ('qualifying', 'qualifying_1') and q.time_ms is not null and q.segment in ('Q1', 'Q')`, season)
	if err != nil {
		return err
	}
	for q.Next() {
		var ev, d string
		if err := q.Scan(&ev, &d); err != nil {
			q.Close()
			return err
		}
		timed[ev+"|"+d] = true
	}
	q.Close()
	rp, err := s.pool.Query(ctx, `
		select event_key, driver_id, coalesce((interval_pct_hi - interval_pct_lo) / 2, 0) > $2, false
		from analysis.race_pace_drivers_current where season = $1 and driver_id is not null
		union all
		select event_key, driver_id, true, true from analysis.race_pace_left_out_current
		where season = $1 and driver_id is not null and half_pct is not null`, season, unsureHalfPct)
	if err != nil {
		return err
	}
	for rp.Next() {
		var ev, d string
		var wide, leftOut bool
		if err := rp.Scan(&ev, &d, &wide, &leftOut); err != nil {
			rp.Close()
			return err
		}
		if racesMeasured[ev] = true; !leftOut {
			raced[ev+"|"+d] = true
		}
		unsure[ev+"|"+d] = wide
	}
	rp.Close()
	for i := range out.Pairs {
		p := &out.Pairs[i]
		for j := range p.Races {
			r := &p.Races[j]
			r.Gaps = append(r.Gaps, gaps[r.EventKey+"|"+p.A.ID+"|"+p.B.ID]...)
			for k := range r.Gaps {
				if g := &r.Gaps[k]; g.Session == "race" {
					g.Unsure = unsure[r.EventKey+"|"+p.A.ID] || unsure[r.EventKey+"|"+p.B.ID]
				}
			}
			has := func(session string) bool {
				for _, g := range r.Gaps {
					if g.Session == session {
						return true
					}
				}
				return false
			}
			missing := func(ok map[string]bool, prefix string, what string) string {
				var who []string
				for _, d := range []Ref{p.A, p.B} {
					if !ok[prefix+d.ID] {
						who = append(who, d.Name)
					}
				}
				if len(who) == 0 {
					return ""
				}
				return strings.Join(who, " and ") + " " + what
			}
			if !has("qualifying") {
				why := ""
				if r.EventKey < "1996" {
					why = "Qualifying gaps are measured from 1996, when qualifying times start."
				} else {
					why = missing(timed, r.EventKey+"|", "set no valid qualifying time")
				}
				if why == "" {
					why = "No comparable qualifying times for both drivers."
				}
				r.GapReasons["qualifying"] = why
			}
			if !has("race") {
				why := ""
				switch {
				case r.EventKey < "1996":
					why = "Race pace is measured from 1996, when lap times start."
				case !racesMeasured[r.EventKey] && r.EventKey < "2018":
					why = "Before 2018 only dry races are measured, and each driver needs enough laps: this race or one of the pair was left out."
				case !racesMeasured[r.EventKey]:
					why = "This race was not measured."
				default:
					inTraffic := false
					for _, d := range []Ref{p.A, p.B} {
						inTraffic = inTraffic || (!raced[r.EventKey+"|"+d.ID] && unsure[r.EventKey+"|"+d.ID])
					}
					if inTraffic {
						why = missing(raced, r.EventKey+"|", "drove in traffic for most of the race (the laps leave too much room for a figure)")
					} else {
						why = missing(raced, r.EventKey+"|", "had fewer than 5 green-flag laps (no pit lap, no safety car, not the first lap)")
					}
				}
				if why == "" {
					why = "The pair could not be compared in this race."
				}
				r.GapReasons["race"] = why
			}
		}
	}
	return nil
}
