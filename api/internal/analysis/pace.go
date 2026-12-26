package analysis

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// paceCols are the published columns of a measurement row (internal method labels and diagnostics are not served).
const paceCols = `team_id, coalesce(input, ''), counted, gap_pct, gap_s, lo80_pct, hi80_pct, coalesce(interval_reference, ''),
	p_quickest, rank_lo80, rank_hi80, strongly_linked, coalesce(flags, ''), coalesce(drivers, ''),
	coalesce(segment_or_basis, ''), w_qualifying`

type paceScan struct {
	row                      PaceRow
	teamID, flags, ds, event string
}

func (p *paceScan) dest() []any {
	r := &p.row
	return []any{&p.teamID, &r.Input, &r.Counted, &r.GapPct, &r.GapS, &r.Lo80Pct, &r.Hi80Pct, &r.IntervalReference,
		&r.PQuickest, &r.RankLo80, &r.RankHi80, &r.StronglyLinked, &p.flags, &p.ds, &r.Basis, &r.WQualifying}
}

func splitList(s string) []string {
	out := []string{}
	for _, f := range strings.Split(s, ",") {
		if f = strings.TrimSpace(f); f != "" {
			out = append(out, f)
		}
	}
	return out
}

// splitFlags: flags are separated by "; " outside parentheses (a flag may hold "; " in its parentheses).
func splitFlags(s string) []string {
	out := []string{}
	depth, start := 0, 0
	add := func(f string) {
		if f = strings.TrimSpace(f); f != "" {
			out = append(out, f)
		}
	}
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '(':
			depth++
		case ')':
			depth--
		case ';':
			if depth == 0 {
				add(s[start:i])
				start = i + 1
			}
		}
	}
	add(s[start:])
	return out
}

// finish fills team and driver names; drivers are stored as "id" or "id:segment".
func (s *Store) finish(ctx context.Context, scans []paceScan, names map[string]string) ([]PaceRow, error) {
	var ids []string
	for _, p := range scans {
		for _, d := range splitList(p.ds) {
			id, _, _ := strings.Cut(d, ":")
			ids = append(ids, id)
		}
	}
	drivers, err := s.driverNames(ctx, ids)
	if err != nil {
		return nil, err
	}
	out := make([]PaceRow, 0, len(scans))
	for _, p := range scans {
		r := p.row
		r.Team = team(names, p.teamID)
		r.Flags = splitFlags(p.flags)
		r.Drivers = []DriverRef{}
		for _, d := range splitList(p.ds) {
			id, seg, _ := strings.Cut(d, ":")
			ref := driver(drivers, id)
			ref.Segment = seg
			r.Drivers = append(r.Drivers, ref)
		}
		out = append(out, r)
	}
	return out, nil
}

