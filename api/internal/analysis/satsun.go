package analysis

import (
	"context"
	"net/http"

	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// SatSunTeam is one team's qualifying and race pace at one race, each against the median team of the teams measured
// in both (so it does not matter which team was quickest on each day), and the shift: race minus qualifying. Positive:
// further back on Sunday than on Saturday.
type SatSunTeam struct {
	Team     TeamRef `json:"team"`
	QualiPct float64 `json:"quali_pct"`
	RacePct  float64 `json:"race_pct"`
	ShiftPct float64 `json:"shift_pct"`
}

type SatSunRace struct {
	EventKey string `json:"event_key"`
	Round    int    `json:"round"`
	// the race's lap (s), on which the % can be read in seconds
	LapS  float64      `json:"lap_s"`
	Teams []SatSunTeam `json:"teams"`
}

// SatSunSeason is a team's season to date: medians of its races' qualifying, race and shift figures.
type SatSunSeason struct {
	Team     TeamRef `json:"team"`
	Races    int     `json:"races"`
	QualiPct float64 `json:"quali_pct"`
	RacePct  float64 `json:"race_pct"`
	ShiftPct float64 `json:"shift_pct"`
}

type SatSunResponse struct {
	Season int     `json:"season"`
	AsOf   *string `json:"as_of"`
	// the average of the races' laps (s): one lap for the season's %
	LapS  float64        `json:"lap_s"`
	Teams []SatSunSeason `json:"teams"`
	Races []SatSunRace   `json:"races"`
}

// satSunRows: per race and team, both sessions measured (dry qualifying, a counted race), centred on the median team.
const satSunRows = `
	with paired as (
		select r.event_key, r.round, coalesce(r.team_id, '') team_id, r.team_name, r.gap_pct race, q.p_gap_pct quali, rp.percent_base_s lap
		from analysis.race_pace_teams_current r
		join analysis.race_pace_current rp on rp.session_id = r.session_id and rp.counted
		join analysis.team_quali_pace_current q on q.event_key = r.event_key and q.team_id = r.team_id
			and q.session = 'qualifying' and q.counted and q.p_gap_pct is not null
		where r.season = $1 and not (r.event_key = any($2)) and ($3::text is null or r.event_key <= $3)
	), med as (
		select event_key, percentile_cont(0.5) within group (order by race) race_m, percentile_cont(0.5) within group (order by quali) quali_m
		from paired group by 1
	)
	select b.event_key, b.round, b.team_id, b.team_name, b.quali - m.quali_m q, b.race - m.race_m r, b.lap
	from paired b join med m using (event_key)`

func (s *Store) SaturdaySunday(ctx context.Context, season int, asOf *string) (SatSunResponse, error) {
	out := SatSunResponse{Season: season, AsOf: asOf, Teams: []SatSunSeason{}, Races: []SatSunRace{}}
	rows, err := s.pool.Query(ctx, satSunRows+` order by b.round, (b.race - m.race_m) - (b.quali - m.quali_m)`, season, sealed.Events(), asOf)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var key string
		var round int
		var t SatSunTeam
		var lap float64
		if err := rows.Scan(&key, &round, &t.Team.ID, &t.Team.Name, &t.QualiPct, &t.RacePct, &lap); err != nil {
			rows.Close()
			return out, err
		}
		t.ShiftPct = t.RacePct - t.QualiPct
		if n := len(out.Races); n == 0 || out.Races[n-1].EventKey != key {
			out.Races = append(out.Races, SatSunRace{EventKey: key, Round: round, LapS: lap, Teams: []SatSunTeam{}})
		}
		out.Races[len(out.Races)-1].Teams = append(out.Races[len(out.Races)-1].Teams, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Races) == 0 {
		return out, web.Errorf(http.StatusNotFound, "not_found", "no race with both a dry qualifying and a measured race in %d", season)
	}
	for _, r := range out.Races {
		out.LapS += r.LapS / float64(len(out.Races))
	}
	teams, err := s.pool.Query(ctx, `select team_id, (array_agg(team_name order by event_key desc))[1], count(*)::int,
		percentile_cont(0.5) within group (order by q), percentile_cont(0.5) within group (order by r),
		percentile_cont(0.5) within group (order by r - q)
		from (`+satSunRows+`) x group by 1 order by 6`, season, sealed.Events(), asOf)
	if err != nil {
		return out, err
	}
	defer teams.Close()
	for teams.Next() {
		var t SatSunSeason
		if err := teams.Scan(&t.Team.ID, &t.Team.Name, &t.Races, &t.QualiPct, &t.RacePct, &t.ShiftPct); err != nil {
			return out, err
		}
		out.Teams = append(out.Teams, t)
	}
	return out, teams.Err()
}
