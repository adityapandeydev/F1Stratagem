package live

import (
	"bufio"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/aditya/f1stratagem/api/internal/testdb"
)

func server(t *testing.T) *httptest.Server {
	mux := http.NewServeMux()
	hub := New(nil)
	mux.Handle("POST /internal/live/snapshot", requireToken("secret", hub.post))
	mux.HandleFunc("GET /api/live", hub.get)
	mux.HandleFunc("GET /api/live/stream", hub.stream)
	mux.HandleFunc("GET /api/live/weekend", hub.sessions)
	s := httptest.NewServer(mux)
	t.Cleanup(s.Close)
	return s
}

func postSnap(t *testing.T, s *httptest.Server, token, body string) int {
	req, _ := http.NewRequest("POST", s.URL+"/internal/live/snapshot", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	return res.StatusCode
}

func get(t *testing.T, url string) string {
	res, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return string(b)
}

func TestLatestSnapshot(t *testing.T) {
	s := server(t)
	if got := get(t, s.URL+"/api/live"); !strings.Contains(got, `"live":false`) {
		t.Fatalf("before any snapshot: %s", got)
	}
	if c := postSnap(t, s, "wrong", `{"a":1}`); c != http.StatusUnauthorized {
		t.Fatalf("wrong token accepted: %d", c)
	}
	if c := postSnap(t, s, "secret", `not json`); c != http.StatusBadRequest {
		t.Fatalf("bad JSON accepted: %d", c)
	}
	if c := postSnap(t, s, "secret", `{"lap":1}`); c != http.StatusNoContent {
		t.Fatalf("snapshot refused: %d", c)
	}
	postSnap(t, s, "secret", `{"lap":2}`)
	if got := get(t, s.URL+"/api/live"); got != `{"lap":2}` {
		t.Fatalf("latest: %s", got)
	}
}

func TestStream(t *testing.T) {
	s := server(t)
	postSnap(t, s, "secret", "{\n  \"lap\": 1\n}")
	res, err := http.Get(s.URL + "/api/live/stream")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	lines := make(chan string, 10)
	go func() {
		sc := bufio.NewScanner(res.Body)
		for sc.Scan() {
			if l := sc.Text(); strings.HasPrefix(l, "data: ") {
				lines <- l
			}
		}
	}()
	want := func(s string) {
		select {
		case l := <-lines:
			if l != "data: "+s {
				t.Fatalf("got %q want %q", l, s)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("no event %s", s)
		}
	}
	want(`{"lap":1}`) // the latest, on connect
	time.Sleep(100 * time.Millisecond)
	postSnap(t, s, "secret", `{"lap":2}`)
	want(`{"lap":2}`)
}

func TestReadsArePublicAndPostingNeedsTheToken(t *testing.T) {
	mux := http.NewServeMux()
	New(nil).Routes(mux, "secret")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/live", nil))
	if w.Code != http.StatusOK {
		t.Errorf("/api/live without a session returned %d, want 200", w.Code)
	}
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/internal/live/snapshot", strings.NewReader(`{"a":1}`)))
	if w.Code != http.StatusUnauthorized {
		t.Errorf("posting without the token returned %d, want 401", w.Code)
	}
}

func TestWeekendSessions(t *testing.T) {
	s := server(t)
	snap := func(meeting, name, start, rain, drivers string) {
		postSnap(t, s, "secret", `{"session":{"name":"`+name+`","type":"Practice","start":"`+start+`","meeting":"`+meeting+`","status":"Started"},"weather":{"air":24,"rain":`+rain+`},"drivers":[`+drivers+`]}`)
	}
	if got := get(t, s.URL+"/api/live/weekend"); !strings.Contains(got, `"sessions":[]`) {
		t.Fatalf("before any session: %s", got)
	}
	snap("A", "Practice 1", "2027-03-12T14:30:00", "true", `{"code":"VER","position":2,"laps":3,"best":"1:31.0","gap":"+0.5"},{"code":"NOR","position":1,"laps":4,"best":"1:30.5"},{"code":"RUS","position":3,"laps":0,"best":null}`)
	snap("A", "Practice 1", "2027-03-12T14:30:00", "false", `{"code":"VER","position":1,"laps":5,"best":"1:30.1"},{"code":"NOR","position":2,"laps":4,"best":"1:30.5","gap":"+0.4"}`)
	snap("A", "Practice 2", "2027-03-12T18:00:00", "false", ``)
	got := get(t, s.URL+"/api/live/weekend")
	for _, want := range []string{`"top":[{"code":"VER"`, `"laps":9`, `"wet":true`, `"name":"Practice 2"`} {
		if !strings.Contains(got, want) {
			t.Errorf("%s missing in %s", want, got)
		}
	}
	if strings.Count(got, `"Practice 1"`) != 1 {
		t.Errorf("one entry a session: %s", got)
	}
	snap("B", "Practice 1", "2027-03-19T14:30:00", "false", ``)
	if got := get(t, s.URL+"/api/live/weekend"); strings.Contains(got, `"Practice 2"`) {
		t.Errorf("a new weekend starts empty: %s", got)
	}
}

// A restart in the middle of a weekend keeps what its sessions ended with.
func TestWeekendSurvivesRestart(t *testing.T) {
	pool := testdb.New(t)
	snap := func(name, start, status, first string) string {
		return `{"session":{"name":"` + name + `","type":"Practice","start":"` + start + `","meeting":"Test Grand Prix","status":"` + status + `"},"weather":{"air":24},
			"drivers":[{"code":"` + first + `","position":1,"best":"1:20.0","laps":9}]}`
	}
	start := func() *httptest.Server {
		mux := http.NewServeMux()
		New(pool).Routes(mux, "secret")
		s := httptest.NewServer(mux)
		t.Cleanup(s.Close)
		return s
	}
	one := start()
	postSnap(t, one, "secret", snap("Practice 1", "2027-05-07T12:00:00", "Started", "AAA"))
	postSnap(t, one, "secret", snap("Practice 1", "2027-05-07T12:00:00", "Finished", "BBB"))
	two := start()
	if got := get(t, two.URL+"/api/live/weekend"); !strings.Contains(got, `"BBB"`) {
		t.Fatalf("after a restart: %s", got)
	}
	postSnap(t, start(), "secret", snap("Practice 2", "2027-05-07T16:00:00", "Started", "CCC"))
	if got := get(t, start().URL+"/api/live/weekend"); !strings.Contains(got, `"BBB"`) || !strings.Contains(got, `"CCC"`) {
		t.Fatalf("the next session after a restart: %s", got)
	}
}

// An idle stream says that it is alive, in a form a page can hear.
func TestStreamPings(t *testing.T) {
	old := pingEvery
	pingEvery = 20 * time.Millisecond
	t.Cleanup(func() { pingEvery = old })
	s := server(t)
	res, err := http.Get(s.URL + "/api/live/stream")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	line, err := bufio.NewReader(res.Body).ReadString('\n')
	if err != nil || line != "event: ping\n" {
		t.Fatalf("%q %v", line, err)
	}
}
