package history

import (
	"cmp"
	"context"
	"math"
	"slices"
	"strconv"

	"github.com/jackc/pgx/v5"
)

// The records that can fall in the races still to come. The analysis output records.all gives every driver's figure and what
// they add to it a start; here it meets the calendar.

// RecordReach is what can happen to the drivers' records from one weekend on to the end of its season.
type RecordReach struct {
	Season int `json:"season"`
	Round  int `json:"round"`
	// the race the records are worked out up to
	AsOf Event `json:"as_of"`
	// the results of a race before the weekend are not in yet: there is nothing to tell until they are
	Waiting bool `json:"waiting"`
	// records that can have a new holder before the season ends, the earliest first
	Chances []RecordChance `json:"chances"`
	// records that this weekend alone can take or move on, the best known first
	Now []RecordNow `json:"now"`
}

// RecordRacer is a driver with the team they last raced for, in the season of its colour.
type RecordRacer struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Team   string `json:"team"`
	Season int    `json:"season"`
}

// RecordChance is a record and the driver who can take it first.
type RecordChance struct {
	Record string `json:"record"`
	Title  string `json:"title"`
	// starts, wins, podiums ...
	Counted string      `json:"counted"`
	Racer   RecordRacer `json:"racer"`
	Holder  string      `json:"holder"`
	// the record as it stands, the figure that takes it, and how much the driver has to add
	Held    float64 `json:"held"`
	Value   float64 `json:"value"`
	Missing float64 `json:"missing"`
	// the round it can happen at the earliest, and the one it would at the pace of the last 24 starts; null: not this season
	First int  `json:"first"`
	Pace  *int `json:"pace"`
	// every race until then has to count
	Streak bool `json:"streak"`
	// the holder still adds to the record too: it falls only if they do not
	Rival bool `json:"rival"`
}

// RecordNow is a record one weekend is enough for. More than one racer: whoever of them does it.
type RecordNow struct {
	Record  string        `json:"record"`
	Title   string        `json:"title"`
	Counted string        `json:"counted"`
	Racers  []RecordRacer `json:"racers"`
	Value   float64       `json:"value"`
	// counted at the circuit of the weekend only; it has no page of its own
	Here bool `json:"here"`
	// none of the racers holds it now
	New bool `json:"new"`
}

// figure is one driver's figure of a record as the analysis has it.
type figure struct {
	record, title, counted string
	// how it is counted (see analysis.record_chances) and the team, circuit or season
	way, key string
	driver   string
	value    float64
	pace     float64
	// the record's place on its page, its holder, value and key
	place   int
	holder  string
	top     float64
	heldKey string
}

// only one driver can have these at a race: who takes them keeps the holder from it
var onlyOne = []string{"wins", "poles", "fastest_laps", "sprint_wins", "wins_from_pole", "hat_tricks"}

// the most a driver can add to a figure at a race
func (f figure) most(season int, race ComingRace, last bool) float64 {
	switch {
	case f.way == "circuit" && race.circuit != f.key, f.counted == "sprint_wins" && !race.Sprint:
		return 0
	case f.counted == "points":
		points, _ := mostPoints(season, race.Sprint, last)
		return points
	}
	return 1
}

// inSeason sets a figure of one season back when another season comes; false: the coming races cannot add to it.
func (f *figure) inSeason(season int) bool {
	if (f.way == "season" || f.way == "first_season") && f.key != strconv.Itoa(season) {
		f.key, f.value = strconv.Itoa(season), 0
		return f.way == "season"
	}
	return true
}

// within: the races a driver's own pace may take to a record, about two seasons. Eight hat tricks in a row are possible for
// everyone, and within nobody's reach.
const within = 48

