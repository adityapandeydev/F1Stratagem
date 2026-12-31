package analysis

import (
	"context"
	"math"

	"github.com/jackc/pgx/v5"
)

// How much every race since 1996 is worth watching again, in three lists: thrillers, comebacks and masterclasses. The scores and what they
// come from are the analysis job races.rewatch's; the API adds the race, its circuit and its result. Scores, parts and seconds are sent to
// a hundredth; the places come from the exact scores.

// RewatchResponse: every race, the best place over the three lists first.
type RewatchResponse struct {
	AsOf  string        `json:"as_of_event"`
	From  int           `json:"from"`
	Races []RewatchRace `json:"races"`
}

// RewatchRace: a race, its places in the lists, and what is counted of it. Place: over all lists, the race's best place in one of them,
// Kind (thriller, comeback or masterclass). Every race is among the thrillers. A Part is the share of all races with less of it, 0 to 100.
type RewatchRace struct {
	Event  string `json:"event_key"`
	Season int    `json:"season"`
	Round  int    `json:"round"`
	Name   string `json:"name"`
	Laps   int    `json:"laps"`
	// the drawing of the circuit
	Layout      *string       `json:"layout"`
	Place       int           `json:"place"`
	Kind        string        `json:"kind"`
	Thriller    RewatchScore  `json:"thriller"`
	Comeback    *RewatchScore `json:"comeback"`
	Masterclass *RewatchScore `json:"masterclass"`
	Open        RewatchOpen   `json:"open"`
	Changes     RewatchCount  `json:"changes"`
	Lowest      RewatchFigure `json:"lowest"`
	Climb       RewatchCount  `json:"climb"`
	Rain        bool          `json:"rain"`
	Slowed      RewatchCount  `json:"slowed"`
	Passes      *RewatchCount `json:"passes"`
	Pace        *RewatchPace  `json:"pace"`
	Result      RewatchResult `json:"result"`
	// how open the race was after every lap, 100 when nobody had a chance; and how far ahead the winner's pace was, in a masterclass
	OpenLine  []int `json:"open_line"`
	AheadLine []int `json:"ahead_line"`
}

type RewatchScore struct {
	Score float64 `json:"score"`
	Place int     `json:"place"`
}

// RewatchOpen: the laps on which nobody had half a chance to win, and the last of them.
type RewatchOpen struct {
	Laps int     `json:"laps"`
	Last int     `json:"last"`
	Part float64 `json:"part"`
}

type RewatchCount struct {
	Count int     `json:"count"`
	Part  float64 `json:"part"`
}

type RewatchFigure struct {
	Value float64 `json:"value"`
	Part  float64 `json:"part"`
}

// RewatchPace: the winner's lap times, in seconds a lap. Ahead: of the next driver; Teammate: of the teammate, null without enough laps of
// one; Late: of the next driver in the last third. Quickest: laps quicker than everyone, of those Compared.
type RewatchPace struct {
	Ahead        RewatchFigure  `json:"ahead"`
	Teammate     *RewatchFigure `json:"teammate"`
	Late         *RewatchFigure `json:"late"`
	Quickest     int            `json:"quickest"`
	Compared     int            `json:"compared"`
	QuickestPart float64        `json:"quickest_part"`
}

// RewatchResult: what the page hides until it is asked for. Climber: who made the best drive through the field, from Fallen to Finish.
type RewatchResult struct {
	Winner  ChanceDriver  `json:"winner"`
	Margin  string        `json:"margin"`
	Climber *RewatchClimb `json:"climber"`
}

type RewatchClimb struct {
	Driver DriverRef `json:"driver"`
	Fallen int       `json:"fallen"`
	Finish int       `json:"finish"`
}

// counted joins a value to its part; nil when there is none.
func counted(value, part *float64) *RewatchFigure {
	if value == nil || part == nil {
		return nil
	}
	return &RewatchFigure{Value: *value, Part: *part}
}

func scored(score *float64, place *int) *RewatchScore {
	if score == nil || place == nil {
		return nil
	}
	return &RewatchScore{Score: *score, Place: *place}
}

