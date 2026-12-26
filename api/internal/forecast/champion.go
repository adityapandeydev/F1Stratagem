package forecast

import (
	"context"
	"errors"
	"net/http"

	"github.com/aditya/f1stratagem/api/internal/history"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// Champion is the driver nobody can pass on points any more, and their season so far.
type Champion struct {
	ID string `json:"id"`
	// the race after which nobody could pass them, and the races left then
	Won  *Race `json:"won"`
	Left int   `json:"left"`
	// null until the newest race's result is published
	Wins    *int `json:"wins"`
	Podiums *int `json:"podiums"`
	// every race of the season's calendar
	Races []ChampionRace `json:"races"`
}

type ChampionRace struct {
	Round int    `json:"round"`
	Name  string `json:"name"`
	// run: counted in the points; its result can be published a little later
	Run    bool   `json:"run"`
	Result string `json:"result"`
	// null when not classified, not started, or not published yet
	Position *int `json:"position"`
}

// champion is nil while more than one driver can still win.
func (s *Store) champion(ctx context.Context, t Titles) (*Champion, error) {
	var id string
	open := 0
	for _, d := range t.Drivers {
		if d.CanWin {
			id = d.ID
			open++
		}
	}
	if open != 1 || t.AsOf == nil {
		return nil, nil
	}
	c := Champion{ID: id, Won: t.AsOf, Left: t.RacesLeft, Races: []ChampionRace{}}
	rows, err := s.pool.Query(ctx, `select c.round, c.name, coalesce(r.position_text, ''), case when r.position_text ~ '^[0-9]+$' then r.position end,
			exists (select from analysis.event_results_current x where x.event_key = c.season || '-' || lpad(c.round::text, 2, '0') and x.session = 'race')
		from ref.calendar_events c left join analysis.event_results_current r
			on r.session = 'race' and r.driver_id = $2 and r.season = c.season and r.round = c.round and c.round <= $3
		where c.season = $1 and c.on_schedule order by c.round`, t.Season, id, t.AsOf.Round)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	wins, podiums, complete := 0, 0, true
	for rows.Next() {
		var r ChampionRace
		var published bool
		if err := rows.Scan(&r.Round, &r.Name, &r.Result, &r.Position, &published); err != nil {
			return nil, err
		}
		if r.Run = r.Round <= t.AsOf.Round; r.Run && !published {
			complete = false
		}
		if r.Position != nil && *r.Position == 1 {
			wins++
		}
		if r.Position != nil && *r.Position <= 3 {
			podiums++
		}
		c.Races = append(c.Races, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if complete {
		c.Wins, c.Podiums = &wins, &podiums
	}
	// the published standings say after which race it was; when they do not know it yet, it was the newest one
	past, err := history.NewStore(s.pool).Progression(ctx, t.Season, "")
	var none *web.Error
	if errors.As(err, &none) && none.Status == http.StatusNotFound {
		return &c, nil
	}
	if err != nil {
		return nil, err
	}
	for _, r := range past.Rounds {
		if r.Event.Round <= t.AsOf.Round && r.TitleDrivers != nil && len(r.TitleDrivers.CanWin) == 1 {
			c.Won, c.Left = &Race{EventKey: r.Event.EventKey, Round: r.Event.Round, Name: r.Event.Name}, r.TitleDrivers.Races
			break
		}
	}
	return &c, nil
}