// chancesOf finds for every record the driver who can take it first in the coming races. A record of one season is told only
// when the pace leads there, a run only from half of the record on: at the start of a year both are possible for nearly everyone.
func chancesOf(season int, figures []figure, coming []ComingRace) []RecordChance {
	type found struct {
		RecordChance
		// races it takes at the pace, and the place on the page
		races float64
		place int
	}
	// what the holder adds to the record itself, when they still do
	holders := map[string]float64{}
	for _, f := range figures {
		if f.inSeason(season) && f.driver == f.holder && f.key == f.heldKey && f.value == f.top {
			holders[f.record] = f.pace
		}
	}
	best := map[string]found{}
	for _, f := range figures {
		if !f.inSeason(season) || f.driver == f.holder {
			continue
		}
		if f.way == "row" && 2*f.value < f.top || f.way != "row" && f.top+1-f.value > within*f.pace {
			continue
		}
		c := found{RecordChance{Record: f.record, Title: f.title, Counted: f.counted, Racer: RecordRacer{ID: f.driver}, Holder: f.holder, Held: f.top,
			Value: f.top + 1, Missing: f.top + 1 - f.value, Streak: f.way == "row"}, math.Inf(1), f.place}
		added := 0.0
		for i, race := range coming {
			if added += f.most(season, race, i == len(coming)-1); added >= c.Missing {
				c.First = race.Round
				break
			}
		}
		if c.First == 0 {
			continue
		}
		rival, held := holders[f.record]
		c.Rival = held && !slices.Contains(onlyOne, f.counted)
		if f.way == "row" || f.way == "circuit" {
			// a run has no pace, and a circuit is visited once
			c.Pace, c.races = &c.First, c.Missing
		} else if net := f.pace - rival; net > 0 {
			c.races = math.Ceil(c.Missing/net - 1e-9)
			if n := int(c.races); n <= len(coming) {
				round := max(coming[n-1].Round, c.First)
				c.Pace = &round
			}
		}
		if (f.way == "season" || f.way == "first_season") && c.Pace == nil {
			continue
		}
		old, ok := best[f.record]
		if !ok || cmp.Or(cmp.Compare(c.First, old.First), cmp.Compare(c.races, old.races), cmp.Compare(c.Missing, old.Missing), cmp.Compare(f.driver, old.Racer.ID)) < 0 {
			best[f.record] = c
		}
	}
	all := make([]found, 0, len(best))
	for _, c := range best {
		all = append(all, c)
	}
	slices.SortFunc(all, func(a, b found) int {
		return cmp.Or(cmp.Compare(a.First, b.First), cmp.Compare(a.races, b.races), cmp.Compare(a.place, b.place))
	})
	out := make([]RecordChance, len(all))
	for i, c := range all {
		out[i] = c.RecordChance
	}
	return out
}

// here is the record of wins at one circuit.
const here = "wins-here"

// the best known records first
var nowOrder = []string{"starts", "sprint-wins", "wins", here, "podiums", "poles"}

// nowOf finds the records one more is enough for, at the first of the coming races. Points are left out: how many it takes is
// no single thing to do.
func nowOf(season int, figures []figure, race ComingRace) []RecordNow {
	out, places := []RecordNow{}, map[string]int{}
	for _, f := range figures {
		if !f.inSeason(season) || f.counted == "points" || f.value < f.top || f.most(season, race, false) == 0 {
			continue
		}
		i := slices.IndexFunc(out, func(n RecordNow) bool { return n.Record == f.record })
		if i < 0 {
			i, places[f.record] = len(out), f.place
			out = append(out, RecordNow{Record: f.record, Title: f.title, Counted: f.counted, Racers: []RecordRacer{}, Value: f.top + 1, Here: f.record == here, New: true})
		}
		n := &out[i]
		n.Racers = append(n.Racers, RecordRacer{ID: f.driver})
		n.New = n.New && f.driver != f.holder
	}
	// the circuit's record is the one of all circuits: told once
	if slices.ContainsFunc(out, func(n RecordNow) bool { return n.Record == "wins-circuit" }) {
		out = slices.DeleteFunc(out, func(n RecordNow) bool { return n.Record == here })
	}
	rank := func(n RecordNow) int {
		if i := slices.Index(nowOrder, n.Record); i >= 0 {
			return i
		}
		return len(nowOrder) + places[n.Record]
	}
	slices.SortStableFunc(out, func(a, b RecordNow) int {
		if a.New != b.New {
			if a.New {
				return -1
			}
			return 1
		}
		return cmp.Compare(rank(a), rank(b))
	})
	return out
}

