package analysis

import (
	"context"

	"github.com/aditya/f1stratagem/api/internal/sealed"
)

const skillCols = `s.driver_id, s.event_key, s.season, s.seen, s.comparisons, s.skill_pct, s.skill_sd_pct, s.wet_adjustment_pct,
	s.wet_adjustment_sd_pct, r.constructor_id, r.constructor_name`

// skillJoin adds the driver's team at that weekend (from the Grand Prix entry).
const skillJoin = `from analysis.driver_skills_current s
	left join lateral (select constructor_id, constructor_name from analysis.event_results_current e
	                   where e.event_key = s.event_key and e.driver_id = s.driver_id and e.session = 'race' limit 1) r on true`

type skillScan struct {
	p              SkillPoint
	driverID       string
	teamID, teamNm *string
}

func (k *skillScan) dest() []any {
	p := &k.p
	return []any{&k.driverID, &p.Event, &p.Season, &p.Seen, &p.Comparisons, &p.SkillPct, &p.SkillSDPct, &p.WetAdjustmentPct,
		&p.WetAdjustmentSDPct, &k.teamID, &k.teamNm}
}

// point: a driver with no comparison before the weekend has no prior estimate; the model's starting point is not shown.
func (k *skillScan) point() SkillPoint {
	p := k.p
	if k.teamID != nil {
		name := *k.teamID
		if k.teamNm != nil {
			name = *k.teamNm
		}
		p.Team = &TeamRef{ID: *k.teamID, Name: name}
	}
	if !p.Seen {
		p.SkillPct, p.SkillSDPct, p.WetAdjustmentPct, p.WetAdjustmentSDPct = nil, nil, nil, nil
	}
	return p
}

// SkillsEvent: every entrant's skill before a weekend.
func (s *Store) SkillsEvent(ctx context.Context, m measure, event string) (SkillsEventResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return SkillsEventResponse{}, err
	}
	rows, err := s.pool.Query(ctx, `select `+skillCols+` `+skillJoin+`
		where s.kind = $1 and s.event_key = $2 order by s.skill_pct nulls last, s.driver_id`, m.stored, event)
	if err != nil {
		return SkillsEventResponse{}, err
	}
	defer rows.Close()
	var scans []skillScan
	var ids []string
	for rows.Next() {
		var k skillScan
		if err := rows.Scan(k.dest()...); err != nil {
			return SkillsEventResponse{}, err
		}
		scans = append(scans, k)
		ids = append(ids, k.driverID)
	}
	if err := rows.Err(); err != nil {
		return SkillsEventResponse{}, err
	}
	if len(scans) == 0 {
		return SkillsEventResponse{}, notFound("no %s for %s", m.Key, event)
	}
	names, err := s.driverNames(ctx, ids)
	if err != nil {
		return SkillsEventResponse{}, err
	}
	out := SkillsEventResponse{Measure: m.ref(), Event: ev, Rows: []SkillRow{}}
	for _, k := range scans {
		p := k.point()
		out.Rows = append(out.Rows, SkillRow{Driver: driver(names, k.driverID), Team: p.Team, Seen: p.Seen, Comparisons: p.Comparisons,
			SkillPct: p.SkillPct, SkillSDPct: p.SkillSDPct, WetAdjustmentPct: p.WetAdjustmentPct, WetAdjustmentSDPct: p.WetAdjustmentSDPct})
	}
	return out, nil
}

// SkillsDriver: a driver's skill before every weekend they entered (optionally one season).
func (s *Store) SkillsDriver(ctx context.Context, m measure, id string, season int) (SkillsDriverResponse, error) {
	rows, err := s.pool.Query(ctx, `select `+skillCols+` `+skillJoin+`
		where s.kind = $1 and s.driver_id = $2 and ($3 = 0 or s.season = $3) and not (s.event_key = any($4))
		order by s.event_key`, m.stored, id, season, sealed.Events())
	if err != nil {
		return SkillsDriverResponse{}, err
	}
	defer rows.Close()
	out := SkillsDriverResponse{Measure: m.ref(), Points: []SkillPoint{}}
	for rows.Next() {
		var k skillScan
		if err := rows.Scan(k.dest()...); err != nil {
			return out, err
		}
		out.Points = append(out.Points, k.point())
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(out.Points) == 0 {
		return out, notFound("no %s for driver %s", m.Key, id)
	}
	names, err := s.driverNames(ctx, []string{id})
	if err != nil {
		return out, err
	}
	out.Driver = driver(names, id)
	return out, nil
}
