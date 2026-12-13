package analysis

import (
	"net/http/httptest"
	"testing"
)

func TestClearChange(t *testing.T) {
	v := func(x float64) *float64 { return &x }
	for _, x := range []struct {
		first, rest, half *float64
		want              string
	}{
		{v(0.5), v(0), v(0.4), "gained"}, {v(0), v(0.5), v(0.4), "lost"}, {v(0.3), v(0), v(0.4), ""}, {nil, v(0), v(0.4), ""},
	} {
		if got := clearChange(x.first, x.rest, x.half); got != x.want {
			t.Errorf("clear change %q, want %q", got, x.want)
		}
	}
}

func TestRookiesQuery(t *testing.T) {
	for _, x := range []struct {
		query            string
		from             int
		session, against string
	}{
		{"", 1996, "qualifying", "average"},
		{"?session=race&against=teammate", 1996, "race", "teammate"},
		{"?from=1980", 1980, "qualifying", "teammate"},
	} {
		from, session, against, err := rookiesQuery(httptest.NewRequest("GET", "/api/v1/rookies"+x.query, nil))
		if err != nil || from != x.from || session != x.session || against != x.against {
			t.Errorf("%q: %d %s %s %v", x.query, from, session, against, err)
		}
	}
	for _, q := range []string{"?from=1990", "?session=sprint", "?against=field", "?from=1980&session=race", "?from=1980&against=average"} {
		if _, _, _, err := rookiesQuery(httptest.NewRequest("GET", "/api/v1/rookies"+q, nil)); err == nil {
			t.Errorf("%q: no error", q)
		}
	}
}

func TestNameOfID(t *testing.T) {
	if got := nameOfID("andy_sutcliffe"); got != "Andy Sutcliffe" {
		t.Errorf("name %q", got)
	}
}
