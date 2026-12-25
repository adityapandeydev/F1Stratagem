package calendar

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/aditya/f1stratagem/api/internal/auth"
	"github.com/aditya/f1stratagem/api/internal/web"
)

// Document is a saved calendar (design §11.3): its title, the author's reasoning, the venues and rotations, and the
// races and weekends of each season line (Year 1, 2, 3: a fan calendar has no real years).
type Document struct {
	Title      string       `json:"title"`
	Philosophy string       `json:"philosophy"`
	Permanent  []string     `json:"permanent"`
	Rotations  [][]string   `json:"rotations"`
	Seasons    []UserSeason `json:"seasons"`
}

// SavedCalendar is one calendar at its current revision, with the check of that revision.
type SavedCalendar struct {
	ID       int64         `json:"id"`
	Author   string        `json:"author"`
	Mine     bool          `json:"mine"`
	Status   string        `json:"status"`
	Featured bool          `json:"featured"`
	Revision int           `json:"revision"`
	Updated  time.Time     `json:"updated"`
	Document Document      `json:"document"`
	Check    BuildResponse `json:"check"`
}

// CalendarListItem is a calendar in a list.
type CalendarListItem struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	Author    string    `json:"author"`
	Status    string    `json:"status"`
	Featured  bool      `json:"featured"`
	Races     int       `json:"races"`
	Venues    int       `json:"venues"`
	Rotations int       `json:"rotations"`
	Updated   time.Time `json:"updated"`
	// the champion of its first year most often; null while a season is not complete or no races are simulated
	Champion *CalendarChampion `json:"champion"`
}

type CalendarList struct {
	Calendars []CalendarListItem `json:"calendars"`
}

type SavedRef struct {
	ID       int64  `json:"id"`
	Revision int    `json:"revision"`
	Status   string `json:"status"`
}

// maxCalendars: the most calendars one account keeps.
const maxCalendars = 50

func (d *Document) tidy() error {
	d.Title = strings.TrimSpace(d.Title)
	d.Philosophy = strings.TrimSpace(d.Philosophy)
	switch {
	case d.Title == "":
		return web.Errorf(http.StatusUnprocessableEntity, "invalid_calendar", "give the calendar a title")
	case utf8.RuneCountInString(d.Title) > 80:
		return web.Errorf(http.StatusUnprocessableEntity, "invalid_calendar", "a title has at most 80 characters")
	case utf8.RuneCountInString(d.Philosophy) > 2000:
		return web.Errorf(http.StatusUnprocessableEntity, "invalid_calendar", "the reasoning has at most 2000 characters")
	}
	if d.Permanent == nil {
		d.Permanent = []string{}
	}
	if d.Rotations == nil {
		d.Rotations = [][]string{}
	}
	if d.Seasons == nil {
		d.Seasons = []UserSeason{}
	}
	return nil
}

// check: the document's lines (as many as its largest rotation) checked as the user arranged them.
func (c *Calendar) checkDoc(ctx context.Context, d Document, now time.Time) (BuildResponse, error) {
	return c.Build(ctx, BuildRequest{Permanent: d.Permanent, Rotations: d.Rotations, Seasons: d.Seasons}, now)
}

const listSQL = `
	select c.id, c.title, u.display_name, c.status, c.featured,
	       jsonb_array_length(r.document->'permanent') + jsonb_array_length(r.document->'rotations'),
	       jsonb_array_length(r.document->'permanent') + coalesce((select sum(jsonb_array_length(x))::int from jsonb_array_elements(r.document->'rotations') x), 0),
	       jsonb_array_length(r.document->'rotations'), c.updated_at,
	       coalesce((select s->'races' from jsonb_array_elements(r.document->'seasons') s where (s->>'year')::int = 1 limit 1), '[]')
	from app.calendars c join app.users u on u.id = c.owner_id
	join app.calendar_revisions r on r.calendar_id = c.id and r.revision = c.current_revision`