// winsHere are the figures for "most wins at this circuit"; none before the second race there.
func winsHere(board CircuitLeaderboard) []figure {
	out := []figure{}
	for _, r := range board.Rows {
		if top := board.Rows[0]; r.Current && r.Counts.Wins > 0 && r.Counts.Wins == top.Counts.Wins && top.Counts.Wins > 1 {
			out = append(out, figure{record: here, title: "Most wins", counted: "wins", way: "total", driver: r.ID, value: float64(r.Counts.Wins), top: float64(top.Counts.Wins), holder: top.ID})
		}
	}
	return out
}

// RecordReach: the weekend must be on the season's calendar.
func (s *Store) RecordReach(ctx context.Context, season, round int) (RecordReach, error) {
	out := RecordReach{Season: season, Round: round, Chances: []RecordChance{}, Now: []RecordNow{}}
	coming, err := s.comingRaces(ctx, season, round-1)
	if err != nil {
		return out, err
	}
	if len(coming) == 0 || coming[0].Round != round {
		return out, notFound("no round %d in %d", round, season)
	}
	b, err := s.recordBook(ctx, "drivers")
	if err != nil {
		return out, err
	}
	if out.AsOf, err = b.event(b.latest); err != nil {
		return out, err
	}
	var before int
	if err = s.pool.QueryRow(ctx, `select coalesce(max(season * 100 + round), 0) from ref.calendar_events where on_schedule and round is not null and season * 100 + round < $1`,
		season*100+round).Scan(&before); err != nil {
		return out, err
	}
	switch latest := out.AsOf.Season*100 + out.AsOf.Round; {
	case latest >= season*100+round:
		return out, notFound("round %d of %d is over", round, season)
	case latest < before:
		out.Waiting = true
		return out, nil
	}
	rows, err := s.pool.Query(ctx, `
		select c.record_id, r.title, c.counted, c.way, coalesce(c.key, ''), c.entity_id, c.value, c.pace, r.place, p.entity_id, p.value, coalesce(p.key, '')
		from analysis.record_chances_current c join analysis.records_current r using (output_id, entity_type, record_id)
		join analysis.record_places_current p on p.output_id = c.output_id and p.entity_type = c.entity_type and p.record_id = c.record_id and p.place = 1
		where c.entity_type = 'driver' order by r.place, c.value desc, c.entity_id`)
	if err != nil {
		return out, err
	}
	figures, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (f figure, err error) {
		err = row.Scan(&f.record, &f.title, &f.counted, &f.way, &f.key, &f.driver, &f.value, &f.pace, &f.place, &f.holder, &f.top, &f.heldKey)
		return f, err
	})
	if err != nil {
		return out, err
	}
	board, err := s.CircuitLeaderboard(ctx, coming[0].circuit, "driver", 0, season)
	if err != nil {
		return out, err
	}
	teams, err := s.latestTeams(ctx, b.latest)
	if err != nil {
		return out, err
	}
	racer := func(id string) RecordRacer {
		return RecordRacer{ID: id, Name: b.people[id].Name, Team: teams[id][0], Season: out.AsOf.Season}
	}
	out.Chances, out.Now = chancesOf(season, figures, coming), nowOf(season, append(figures, winsHere(board)...), coming[0])
	for i := range out.Chances {
		c := &out.Chances[i]
		c.Racer, c.Holder = racer(c.Racer.ID), b.people[c.Holder].Name
	}
	for i := range out.Now {
		for j, r := range out.Now[i].Racers {
			out.Now[i].Racers[j] = racer(r.ID)
		}
	}
	return out, nil
}
