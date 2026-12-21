package calendar

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func at(s string) time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		panic(err)
	}
	return t
}

func TestWeekendOf(t *testing.T) {
	for d, want := range map[string]int{
		"2026-03-01": 1, "2026-12-13": 42, "2026-12-20": 0, "2026-02-15": 0,
		"2027-03-14": 3, "2027-03-12": 3, // the Friday belongs to its Sunday
		"2023-11-18": 39, "2023-11-19": 39, // a Saturday race to the Sunday after it
		"2023-02-26": 1, "2023-03-05": 2, // 1 March 2023 is a Wednesday: the Sunday before is nearer
	} {
		if got := weekendOf(day(d)); got != want {
			t.Errorf("%s: weekend %d, want %d", d, got, want)
		}
	}
}

func TestChanceIn(t *testing.T) {
	var h []rainHour
	for i, p := range []float64{90, 10, 40, 80, 5} { // the hours ending 13:00 to 17:00
		h = append(h, rainHour{end: at("2027-03-14T13:00:00Z").Add(time.Duration(i) * time.Hour), chance: p})
	}
	for _, c := range []struct {
		from, to string
		want     int
		ok       bool
	}{
		{"13:00", "15:00", 40, true}, // the hours ending 14:00 and 15:00, not the one before the start
		{"13:30", "15:30", 80, true}, // a half hour counts its whole hour
		{"16:00", "17:00", 5, true},
		{"16:00", "18:00", 0, false}, // past the forecast's end
		{"11:00", "13:00", 0, false}, // before its start
	} {
		got, ok := chanceIn(h, at("2027-03-14T"+c.from+":00Z"), at("2027-03-14T"+c.to+":00Z"))
		if ok != c.ok || (ok && got != c.want) {
			t.Errorf("%s-%s: %d %v, want %d %v", c.from, c.to, got, ok, c.want, c.ok)
		}
	}
}

func TestForecastFetchedOnceAnHour(t *testing.T) {
	calls, fail := 0, false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if fail {
			http.Error(w, "down", http.StatusBadGateway)
			return
		}
		fmt.Fprint(w, `{"hourly":{"time":[1805036400,1805040000],"precipitation_probability":[30,null]}}`)
	}))
	defer srv.Close()
	c := New(nil, Sources{Forecast: srv.URL, Client: srv.Client()})
	now := at("2027-03-13T10:00:00Z")
	get := func(after time.Duration) (rainForecast, error) {
		return c.forecast(context.Background(), "bahrain", 26, 50, now.Add(after))
	}
	if f, err := get(0); err != nil || len(f.hours) != 1 || f.hours[0].chance != 30 {
		t.Fatalf("first: %+v %v", f, err)
	}
	get(50 * time.Minute)
	if calls != 1 {
		t.Fatalf("%d calls within the hour, want 1", calls)
	}
	fail = true
	if f, err := get(2 * time.Hour); err != nil || !f.fetched.Equal(now) {
		t.Errorf("a failed fetch must keep the last forecast: %+v %v", f, err)
	}
	get(2*time.Hour + time.Minute)
	if calls != 2 {
		t.Errorf("%d calls, want no retry within 5 minutes", calls)
	}
	if _, err := get(7 * time.Hour); err == nil {
		t.Error("a forecast older than 6 hours must not be used")
	}
}

// The forecast is for everyone: the fetch goes on when the visitor who started it leaves.
func TestForecastOutlivesTheVisitor(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"hourly":{"time":[1805036400],"precipitation_probability":[30]}}`)
	}))
	defer srv.Close()
	c := New(nil, Sources{Forecast: srv.URL, Client: srv.Client()})
	gone, leave := context.WithCancel(context.Background())
	leave()
	if f, err := c.forecast(gone, "bahrain", 26, 50, at("2027-03-13T10:00:00Z")); err != nil || len(f.hours) != 1 {
		t.Errorf("%+v %v", f, err)
	}
}
