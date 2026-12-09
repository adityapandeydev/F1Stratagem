package web

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func serve(t *testing.T, h http.Handler, method, accept string) *http.Response {
	t.Helper()
	r := httptest.NewRequest(method, "/x", nil)
	if accept != "" {
		r.Header.Set("Accept-Encoding", accept)
	}
	w := httptest.NewRecorder()
	Gzip(h).ServeHTTP(w, r)
	return w.Result()
}

func body(t *testing.T, res *http.Response) []byte {
	t.Helper()
	var rd io.Reader = res.Body
	if res.Header.Get("Content-Encoding") == "gzip" {
		z, err := gzip.NewReader(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		rd = z
	}
	b, err := io.ReadAll(rd)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestGzipJSONRoundTrip(t *testing.T) {
	payload := []byte(`{"laps":[` + strings.Repeat(`{"id":"r:1.23","lap_time_s":91.677},`, 500) + `{}]}`)
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Content-Length", strconv.Itoa(len(payload)))
		w.Write(payload)
	})
	res := serve(t, h, http.MethodGet, "gzip, deflate, br")
	if res.Header.Get("Content-Encoding") != "gzip" || res.Header.Get("Content-Length") != "" {
		t.Fatalf("not compressed: %v", res.Header)
	}
	if !strings.Contains(res.Header.Get("Vary"), "Accept-Encoding") {
		t.Fatal("no Vary")
	}
	if got := body(t, res); !bytes.Equal(got, payload) {
		t.Fatal("body changed")
	}
	// no gzip accepted: unchanged
	res = serve(t, h, http.MethodGet, "")
	if res.Header.Get("Content-Encoding") != "" || res.Header.Get("Content-Length") != strconv.Itoa(len(payload)) || !bytes.Equal(body(t, res), payload) {
		t.Fatal("identity response changed")
	}
	res = serve(t, h, http.MethodGet, "gzip;q=0")
	if res.Header.Get("Content-Encoding") != "" {
		t.Fatal("compressed although refused")
	}
}

func TestGzipPassesThrough(t *testing.T) {
	cases := map[string]http.HandlerFunc{
		"event stream": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			w.Write(bytes.Repeat([]byte("data: x\n\n"), 400))
		},
		"not modified": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("ETag", `"a.1"`)
			w.WriteHeader(http.StatusNotModified)
		},
		"short": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Content-Length", "2")
			w.Write([]byte("{}"))
		},
		"image": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "image/png")
			w.Write(bytes.Repeat([]byte{1}, 4000))
		},
		"encoded": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Content-Encoding", "br")
			w.Write(bytes.Repeat([]byte{1}, 4000))
		},
	}
	for name, h := range cases {
		res := serve(t, h, http.MethodGet, "gzip")
		if enc := res.Header.Get("Content-Encoding"); enc == "gzip" {
			t.Errorf("%s: compressed", name)
		}
	}
	res := serve(t, cases["short"], http.MethodHead, "gzip")
	if res.Header.Get("Content-Encoding") != "" {
		t.Error("HEAD compressed")
	}
}

func TestGzipFlushReachesWriter(t *testing.T) {
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write(bytes.Repeat([]byte("a"), 3000))
		if err := http.NewResponseController(w).Flush(); err != nil {
			t.Errorf("flush: %v", err)
		}
	})
	res := serve(t, h, http.MethodGet, "gzip")
	if len(body(t, res)) != 3000 {
		t.Fatal("body lost")
	}
}
