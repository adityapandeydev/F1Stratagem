package history

import (
	"context"
	"fmt"
	"math"
	"slices"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"
)

// The records of the drivers, constructors, engines and nations since 1950. The analysis output records.all holds them, worked
// out again after every race; here they are put together for the page.

// RecordsResponse is everything the page of one kind shows before a record is opened.
type RecordsResponse struct {
	Kind string `json:"kind"`
	AsOf Event  `json:"as_of"`
	// in the order of the page
	Records []Record `json:"records"`
	// what the latest races of the season changed, and the record nearest to a change
	News []RecordNews `json:"news"`
	// drivers only: the age at every first
	Firsts []RecordFirst `json:"firsts"`
	// the fewest starts to every number of wins, podiums, poles and finishes in the points
	Quickest []RecordQuickest `json:"quickest"`
}

// RecordPerson is a driver, constructor, engine or nation. Team and season: the colour they are drawn in, a driver's from
// the team they won most with (started most for, without a win).
type RecordPerson struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Team   *Ref   `json:"team"`
	Season int    `json:"season"`
	// started a race of the latest season
	Racing bool `json:"racing"`
}

// RecordValue is a figure; an age or a span also in full years and days.
type RecordValue struct {
	Value float64 `json:"value"`
	Years *int    `json:"years"`
	Days  *int    `json:"days"`
}

// RecordPlace is somebody's figure of a record. Event: the race that brought it; from: the first race of a run or span.
type RecordPlace struct {
	Place  int          `json:"place"`
	Person RecordPerson `json:"person"`
	Value  RecordValue  `json:"value"`
	Event  Event        `json:"event"`
	From   *Event       `json:"from"`
	// the team or circuit it was done with or at; a season as its number
	With *RecordWith `json:"with"`
}

type RecordWith struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
	Name string `json:"name"`
	// a season: its races so far
	Races *int `json:"races"`
}

// Record is one record with its holder.
type Record struct {
	ID    string `json:"id"`
	Group string `json:"group"`
	Title string `json:"title"`
	// count, points, age or span
	Unit string `json:"unit"`
	// the smallest value holds it
	Lowest bool        `json:"lowest"`
	Holder RecordPlace `json:"holder"`
	// the event the holder took it
	Since Event `json:"since"`
	// others with the same value, who got there later
	Equal []RecordPerson `json:"equal"`
	// what the second source's results give, where that is another holder or value
	Second *RecordSecond `json:"second"`
	// who held it when, oldest first
	Reigns []RecordReign `json:"reigns"`
}

type RecordSecond struct {
	Person RecordPerson `json:"person"`
	Value  RecordValue  `json:"value"`
}

// RecordReign is one holder's time with the record. `at`: decimal years, for the axis of time.
type RecordReign struct {
	Person RecordPerson `json:"person"`
	From   Event        `json:"from"`
	// null: still
	To *Event  `json:"to"`
	At float64 `json:"at"`
	// the value at the end of the reign (now, for the present one)
	Value RecordValue `json:"value"`
	// every race the record grew: decimal year and value
	Steps [][2]float64 `json:"steps"`
}

// RecordNews is one line of the strip: a record that is new, one that was extended, or one that is close.
type RecordNews struct {
	What   string       `json:"what"`
	Record string       `json:"record"`
	Title  string       `json:"title"`
	Unit   string       `json:"unit"`
	Person RecordPerson `json:"person"`
	Value  RecordValue  `json:"value"`
	// null for one that is close
	Event *Event `json:"event"`
	// new: the holder before, and their value
	Before *RecordSecond `json:"before"`
	// close: how much is missing to take it, from whom, and with which team
	Missing *float64      `json:"missing"`
	Holder  *RecordPerson `json:"holder"`
	With    *RecordWith   `json:"with"`
}

// RecordFirst is one first of a career: who was youngest and oldest, and everybody's age in years, youngest first.
type RecordFirst struct {
	ID       string      `json:"id"`
	Title    string      `json:"title"`
	Youngest RecordPlace `json:"youngest"`
	Oldest   RecordPlace `json:"oldest"`
	Ages     []float64   `json:"ages"`
}