func (c *Calendar) list(ctx context.Context, where string, args ...any) (CalendarList, error) {
	out := CalendarList{Calendars: []CalendarListItem{}}
	rows, err := c.pool.Query(ctx, listSQL+" where "+where+" order by c.featured desc, c.updated_at desc limit 200", args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var first [][]UserRace
	for rows.Next() {
		var i CalendarListItem
		var races []UserRace
		if err := rows.Scan(&i.ID, &i.Title, &i.Author, &i.Status, &i.Featured, &i.Races, &i.Venues, &i.Rotations, &i.Updated, &races); err != nil {
			return out, err
		}
		out.Calendars, first = append(out.Calendars, i), append(first, races)
	}
	if err := rows.Err(); err != nil || len(first) == 0 {
		return out, err
	}
	rows.Close()
	asOf, season, _, made, err := c.madeRaces(ctx)
	if errors.Is(err, errNoRaces) {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	names, teams, err := c.simNames(ctx, asOf, season)
	if err != nil {
		return out, err
	}
	for i, races := range first {
		if out.Calendars[i].Champion, err = c.champion(ctx, made, season, names, teams, races); err != nil {
			return out, err
		}
	}
	return out, nil
}

var errNotFound = web.Errorf(http.StatusNotFound, "calendar_not_found", "no such calendar")

// get: a calendar its viewer may see (published, or their own).
func (c *Calendar) getSaved(ctx context.Context, id int64, viewer int64) (SavedCalendar, error) {
	var out SavedCalendar
	var owner int64
	var doc, chk []byte
	err := c.pool.QueryRow(ctx, `
		select c.id, c.owner_id, u.display_name, c.status, c.featured, c.current_revision, c.updated_at, r.document, r.check_result
		from app.calendars c join app.users u on u.id = c.owner_id
		join app.calendar_revisions r on r.calendar_id = c.id and r.revision = c.current_revision
		where c.id = $1`, id).Scan(&out.ID, &owner, &out.Author, &out.Status, &out.Featured, &out.Revision, &out.Updated, &doc, &chk)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && out.Status != "published" && owner != viewer) {
		return out, errNotFound
	}
	if err != nil {
		return out, err
	}
	out.Mine = owner == viewer
	if err := json.Unmarshal(doc, &out.Document); err != nil {
		return out, err
	}
	return out, json.Unmarshal(chk, &out.Check)
}

// save: a new calendar (id 0) or a new revision of the user's own. A published calendar whose new revision breaks a
// rule goes back to draft.
func (c *Calendar) save(ctx context.Context, user int64, id int64, d Document, now time.Time) (SavedRef, error) {
	if err := d.tidy(); err != nil {
		return SavedRef{}, err
	}
	chk, err := c.checkDoc(ctx, d, now)
	if err != nil {
		return SavedRef{}, err
	}
	doc, _ := json.Marshal(d)
	cj, _ := json.Marshal(chk)
	tx, err := c.pool.Begin(ctx)
	if err != nil {
		return SavedRef{}, err
	}
	defer tx.Rollback(ctx)
	out := SavedRef{ID: id, Revision: 1, Status: "draft"}
	if id == 0 {
		var n int
		if err := tx.QueryRow(ctx, `select count(*) from app.calendars where owner_id = $1`, user).Scan(&n); err != nil {
			return out, err
		}
		if n >= maxCalendars {
			return out, web.Errorf(http.StatusConflict, "too_many_calendars", "an account keeps at most %d calendars: delete one first", maxCalendars)
		}
		if err := tx.QueryRow(ctx, `insert into app.calendars (owner_id, title) values ($1, $2) returning id`, user, d.Title).Scan(&out.ID); err != nil {
			return out, err
		}
	} else {
		err := tx.QueryRow(ctx, `
			update app.calendars set current_revision = current_revision + 1, title = $3, updated_at = now(),
			       status = case when $4 then status else 'draft' end
			where id = $1 and owner_id = $2 returning current_revision, status`, id, user, d.Title, chk.Publishable).Scan(&out.Revision, &out.Status)
		if errors.Is(err, pgx.ErrNoRows) {
			return out, errNotFound
		}
		if err != nil {
			return out, err
		}
	}
	if _, err := tx.Exec(ctx, `insert into app.calendar_revisions (calendar_id, revision, document, check_result) values ($1, $2, $3, $4)`,
		out.ID, out.Revision, doc, cj); err != nil {
		return out, err
	}
	return out, tx.Commit(ctx)
}

// setStatus publishes (only when the current revision breaks no rule) or unpublishes the user's own calendar.
func (c *Calendar) setStatus(ctx context.Context, user, id int64, publish bool) (SavedRef, error) {
	cal, err := c.getSaved(ctx, id, user)
	if err != nil || !cal.Mine {
		return SavedRef{}, errNotFound
	}
	status := "draft"
	if publish {
		if !cal.Check.Publishable {
			return SavedRef{}, web.Errorf(http.StatusConflict, "not_publishable", "a calendar is published only when every season line keeps every rule")
		}
		status = "published"
	}
	// only the revision just checked: a save in between makes this a conflict (the new revision has its own check)
	tag, err := c.pool.Exec(ctx, `update app.calendars set status = $3, updated_at = now() where id = $1 and owner_id = $2 and current_revision = $4`,
		id, user, status, cal.Revision)
	if err != nil {
		return SavedRef{}, err
	}
	if tag.RowsAffected() == 0 {
		return SavedRef{}, web.Errorf(http.StatusConflict, "calendar_changed", "the calendar was saved again in the meantime: reload it and try again")
	}
	return SavedRef{ID: id, Revision: cal.Revision, Status: status}, nil
}

func pathID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		return 0, errNotFound
	}
	return id, nil
}

