package server

import (
	"strings"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/history"
)

func TestGarageReadsOneSide(t *testing.T) {
	b := newHistory(t).browser()
	v := get[history.GarageSide](t, b, "/api/v1/garage/drivers/max_verstappen?circuit=bahrain", "garage-side")
	if v.Name != "Max Verstappen" || *v.Code != "VER" || v.Team.ID != "red_bull" || v.Season != 2024 || v.Wins != 3 || *v.Position != 1 || *v.Points != 50 {
		t.Fatalf("driver: %+v", v)
	}
	if len(v.Years) != 2 || !v.Years[0].Champion || v.Years[1].Champion || v.Years[1].Wins != 2 {
		t.Fatalf("years: %+v", v.Years)
	}
	// the sealed weekend is in the database and must not show
	if len(v.Weekends) != 2 || v.Weekends[1].EventKey != "2024-02" || v.Weekends[1].Outcome != "won" || *v.Weekends[1].Place != 1 {
		t.Fatalf("weekends: %+v", v.Weekends)
	}
	if c := v.Circuit; c == nil || c.Races != 2 || c.Wins != 2 || c.Podiums != 2 || c.Visits[0].EventKey != "2023-01" {
		t.Fatalf("circuit: %+v", c)
	}
	r := get[history.GarageSide](t, b, "/api/v1/garage/constructors/red_bull", "garage-side")
	if r.Name != "Red Bull" || r.Team != nil || r.Circuit != nil || len(r.Weekends) != 1 || r.Weekends[0].Points != 25 || len(r.Drivers) != 1 {
		t.Fatalf("team: %+v", r)
	}
	want(t, b.do("GET", "/api/v1/garage/drivers/nobody", ""), 404, "not_found")
	want(t, b.do("GET", "/api/v1/garage/drivers/max_verstappen?circuit=a%20b", ""), 422, "invalid_circuit")
}

func TestGarageOfAMember(t *testing.T) {
	e := newHistory(t)
	a, b := e.browser(), e.browser()
	want(t, a.do("GET", "/api/v1/my-garage", ""), 401, "not_signed_in")
	want(t, a.register("ana@example.com", pwA, "Ana"), 201, "")
	want(t, b.register("ben@example.com", pwB, "Ben"), 201, "")
	has := func(r resp, parts ...string) {
		t.Helper()
		for _, p := range parts {
			if r.status != 200 || !strings.Contains(strings.ReplaceAll(r.raw, " ", ""), p) {
				t.Fatalf("%d %s: no %s", r.status, r.raw, p)
			}
		}
	}
	has(a.do("GET", "/api/v1/my-garage", ""), `"saved":false`, `"mark":false`, `"driver":null`)
	has(a.do("PUT", "/api/v1/my-garage", `{"driver":"max_verstappen","constructor":"ferrari","mark":true}`), `"saved":true`)
	has(a.do("GET", "/api/v1/my-garage", ""), `"driver":"max_verstappen"`, `"constructor":"ferrari"`, `"mark":true`, `"saved":true`)
	has(b.do("GET", "/api/v1/my-garage", ""), `"saved":false`) // nobody sees another member's
	has(a.do("PUT", "/api/v1/my-garage", `{"driver":null,"constructor":"ferrari","mark":false}`), `"driver":null`)
	want(t, a.do("PUT", "/api/v1/my-garage", `{"driver":"nobody","constructor":null,"mark":false}`), 422, "unknown_pick")
	a.csrf = "wrong"
	want(t, a.do("PUT", "/api/v1/my-garage", `{"driver":null,"constructor":null,"mark":false}`), 403, "bad_csrf")
}