type RecordQuickest struct {
	Counted string `json:"counted"`
	// starts[n-1]: the starts it took to the n-th
	Careers []RecordCareer `json:"careers"`
	// who was the quickest to the 1st, 2nd, 3rd ...: a place in careers
	Best []int `json:"best"`
	// round numbers to name on the line
	Marks []int `json:"marks"`
}

type RecordCareer struct {
	Person RecordPerson `json:"person"`
	Starts []int        `json:"starts"`
	// the starts of the whole career
	All int `json:"all"`
}

// RecordDetail is one record opened: its ranking, and for a career total every career.
type RecordDetail struct {
	Kind   string        `json:"kind"`
	Record Record        `json:"record"`
	Places []RecordPlace `json:"places"`
	// null: the record is no career total
	Careers *RecordCareers `json:"careers"`
}

// RecordCareers draws a career total over the years and over the starts.
type RecordCareers struct {
	// those who ever held the record, and the first of the ranking
	Named []RecordLine `json:"named"`
	// everybody else, by season
	Others []RecordLine `json:"others"`
}

// RecordLine is one career: decimal year, starts, total at each point.
type RecordLine struct {
	Person RecordPerson `json:"person"`
	Points [][3]float64 `json:"points"`
}

// recordKinds: the page's kinds and the names the output has for them.
var recordKinds = map[string]string{"drivers": "driver", "constructors": "constructor", "engines": "engine", "nations": "nation"}

const (
	// lines of the strip about races, beside the one that is close
	recordNews = 3
)

// recordBook is what every answer about records is put together from.
type recordBook struct {
	entity string
	events map[string]Event
	names  map[string]string
	people map[string]RecordPerson
	born   map[string]time.Time
	latest string
}

func (s *Store) recordBook(ctx context.Context, kind string) (*recordBook, error) {
	b := &recordBook{entity: recordKinds[kind], events: map[string]Event{}, names: map[string]string{}, people: map[string]RecordPerson{}, born: map[string]time.Time{}}
	if err := s.pool.QueryRow(ctx, `select coalesce(max(as_of_event), '') from analysis.outputs where kind = 'records.all' and current`).Scan(&b.latest); err != nil {
		return nil, err
	}
	if b.latest == "" || IsSealed(b.latest) {
		return nil, notFound("the records are not worked out yet")
	}
	rows, err := s.pool.Query(ctx, `
		select distinct on (r.event_key) r.event_key, r.season, r.round, coalesce(r.race_name, ''), coalesce(r.circuit_id, ''), coalesce(to_char(r.race_date, 'YYYY-MM-DD'), ''), coalesce(c.name, '')
		from analysis.event_results_current r left join ref.circuits c on c.id = r.circuit_id
		where not (r.event_key = any($1)) and r.session = 'race'`, sealed())
	if err != nil {
		return nil, err
	}
	var e Event
	var name string
	if _, err = pgx.ForEachRow(rows, []any{&e.EventKey, &e.Season, &e.Round, &e.Name, &e.CircuitID, &e.Date, &name}, func() error {
		b.events[e.EventKey], b.names["circuit "+e.CircuitID] = e, name
		return nil
	}); err != nil {
		return nil, err
	}
	rows, err = s.pool.Query(ctx, `select distinct on (constructor_id) constructor_id, coalesce(constructor_name, '') from analysis.event_results_current
		where constructor_id is not null order by constructor_id, event_key desc`)
	if err != nil {
		return nil, err
	}
	var id string
	if _, err = pgx.ForEachRow(rows, []any{&id, &name}, func() error { b.names["team "+id] = name; return nil }); err != nil {
		return nil, err
	}
	rows, err = s.pool.Query(ctx, `select entity_id, name, team_id, team_name, team_season, racing, born from analysis.record_people_current where entity_type = $1`, b.entity)
	if err != nil {
		return nil, err
	}
	var teamID, teamName *string
	var p RecordPerson
	var born *time.Time
	_, err = pgx.ForEachRow(rows, []any{&p.ID, &p.Name, &teamID, &teamName, &p.Season, &p.Racing, &born}, func() error {
		x := p
		if teamID != nil && teamName != nil {
			x.Team = &Ref{ID: *teamID, Name: *teamName}
		}
		b.people[p.ID] = x
		if born != nil {
			b.born[p.ID] = *born
		}
		return nil
	})
	return b, err
}

