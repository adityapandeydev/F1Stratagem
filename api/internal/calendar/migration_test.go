package calendar

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/testdb"
	"github.com/aditya/f1stratagem/api/migrations"
)

// A calendar saved with real years (2027-2029) becomes Years 1-3 on the nearest weekends: same venues, order and gaps, in
// the document and in its check, whatever order its years were stored in; running the migration again changes nothing.
func TestMigrationToYears(t *testing.T) {
	pool := testdb.New(t)
	ctx := context.Background()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	_, err := pool.Exec(ctx, `
		insert into app.users (id, email, email_normalized, display_name, password_hash) overriding system value values (1, 'a@example.com', 'a@example.com', 'A', 'x');
		insert into app.calendars (id, owner_id, title) overriding system value values (1, 1, 'Old');
		insert into app.calendar_revisions (calendar_id, revision, document, check_result) values (1, 1,
		 '{"title":"Old","philosophy":"why","first_season":2027,"permanent":["a"],"rotations":[["b","c"],["d","e","f"]],"seasons":[
		   {"season":2027,"races":[{"circuit":"a","date":"2027-03-07"},{"circuit":"b","date":"2027-03-14"},{"circuit":"d","date":"2027-12-12"}]},
		   {"season":2029,"races":[{"circuit":"a","date":"2029-03-04"},{"circuit":"b","date":"2029-07-01"},{"circuit":"f","date":"2029-12-09"}]},
		   {"season":2028,"races":[]}]}',
		 '{"problems":[],"cycle_years":6,"publishable":true,"seasons":[{"season":2028,"venues":["a","c","e"],"best":null,"proved":false,"gap_km":0,"infeasible":null,
		   "user":{"total_km":12,"races":[{"circuit":"a","date":"2028-03-05","leg_km":0,"warnings":["hot"]},{"circuit":"c","date":"2028-12-10","leg_km":12,"warnings":[]}]},"broken":[],"more_km":null}]}')`)
	must(err)
	sql, err := migrations.Files.ReadFile("0007_calendar_years.sql")
	must(err)
	for range 2 {
		_, err = pool.Exec(ctx, string(sql))
		must(err)
		var doc, chk []byte
		must(pool.QueryRow(ctx, `select document, check_result from app.calendar_revisions`).Scan(&doc, &chk))
		var d Document
		var raw map[string]any
		must(json.Unmarshal(doc, &d))
		must(json.Unmarshal(doc, &raw))
		if _, left := raw["first_season"]; left || d.Title != "Old" || d.Philosophy != "why" || len(d.Rotations) != 2 {
			t.Fatalf("document %s", doc)
		}
		want := []UserSeason{{1, []UserRace{{"a", 2}, {"b", 3}, {"d", 42}}}, {3, []UserRace{{"a", 1}, {"b", 18}, {"f", 41}}}, {2, []UserRace{}}}
		if !reflect.DeepEqual(d.Seasons, want) {
			t.Fatalf("seasons %+v, want %+v", d.Seasons, want)
		}
		var b BuildResponse
		must(json.Unmarshal(chk, &b))
		s := b.Seasons[0]
		if !b.Publishable || b.CycleYears != 6 || s.Year != 2 || s.Best != nil || s.User.TotalKm != 12 ||
			!reflect.DeepEqual(s.User.Races, []BuiltRace{{"a", 2, 0, []string{"hot"}}, {"c", 42, 12, []string{}}}) {
			t.Fatalf("check %s", chk)
		}
	}
}
