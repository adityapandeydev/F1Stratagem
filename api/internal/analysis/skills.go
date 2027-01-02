package analysis

const skillCols = `s.driver_id, s.event_key, s.season, s.seen, s.comparisons, s.skill_pct, s.skill_sd_pct, s.wet_adjustment_pct,
	s.wet_adjustment_sd_pct, r.constructor_id, r.constructor_name`

// skillJoin adds the driver's team at that weekend (from the Grand Prix entry).
const skillJoin = `from analysis.driver_skills_current s
	left join lateral (select constructor_id, constructor_name from analysis.event_results_current e
	                   where e.event_key = s.event_key and e.driver_id = s.driver_id and e.session = 'race' limit 1) r on true`

// SkillPoint is a driver's skill before a weekend, from teammate comparisons made before it (percent of lap time; lower
// is quicker). Seen false: no prior estimate (never compared with a teammate before), and the skill fields are null.
type SkillPoint struct {
	Event              string
	Season             int
	Team               *TeamRef
	Seen               bool
	Comparisons        int
	SkillPct           *float64
	SkillSDPct         *float64
	WetAdjustmentPct   *float64
	WetAdjustmentSDPct *float64
}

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