func (b *recordBook) event(key string) (Event, error) {
	e, ok := b.events[key]
	if !ok {
		return e, fmt.Errorf("records: no results of %s", key)
	}
	return e, nil
}

// day is the date of an event.
func (b *recordBook) day(key string) time.Time {
	t, _ := time.Parse(time.DateOnly, b.events[key].Date)
	return t
}

// decimalYear places a date on an axis of years.
func decimalYear(t time.Time) float64 {
	first := time.Date(t.Year(), 1, 1, 0, 0, 0, 0, time.UTC)
	days := first.AddDate(1, 0, 0).Sub(first).Hours() / 24
	return math.Round((float64(t.Year())+float64(t.YearDay()-1)/days)*1000) / 1000
}

// yearsAndDays is the time from one date to another as ages are told: full years, and the days since the last of them.
func yearsAndDays(from, to time.Time) (int, int) {
	years := to.Year() - from.Year()
	last := from.AddDate(years, 0, 0)
	if last.After(to) {
		years--
		last = from.AddDate(years, 0, 0)
	}
	return years, int(to.Sub(last).Hours()/24 + .5)
}

// value reads a figure; an age runs from the birthday, a span from its first race.
func (b *recordBook) value(unit, person string, v float64, event, from string) RecordValue {
	out := RecordValue{Value: v}
	var start time.Time
	switch unit {
	case "age":
		start = b.born[person]
	case "span":
		start = b.day(from)
	default:
		return out
	}
	years, days := yearsAndDays(start, b.day(event))
	out.Years, out.Days = &years, &days
	return out
}

// Records is the page of one kind.
func (s *Store) Records(ctx context.Context, kind string) (RecordsResponse, error) {
	out := RecordsResponse{Kind: kind, Records: []Record{}, News: []RecordNews{}, Firsts: []RecordFirst{}, Quickest: []RecordQuickest{}}
	b, err := s.recordBook(ctx, kind)
	if err != nil {
		return out, err
	}
	if out.AsOf, err = b.event(b.latest); err != nil {
		return out, err
	}
	var close *RecordNews
	if out.Records, close, err = s.records(ctx, b, ""); err != nil {
		return out, err
	}
	out.News = recordNewsOf(out.Records, out.AsOf.Season, close)
	if kind == "drivers" {
		if out.Firsts, err = s.recordFirsts(ctx, b); err != nil {
			return out, err
		}
	}
	out.Quickest, err = s.recordQuickest(ctx, b)
	return out, err
}

