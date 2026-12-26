package analysis

import (
	"context"
	"net/http"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// UndercutPair is two cars within 3 s, the second stopping 1 to 5 laps after the first, all green, no long stops. Gaps:
// the first car's lap end minus the other's (positive: the first car behind), before the first in-lap and after the
// second out-lap. Kind: undercut (the first car was behind) or overcut (the later car was behind); Worked: the car that
// was behind came out ahead. GainS: seconds the first car's stop gained.
type UndercutPair struct {
	First          LapDriver `json:"first"`
	Second         LapDriver `json:"second"`
	FirstLap       int       `json:"first_lap"`
	SecondLap      int       `json:"second_lap"`
	FirstCompound  *string   `json:"first_compound"`
	SecondCompound *string   `json:"second_compound"`
	FirstFresh     *bool     `json:"first_fresh"`
	SecondFresh    *bool     `json:"second_fresh"`
	FirstPitLaneS  *float64  `json:"first_pit_lane_s"`
	SecondPitLaneS *float64  `json:"second_pit_lane_s"`
	GapBeforeS     float64   `json:"gap_before_s"`
	GapAfterS      float64   `json:"gap_after_s"`
	GainS          float64   `json:"gain_s"`
	Kind           string    `json:"kind"`
	Worked         bool      `json:"worked"`
}

// UndercutSummary counts pairs: undercuts and overcuts tried and worked, and the median seconds the first stop gained.
type UndercutSummary struct {
	Pairs           int      `json:"pairs"`
	Undercuts       int      `json:"undercuts"`
	UndercutsWorked int      `json:"undercuts_worked"`
	Overcuts        int      `json:"overcuts"`
	OvercutsWorked  int      `json:"overcuts_worked"`
	GainS           *float64 `json:"gain_s"`
	Races           int      `json:"races"`
}

type EventUndercutsResponse struct {
	Event   history.Event  `json:"event"`
	Session string         `json:"session"`
	Pairs   []UndercutPair `json:"pairs"`
	// pairs left out because one of the cars served a penalty at its stop
	WithPenalty int             `json:"with_penalty"`
	Race        UndercutSummary `json:"race"`
	// every race at this circuit from 2018 (sealed rounds left out)
	Circuit UndercutSummary `json:"circuit"`
}

// UndercutTeam: a team's undercuts (its car stopped first from behind) and overcuts (its car stopped later from behind),
// and the median seconds its first stops gained.
type UndercutTeam struct {
	Team            TeamRef  `json:"team"`
	Undercuts       int      `json:"undercuts"`
	UndercutsWorked int      `json:"undercuts_worked"`
	Overcuts        int      `json:"overcuts"`
	OvercutsWorked  int      `json:"overcuts_worked"`
	FirstStops      int      `json:"first_stops"`
	GainS           *float64 `json:"gain_s"`
}

type UndercutRace struct {
	EventKey string          `json:"event_key"`
	Round    int             `json:"round"`
	Summary  UndercutSummary `json:"summary"`
}

// undercutBest: the pairs a race needs to be named the one where stopping first gained most.
const undercutBest = 3

// bestGain: the race where the first stop gained most, of those with enough pairs; nil when none gained.
func bestGain(races []UndercutRace) *UndercutRace {
	var best *UndercutRace
	for i := range races {
		u := races[i].Summary
		if u.Pairs >= undercutBest && u.GainS != nil && *u.GainS > 0 && (best == nil || *u.GainS > *best.Summary.GainS) {
			best = &races[i]
		}
	}
	return best
}

type SeasonUndercutsResponse struct {
	Season int             `json:"season"`
	Teams  []UndercutTeam  `json:"teams"`
	Races  []UndercutRace  `json:"races"`
	All    UndercutSummary `json:"all"`
	// where stopping first gained most
	Best *UndercutRace `json:"best"`
	Odds UndercutOdds  `json:"odds"`
}

// fairPairs is pit_undercuts_current without the pairs in which a car served a penalty at its stop.
const fairPairs = `(select f.* from analysis.pit_undercuts_current f where not exists (select 1 from ` + penaltyStops + ` sv
	where sv.session_id = f.session_id and (sv.driver_number, sv.lap) in ((f.first_number, f.first_lap), (f.second_number, f.second_lap))))`

const undercutSummary = `count(u.event_key)::int, (count(*) filter (where gap_before_s > 0))::int,
	(count(*) filter (where gap_before_s > 0 and gap_after_s < 0))::int, (count(*) filter (where gap_before_s <= 0))::int,
	(count(*) filter (where gap_before_s <= 0 and gap_after_s > 0))::int,
	percentile_cont(0.5) within group (order by gap_before_s - gap_after_s), count(distinct u.event_key)::int`

func scanSummary(row interface{ Scan(...any) error }, u *UndercutSummary) error {
	return row.Scan(&u.Pairs, &u.Undercuts, &u.UndercutsWorked, &u.Overcuts, &u.OvercutsWorked, &u.GainS, &u.Races)
}

func (s *Store) EventUndercuts(ctx context.Context, event, session string) (EventUndercutsResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return EventUndercutsResponse{}, err
	}
	out := EventUndercutsResponse{Event: ev, Session: session, Pairs: []UndercutPair{}}
	var measured bool
	if err := s.pool.QueryRow(ctx, `select exists (select 1 from analysis.outputs o where o.kind = 'pits.undercuts' and o.current
		and o.scope_key = (select session_id from analysis.pit_stops_current where event_key = $1 and session = $2 limit 1))`, event, session).Scan(&measured); err != nil {
		return out, err
	}
	if !measured {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no %s undercuts measured for %s", session, event)
	}
	rows, err := s.pool.Query(ctx, `
		select coalesce(first_id, first_code), first_code, first_number, coalesce(first_team_id, ''), first_team_name,
		       coalesce(second_id, second_code), second_code, second_number, coalesce(second_team_id, ''), second_team_name,
		       first_lap, second_lap, first_compound, second_compound, first_fresh, second_fresh, first_pit_lane_s, second_pit_lane_s,
		       gap_before_s, gap_after_s
		from `+fairPairs+` u where event_key = $1 and session = $2 order by first_lap, second_lap`, event, session)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var p UndercutPair
		if err := rows.Scan(&p.First.ID, &p.First.Code, &p.First.Number, &p.First.Team.ID, &p.First.Team.Name,
			&p.Second.ID, &p.Second.Code, &p.Second.Number, &p.Second.Team.ID, &p.Second.Team.Name,
			&p.FirstLap, &p.SecondLap, &p.FirstCompound, &p.SecondCompound, &p.FirstFresh, &p.SecondFresh, &p.FirstPitLaneS, &p.SecondPitLaneS,
			&p.GapBeforeS, &p.GapAfterS); err != nil {
			rows.Close()
			return out, err
		}
		p.GainS = p.GapBeforeS - p.GapAfterS
		if p.GapBeforeS > 0 {
			p.Kind, p.Worked = "undercut", p.GapAfterS < 0
		} else {
			p.Kind, p.Worked = "overcut", p.GapAfterS > 0
		}
		out.Pairs = append(out.Pairs, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if err := scanSummary(s.pool.QueryRow(ctx, `select `+undercutSummary+` from `+fairPairs+` u
		where event_key = $1 and session = $2`, event, session), &out.Race); err != nil {
		return out, err
	}
	err = scanSummary(s.pool.QueryRow(ctx, `select `+undercutSummary+` from `+fairPairs+` u
		where u.session = 'race' and not (u.event_key = any($2)) and u.event_key in
		(select event_key from analysis.event_results_current where circuit_id = $1)`, ev.CircuitID, sealed.Events()), &out.Circuit)
	if err != nil {
		return out, err
	}
	err = s.pool.QueryRow(ctx, `select count(*)::int - $3 from analysis.pit_undercuts_current where event_key = $1 and session = $2`,
		event, session, len(out.Pairs)).Scan(&out.WithPenalty)
	return out, err
}

func (s *Store) SeasonUndercuts(ctx context.Context, season int) (SeasonUndercutsResponse, error) {
	out := SeasonUndercutsResponse{Season: season, Teams: []UndercutTeam{}, Races: []UndercutRace{}}
	rows, err := s.pool.Query(ctx, `
		with u as (select * from `+fairPairs+` f where season = $1 and session = 'race' and not (event_key = any($2))),
		cars as (
			select coalesce(first_team_id, '') team, first_team_name team_name, event_key, gap_before_s > 0 und, gap_before_s > 0 and gap_after_s < 0 und_ok,
			       false ov, false ov_ok, true first, gap_before_s - gap_after_s gain from u
			union all
			select coalesce(second_team_id, ''), second_team_name, event_key, false, false, gap_before_s <= 0, gap_before_s <= 0 and gap_after_s > 0,
			       false, null from u)
		select team, (array_agg(team_name order by event_key desc))[1], (count(*) filter (where und))::int, (count(*) filter (where und_ok))::int,
		       (count(*) filter (where ov))::int, (count(*) filter (where ov_ok))::int, (count(*) filter (where first))::int,
		       percentile_cont(0.5) within group (order by gain)
		from cars group by team order by 8 desc nulls last`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var t UndercutTeam
		if err := rows.Scan(&t.Team.ID, &t.Team.Name, &t.Undercuts, &t.UndercutsWorked, &t.Overcuts, &t.OvercutsWorked, &t.FirstStops, &t.GainS); err != nil {
			rows.Close()
			return out, err
		}
		out.Teams = append(out.Teams, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	races, err := s.pool.Query(ctx, `select r.event_key, r.round, `+undercutSummary+`
		from (select distinct event_key, round from analysis.pit_stops_current where season = $1 and session = 'race' and not (event_key = any($2))) r
		left join `+fairPairs+` u on u.event_key = r.event_key and u.session = 'race'
		group by 1, 2 order by 2`, season, sealed.Events())
	if err != nil {
		return out, err
	}
	for races.Next() {
		var r UndercutRace
		u := &r.Summary
		if err := races.Scan(&r.EventKey, &r.Round, &u.Pairs, &u.Undercuts, &u.UndercutsWorked, &u.Overcuts, &u.OvercutsWorked, &u.GainS, &u.Races); err != nil {
			races.Close()
			return out, err
		}
		out.Races = append(out.Races, r)
	}
	races.Close()
	if err := races.Err(); err != nil {
		return out, err
	}
	if len(out.Races) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no undercuts for %d", season)
	}
	err = scanSummary(s.pool.QueryRow(ctx, `select `+undercutSummary+` from `+fairPairs+` u
		where season = $1 and session = 'race' and not (event_key = any($2))`, season, sealed.Events()), &out.All)
	if err != nil {
		return out, err
	}
	out.Best = bestGain(out.Races)
	out.Odds, err = s.undercutOdds(ctx, season)
	return out, err
}