func viewer(r *http.Request) int64 {
	if s, ok := auth.FromContext(r.Context()); ok {
		return s.User.ID
	}
	return 0
}

func (c *Calendar) savedRoutes(mux *http.ServeMux) {
	reply := func(w http.ResponseWriter, r *http.Request, v any, err error) {
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		web.JSON(w, http.StatusOK, v)
	}
	mux.HandleFunc("GET /api/v1/calendars", func(w http.ResponseWriter, r *http.Request) {
		out, err := c.list(r.Context(), "c.status = 'published'")
		reply(w, r, out, err)
	})
	mux.Handle("GET /api/v1/calendars/mine", web.NoStore(auth.RequireUser(func(w http.ResponseWriter, r *http.Request) {
		out, err := c.list(r.Context(), "c.owner_id = $1", viewer(r))
		reply(w, r, out, err)
	})))
	mux.Handle("GET /api/v1/calendars/{id}", web.NoStore(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, err := pathID(r)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := c.getSaved(r.Context(), id, viewer(r))
		reply(w, r, out, err)
	})))
	decode := func(w http.ResponseWriter, r *http.Request) (Document, error) {
		var d Document
		err := web.DecodeLimit(w, r, &d, 256<<10)
		return d, err
	}
	mux.Handle("POST /api/v1/calendars", web.NoStore(auth.RequireUser(func(w http.ResponseWriter, r *http.Request) {
		d, err := decode(w, r)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := c.save(r.Context(), viewer(r), 0, d, time.Now().UTC())
		reply(w, r, out, err)
	})))
	mux.Handle("PUT /api/v1/calendars/{id}", web.NoStore(auth.RequireUser(func(w http.ResponseWriter, r *http.Request) {
		id, err := pathID(r)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		d, err := decode(w, r)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		out, err := c.save(r.Context(), viewer(r), id, d, time.Now().UTC())
		reply(w, r, out, err)
	})))
	for _, p := range []struct {
		path    string
		publish bool
	}{{"publish", true}, {"unpublish", false}} {
		mux.Handle(fmt.Sprintf("POST /api/v1/calendars/{id}/%s", p.path), web.NoStore(auth.RequireUser(func(w http.ResponseWriter, r *http.Request) {
			id, err := pathID(r)
			if err != nil {
				web.Fail(w, r, err)
				return
			}
			out, err := c.setStatus(r.Context(), viewer(r), id, p.publish)
			reply(w, r, out, err)
		})))
	}
	mux.Handle("DELETE /api/v1/calendars/{id}", web.NoStore(auth.RequireUser(func(w http.ResponseWriter, r *http.Request) {
		id, err := pathID(r)
		if err != nil {
			web.Fail(w, r, err)
			return
		}
		tag, err := c.pool.Exec(r.Context(), `delete from app.calendars where id = $1 and owner_id = $2`, id, viewer(r))
		if err == nil && tag.RowsAffected() == 0 {
			err = errNotFound
		}
		reply(w, r, SavedRef{ID: id, Status: "deleted"}, err)
	})))
}