// records reads every record of the book's kind, or one, and the one nearest to a new holder.
func (s *Store) records(ctx context.Context, b *recordBook, only string) ([]Record, *RecordNews, error) {
	places, err := s.recordPlaces(ctx, b, only)
	if err != nil {
		return nil, nil, err
	}
	rows, err := s.pool.Query(ctx, `
		select r.record_id, st.event_key, st.entity_id, st.value, st.taken, r.unit
		from analysis.record_steps_current st join analysis.records_current r using (output_id, entity_type, record_id)
		where entity_type = $1 and ($2 = '' or record_id = $2) order by 1, 2`, b.entity, only)
	if err != nil {
		return nil, nil, err
	}
	reigns := map[string][]RecordReign{}
	var id, event, person, unit string
	var value float64
	var taken bool
	if _, err = pgx.ForEachRow(rows, []any{&id, &event, &person, &value, &taken, &unit}, func() error {
		e, err := b.event(event)
		if err != nil {
			return err
		}
		list := reigns[id]
		if taken || len(list) == 0 {
			if n := len(list); n > 0 {
				list[n-1].To = &e
			}
			list = append(list, RecordReign{Person: b.people[person], From: e, At: decimalYear(b.day(event)), Steps: [][2]float64{}})
		}
		last := &list[len(list)-1]
		last.Value = RecordValue{Value: value}
		if unit == "age" {
			last.Value = b.value(unit, person, value, event, "")
		} else if unit == "span" {
			years := int(value / 365.25)
			days := int(math.Round(value - float64(years)*365.25))
			last.Value.Years, last.Value.Days = &years, &days
		}
		last.Steps = append(last.Steps, [2]float64{decimalYear(b.day(event)), value})
		reigns[id] = list
		return nil
	}); err != nil {
		return nil, nil, err
	}
	rows, err = s.pool.Query(ctx, `
		select record_id, group_name, title, unit, lowest, second_holder, second_value, chaser, missing, races_needed
		from analysis.records_current where entity_type = $1 and ($2 = '' or record_id = $2) order by place`, b.entity, only)
	if err != nil {
		return nil, nil, err
	}
	out := []Record{}
	var close *RecordNews
	nearest := math.Inf(1)
	var r Record
	var other, chaser *string
	var otherValue, missing, need *float64
	_, err = pgx.ForEachRow(rows, []any{&r.ID, &r.Group, &r.Title, &r.Unit, &r.Lowest, &other, &otherValue, &chaser, &missing, &need}, func() error {
		x, list := r, places[r.ID]
		x.Reigns, x.Equal, x.Second = reigns[r.ID], []RecordPerson{}, nil
		if len(list) == 0 || len(x.Reigns) == 0 {
			return fmt.Errorf("records: %s has no holder", r.ID)
		}
		x.Holder, x.Since = list[0], x.Reigns[len(x.Reigns)-1].From
		// the exact figure of the holder, in years and days too
		x.Reigns[len(x.Reigns)-1].Value = x.Holder.Value
		for _, p := range list[1:] {
			if p.Value.Value == x.Holder.Value.Value {
				x.Equal = append(x.Equal, p.Person)
			}
		}
		if other != nil && otherValue != nil {
			x.Second = &RecordSecond{Person: b.people[*other], Value: RecordValue{Value: *otherValue}}
		}
		if chaser != nil && missing != nil && need != nil && *need < nearest {
			for _, p := range list {
				if p.Person.ID == *chaser {
					m, holder := *missing, x.Holder.Person
					nearest = *need
					close = &RecordNews{What: "close", Record: x.ID, Title: x.Title, Unit: x.Unit, Person: p.Person, Value: p.Value, Missing: &m, Holder: &holder, With: p.With}
				}
			}
		}
		out = append(out, x)
		return nil
	})
	return out, close, err
}

func (s *Store) recordPlaces(ctx context.Context, b *recordBook, only string) (map[string][]RecordPlace, error) {
	rows, err := s.pool.Query(ctx, `
		select r.record_id, p.place, p.entity_id, p.value, p.event_key, coalesce(p.from_event, ''), coalesce(p.key_kind, ''), coalesce(p.key, ''), p.races, r.unit
		from analysis.record_places_current p join analysis.records_current r using (output_id, entity_type, record_id)
		where entity_type = $1 and ($2 = '' or record_id = $2) order by 1, 2`, b.entity, only)
	if err != nil {
		return nil, err
	}
	out := map[string][]RecordPlace{}
	var id, person, event, from, keyKind, key, unit string
	var place int
	var value float64
	var races *int
	_, err = pgx.ForEachRow(rows, []any{&id, &place, &person, &value, &event, &from, &keyKind, &key, &races, &unit}, func() error {
		e, err := b.event(event)
		if err != nil {
			return err
		}
		p := RecordPlace{Place: place, Person: b.people[person], Value: b.value(unit, person, value, event, from), Event: e}
		if from != "" {
			f, err := b.event(from)
			if err != nil {
				return err
			}
			p.From = &f
		}
		if keyKind != "" {
			name := b.names[keyKind+" "+key]
			if keyKind == "season" {
				name = key
			}
			p.With = &RecordWith{Kind: keyKind, ID: key, Name: name, Races: races}
		}
		out[id] = append(out[id], p)
		return nil
	})
	return out, err
}