func (s *Store) Rewatch(ctx context.Context) (RewatchResponse, error) {
	out := RewatchResponse{Races: []RewatchRace{}}
	rows, err := s.pool.Query(ctx, `select w.event_key, r.season, r.round, r.race_name, r.laps, c.f1db_layout, w.place, w.kind, w.thriller, w.thriller_place, w.comeback, w.comeback_place, w.masterclass, w.masterclass_place,
			w.open_laps, w.open_last, w.open_part, w.changes, w.changes_part, r.lowest, w.lowest_part, w.climb, w.climb_part, w.rain, w.slowed, w.slowed_part, w.passes, w.passes_part,
			w.ahead, w.ahead_part, w.teammate, w.teammate_part, w.ahead_late, w.ahead_late_part, w.quickest, w.compared, w.quickest_part,
			d.driver_id, d.name, coalesce(d.driver_code, ''), d.team_id, d.team_name, coalesce(second.time_text, ''), w.climb_id, k.name, w.climb_place, k.finish, w.open_line::int[], coalesce(w.ahead_line, '{}')::int[]
		from analysis.rewatch_races_current w join analysis.win_chance_races_current r using (event_key)
			join analysis.win_chance_drivers_current d on d.event_key = w.event_key and d.driver_id = r.winner_id
			left join analysis.win_chance_drivers_current k on k.event_key = w.event_key and k.driver_id = w.climb_id
			left join analysis.event_circuits_current c on c.event_key = w.event_key
			left join analysis.event_results_current second on second.event_key = w.event_key and second.session = 'race' and second.position = 2
		order by w.place`)
	if err != nil {
		return out, err
	}
	out.Races, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (RewatchRace, error) {
		var r RewatchRace
		var comeback, master, passesPart, ahead, aheadPart, mate, matePart, late, latePart, quickestPart *float64
		var comebackPlace, masterPlace, passes, quickest, compared, fallen, finish *int
		var climber, climberName *string
		w := &r.Result.Winner
		if err := row.Scan(&r.Event, &r.Season, &r.Round, &r.Name, &r.Laps, &r.Layout, &r.Place, &r.Kind, &r.Thriller.Score, &r.Thriller.Place, &comeback, &comebackPlace, &master, &masterPlace,
			&r.Open.Laps, &r.Open.Last, &r.Open.Part, &r.Changes.Count, &r.Changes.Part, &r.Lowest.Value, &r.Lowest.Part, &r.Climb.Count, &r.Climb.Part, &r.Rain, &r.Slowed.Count, &r.Slowed.Part, &passes, &passesPart,
			&ahead, &aheadPart, &mate, &matePart, &late, &latePart, &quickest, &compared, &quickestPart,
			&w.Driver.ID, &w.Driver.Name, &w.Code, &w.Team.ID, &w.Team.Name, &r.Result.Margin, &climber, &climberName, &fallen, &finish, &r.OpenLine, &r.AheadLine); err != nil {
			return r, err
		}
		r.Lowest.Value = chance(r.Lowest.Value)
		for _, part := range []*float64{&r.Thriller.Score, &r.Open.Part, &r.Changes.Part, &r.Lowest.Part, &r.Climb.Part, &r.Slowed.Part, comeback, master, passesPart, ahead, aheadPart, mate, matePart, late, latePart, quickestPart} {
			if part != nil {
				*part = math.Round(*part*100) / 100
			}
		}
		r.Comeback, r.Masterclass = scored(comeback, comebackPlace), scored(master, masterPlace)
		if passes != nil && passesPart != nil {
			r.Passes = &RewatchCount{Count: *passes, Part: *passesPart}
		}
		if a := counted(ahead, aheadPart); a != nil && quickest != nil && compared != nil && quickestPart != nil {
			r.Pace = &RewatchPace{Ahead: *a, Teammate: counted(mate, matePart), Late: counted(late, latePart), Quickest: *quickest, Compared: *compared, QuickestPart: *quickestPart}
		}
		if climber != nil && climberName != nil && fallen != nil && finish != nil {
			r.Result.Climber = &RewatchClimb{Driver: DriverRef{ID: *climber, Name: *climberName}, Fallen: *fallen, Finish: *finish}
		}
		return r, nil
	})
	if err != nil {
		return out, err
	}
	if len(out.Races) == 0 {
		return out, notFound("the races worth watching are not worked out yet")
	}
	out.From = out.Races[0].Season
	for _, r := range out.Races {
		out.AsOf, out.From = max(out.AsOf, r.Event), min(out.From, r.Season)
	}
	return out, nil
}