func (s *Store) paceRows(ctx context.Context, where string, args ...any) ([]paceScan, error) {
	rows, err := s.pool.Query(ctx, `select `+paceCols+`, event_key from analysis.measure_events where `+where+
		` and published order by event_key, gap_pct nulls last, team_id, input`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []paceScan
	for rows.Next() {
		var p paceScan
		if err := rows.Scan(append(p.dest(), &p.event)...); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// PaceEvent: a measure's card at one weekend.
func (s *Store) PaceEvent(ctx context.Context, m measure, st site, event string) (PaceEventResponse, error) {
	ev, err := s.history.EventByKey(ctx, event)
	if err != nil {
		return PaceEventResponse{}, err
	}
	card, output, err := s.card(ctx, m.stored, event)
	if err != nil {
		return PaceEventResponse{}, err
	}
	names, err := s.teamNames(ctx, event, 0)
	if err != nil {
		return PaceEventResponse{}, err
	}
	scans, err := s.paceRows(ctx, `output_id = $1 and measure = $2 and event_key = $3`, output, m.stored, event)
	if err != nil {
		return PaceEventResponse{}, err
	}
	rows, err := s.finish(ctx, scans, names)
	if err != nil {
		return PaceEventResponse{}, err
	}
	reasons, err := s.reasons(ctx, st, m.stored, output, event, names)
	if err != nil {
		return PaceEventResponse{}, err
	}
	reasons = append(reasons, st.wording.raceNote(event, m.Session)...)
	return PaceEventResponse{Measure: m.ref(), Event: ev, Card: card, Rows: rows, Reasons: reasons}, nil
}

// PaceSeason: the season table as of an event (empty: the latest), every view.
func (s *Store) PaceSeason(ctx context.Context, m measure, season int, asOf string) (PaceSeasonResponse, error) {
	stored := m.stored + " / season"
	keys, err := s.pool.Query(ctx, `
		select event_key from analysis.cards_current where measure = $1 and card_key like $2 and not (event_key = any($3))
		order by event_key`, stored, itoa(season)+" as of %", sealed.Events())
	if err != nil {
		return PaceSeasonResponse{}, err
	}
	defer keys.Close()
	var asOfs []string
	for keys.Next() {
		var k string
		if err := keys.Scan(&k); err != nil {
			return PaceSeasonResponse{}, err
		}
		asOfs = append(asOfs, k)
	}
	if err := keys.Err(); err != nil {
		return PaceSeasonResponse{}, err
	}
	if len(asOfs) == 0 {
		return PaceSeasonResponse{}, notFound("no %s season table for %d", m.Key, season)
	}
	if asOf == "" {
		asOf = asOfs[len(asOfs)-1]
	} else if !contains(asOfs, asOf) {
		return PaceSeasonResponse{}, web.Errorf(http.StatusUnprocessableEntity, "invalid_as_of", "no %s season table for %d as of %s", m.Key, season, asOf)
	}
	ev, err := s.history.EventByKey(ctx, asOf)
	if err != nil {
		return PaceSeasonResponse{}, err
	}
	card, output, err := s.card(ctx, stored, itoa(season)+" as of "+asOf)
	if err != nil {
		return PaceSeasonResponse{}, err
	}
	names, err := s.teamNames(ctx, "", season)
	if err != nil {
		return PaceSeasonResponse{}, err
	}
	rows, err := s.pool.Query(ctx, `
		select view, team_id, events, events_in_view, mean_pct, median_pct, mean_s, median_s, rebased_mean_pct,
		       rebased_median_pct, rebased_mean_s, rebased_median_s
		from analysis.measure_season where output_id = $1 and measure = $2 and season = $3 and as_of_event = $4
		order by view, rebased_median_pct nulls last, team_id`, output, m.stored, season, asOf)
	if err != nil {
		return PaceSeasonResponse{}, err
	}
	defer rows.Close()
	out := PaceSeasonResponse{Measure: m.ref(), Season: season, AsOf: ev, AsOfEvents: asOfs, Card: card, Views: []PaceSeasonView{}}
	for rows.Next() {
		var view, teamID string
		var r PaceSeasonRow
		if err := rows.Scan(&view, &teamID, &r.Events, &r.EventsInView, &r.MeanPct, &r.MedianPct, &r.MeanS, &r.MedianS,
			&r.RebasedMeanPct, &r.RebasedMedianPct, &r.RebasedMeanS, &r.RebasedMedianS); err != nil {
			return out, err
		}
		r.Team = team(names, teamID)
		if n := len(out.Views); n == 0 || out.Views[n-1].View != view {
			out.Views = append(out.Views, PaceSeasonView{View: view, Rows: []PaceSeasonRow{}})
		}
		out.Views[len(out.Views)-1].Rows = append(out.Views[len(out.Views)-1].Rows, r)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	var p Publication
	err = s.pool.QueryRow(ctx, `
		select publishable, coalesce(rule, ''), share, team_events, published_team_events, teams, teams_published
		from analysis.measure_publication where measure = $1 and season = $2 and output_id = $3`, m.stored, season, output).
		Scan(&p.Publishable, &p.Rule, &p.Share, &p.TeamEvents, &p.PublishedTeamEvents, &p.Teams, &p.TeamsPublished)
	switch {
	case err == nil:
		out.Publication = &p
	case !errors.Is(err, pgx.ErrNoRows):
		return out, err
	}
	return out, nil
}

// PaceSeasonEvents: every weekend's current published rows of a season, for season charts.
func (s *Store) PaceSeasonEvents(ctx context.Context, m measure, season int) (PaceSeasonEventsResponse, error) {
	rows, err := s.pool.Query(ctx, `
		select c.event_key, c.status, c.output_id from analysis.cards_current c
		where c.measure = $1 and c.event_key like $2 and not (c.event_key = any($3)) order by c.event_key`,
		m.stored, itoa(season)+"-%", sealed.Events())
	if err != nil {
		return PaceSeasonEventsResponse{}, err
	}
	defer rows.Close()
	out := PaceSeasonEventsResponse{Measure: m.ref(), Season: season, Events: []PaceSeasonEvent{}}
	type cardRow struct {
		key, status string
	}
	var cards []cardRow
	var keys []string
	var outputs []int64
	for rows.Next() {
		var c cardRow
		var id int64
		if err := rows.Scan(&c.key, &c.status, &id); err != nil {
			return out, err
		}
		cards = append(cards, c)
		keys = append(keys, c.key)
		outputs = append(outputs, id)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	if len(cards) == 0 {
		return out, notFound("no %s cards in %d", m.Key, season)
	}
	names, err := s.teamNames(ctx, "", season)
	if err != nil {
		return out, err
	}
	events, err := s.history.PublishedEvents(ctx, keys)
	if err != nil {
		return out, err
	}
	scans, err := s.paceRows(ctx, `measure = $1 and (output_id,event_key) in (select * from unnest($2::bigint[], $3::text[]))`, m.stored, outputs, keys)
	if err != nil {
		return out, err
	}
	points, err := s.finish(ctx, scans, names)
	if err != nil {
		return out, err
	}
	byEvent := make(map[string][]PaceSeasonEventRow)
	for i, row := range againstOwn(points) {
		byEvent[scans[i].event] = append(byEvent[scans[i].event], row)
	}
	for _, c := range cards {
		ev, ok := events[c.key]
		if !ok {
			continue
		}
		rows := byEvent[c.key]
		if rows == nil {
			rows = []PaceSeasonEventRow{}
		}
		out.Events = append(out.Events, PaceSeasonEvent{Event: ev, Status: c.status, Rows: rows})
	}
	return out, nil
}

// againstOwn sets each team's gap at a weekend against its mean over the weekends counted in the season.
func againstOwn(rows []PaceRow) []PaceSeasonEventRow {
	type sum struct {
		pct, s   float64
		nPct, nS int
	}
	sums := map[string]*sum{}
	for _, r := range rows {
		if !r.Counted {
			continue
		}
		t := sums[r.Team.ID]
		if t == nil {
			t = &sum{}
			sums[r.Team.ID] = t
		}
		if r.GapPct != nil {
			t.pct, t.nPct = t.pct+*r.GapPct, t.nPct+1
		}
		if r.GapS != nil {
			t.s, t.nS = t.s+*r.GapS, t.nS+1
		}
	}
	out := make([]PaceSeasonEventRow, len(rows))
	for i, r := range rows {
		out[i].PaceRow = r
		t := sums[r.Team.ID]
		if t == nil {
			continue
		}
		if r.GapPct != nil && t.nPct > 0 {
			d := *r.GapPct - t.pct/float64(t.nPct)
			out[i].OwnPct = &d
		}
		if r.GapS != nil && t.nS > 0 {
			d := *r.GapS - t.s/float64(t.nS)
			out[i].OwnS = &d
		}
	}
	return out
}

func contains(xs []string, x string) bool {
	for _, v := range xs {
		if v == x {
			return true
		}
	}
	return false
}