// recordNewsOf picks what the season's latest races changed: the newest first, a new holder before an extended record, each
// record and each name once; and last the record that is close.
func recordNewsOf(records []Record, season int, close *RecordNews) []RecordNews {
	type change struct {
		news  RecordNews
		order int
	}
	var all []change
	for i, r := range records {
		last := len(r.Reigns) - 1
		now := r.Reigns[last]
		// a record that went back to an earlier holder has not changed with the holder's latest race
		if r.Holder.Event.Season != season || r.Holder.Value.Value != now.Steps[len(now.Steps)-1][1] || r.Holder.Event.EventKey < now.From.EventKey {
			continue
		}
		event := r.Holder.Event
		n := RecordNews{What: "extended", Record: r.ID, Title: r.Title, Unit: r.Unit, Person: r.Holder.Person, Value: r.Holder.Value, Event: &event, With: r.Holder.With}
		if len(now.Steps) == 1 {
			n.What = "new"
			if last > 0 {
				before := r.Reigns[last-1]
				n.Before = &RecordSecond{Person: before.Person, Value: before.Value}
			}
		}
		all = append(all, change{n, i})
	}
	sort.SliceStable(all, func(i, j int) bool {
		a, b := all[i], all[j]
		if a.news.Event.EventKey != b.news.Event.EventKey {
			return a.news.Event.EventKey > b.news.Event.EventKey
		}
		if a.news.What != b.news.What {
			return a.news.What == "new"
		}
		return a.order < b.order
	})
	out := []RecordNews{}
	seen := map[string]bool{}
	for _, c := range all {
		if len(out) < recordNews && !seen[c.news.Person.ID] {
			seen[c.news.Person.ID] = true
			out = append(out, c.news)
		}
	}
	if close != nil {
		out = append(out, *close)
	}
	return out
}

// recordFirsts: the ages at the firsts of a career.
func (s *Store) recordFirsts(ctx context.Context, b *recordBook) ([]RecordFirst, error) {
	kinds := []struct{ id, title string }{{"first_start", "First start"}, {"first_points", "First points"}, {"first_podium", "First podium"}, {"first_pole", "First pole"},
		{"first_win", "First win"}, {"first_title", "First title"}}
	out := make([]RecordFirst, len(kinds))
	for i, k := range kinds {
		out[i] = RecordFirst{ID: k.id, Title: k.title, Ages: []float64{}}
	}
	rows, err := s.pool.Query(ctx, `select entity_id, array[first_start, first_points, first_podium, first_pole, first_win, first_title]
		from analysis.record_people_current where entity_type = $1 and born is not null order by entity_id`, b.entity)
	if err != nil {
		return nil, err
	}
	var id string
	var firsts []*string
	if _, err = pgx.ForEachRow(rows, []any{&id, &firsts}, func() error {
		for i, key := range firsts {
			if key == nil {
				continue
			}
			e, err := b.event(*key)
			if err != nil {
				return err
			}
			f := &out[i]
			days := b.day(*key).Sub(b.born[id]).Hours() / 24
			place := RecordPlace{Place: 1, Person: b.people[id], Value: b.value("age", id, days, *key, ""), Event: e}
			if len(f.Ages) == 0 || days < f.Youngest.Value.Value {
				f.Youngest = place
			}
			if len(f.Ages) == 0 || days > f.Oldest.Value.Value {
				f.Oldest = place
			}
			f.Ages = append(f.Ages, math.Round(days/365.25*100)/100)
		}
		return nil
	}); err != nil {
		return nil, err
	}
	for i := range out {
		slices.Sort(out[i].Ages)
	}
	return slices.DeleteFunc(out, func(f RecordFirst) bool { return len(f.Ages) == 0 }), nil
}

func (s *Store) recordQuickest(ctx context.Context, b *recordBook) ([]RecordQuickest, error) {
	out := []RecordQuickest{}
	for _, c := range []string{"wins", "podiums", "poles", "points"} {
		out = append(out, RecordQuickest{Counted: c, Careers: []RecordCareer{}, Best: []int{}, Marks: []int{}})
	}
	rows, err := s.pool.Query(ctx, `select counted, entity_id, starts, all_starts from analysis.record_quickest_current where entity_type = $1 order by counted, total desc, entity_id`, b.entity)
	if err != nil {
		return nil, err
	}
	var counted, id string
	var starts []int
	var all int
	if _, err = pgx.ForEachRow(rows, []any{&counted, &id, &starts, &all}, func() error {
		for i := range out {
			if out[i].Counted == counted {
				out[i].Careers = append(out[i].Careers, RecordCareer{Person: b.people[id], Starts: slices.Clone(starts), All: all})
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}
	for i := range out {
		q := &out[i]
		q.Best, q.Marks = quickestLine(q.Careers)
	}
	return slices.DeleteFunc(out, func(q RecordQuickest) bool { return len(q.Best) == 0 }), nil
}

// quickestLine: who was the quickest to every number, staying with the same career while it is among the quickest, and the
// round numbers worth naming.
func quickestLine(careers []RecordCareer) (best, marks []int) {
	best, marks = []int{}, []int{}
	longest := 0
	for _, c := range careers {
		longest = max(longest, len(c.Starts))
	}
	now := -1
	for n := range longest {
		few := math.MaxInt
		for _, c := range careers {
			if n < len(c.Starts) {
				few = min(few, c.Starts[n])
			}
		}
		if now < 0 || n >= len(careers[now].Starts) || careers[now].Starts[n] != few {
			// of several equally quick ones the longest career (they are in that order)
			now = slices.IndexFunc(careers, func(c RecordCareer) bool { return n < len(c.Starts) && c.Starts[n] == few })
		}
		best = append(best, now)
	}
	for _, m := range [][]int{{10, 25, 50, 75, 100}, {25, 50, 100, 150, 200}, {50, 100, 200, 300}, {100, 200, 400, 600}, {250, 500, 1000, 1500}, {500, 1000, 2000, 3000}} {
		marks = slices.DeleteFunc(slices.Clone(m), func(n int) bool { return n > longest })
		if longest < 2*m[len(m)-1] {
			break
		}
	}
	return best, marks
}

// Record is one record opened.
func (s *Store) Record(ctx context.Context, kind, id string) (RecordDetail, error) {
	out := RecordDetail{Kind: kind}
	b, err := s.recordBook(ctx, kind)
	if err != nil {
		return out, err
	}
	list, _, err := s.records(ctx, b, id)
	if err != nil {
		return out, err
	}
	if len(list) == 0 {
		return out, notFound("no record %s", id)
	}
	out.Record = list[0]
	places, err := s.recordPlaces(ctx, b, id)
	if err != nil {
		return out, err
	}
	out.Places = places[id]
	out.Careers, err = s.recordCareers(ctx, b, id)
	return out, err
}

// recordCareers reads the careers behind a career total, best first; null for the other records.
func (s *Store) recordCareers(ctx context.Context, b *recordBook, id string) (*RecordCareers, error) {
	rows, err := s.pool.Query(ctx, `select entity_id, named, events, starts, totals from analysis.record_lines_current
		where entity_type = $1 and record_id = $2 order by totals[cardinality(totals)] desc, entity_id`, b.entity, id)
	if err != nil {
		return nil, err
	}
	out := RecordCareers{Named: []RecordLine{}, Others: []RecordLine{}}
	var person string
	var named bool
	var events []string
	var starts []int
	var totals []float64
	if _, err = pgx.ForEachRow(rows, []any{&person, &named, &events, &starts, &totals}, func() error {
		l := RecordLine{Person: b.people[person], Points: make([][3]float64, len(events))}
		for i, e := range events {
			l.Points[i] = [3]float64{decimalYear(b.day(e)), float64(starts[i]), totals[i]}
		}
		if named {
			out.Named = append(out.Named, l)
		} else {
			out.Others = append(out.Others, l)
		}
		return nil
	}); err != nil || len(out.Named) == 0 {
		return nil, err
	}
	return &out, nil
}
