package history

import (
	"context"
	"net/http"
	"regexp"
	"strconv"

	"github.com/aditya/f1stratagem/api/internal/web"
)

var (
	eventKeyRe = regexp.MustCompile(`^\d{4}-\d{2}$`)
	idRe       = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	layoutRe   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}/[A-Za-z0-9_.-]{1,64}$`)
)

// Routes registers the history routes; wrap is the response cache; each route names the
// query parameters it reads.
func (s *Store) Routes(mux *http.ServeMux, wrap web.Wrap) {
	route := func(pattern string, f func(*http.Request) (any, error), params ...string) {
		mux.Handle(pattern, wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			out, err := f(r)
			if err != nil {
				web.Fail(w, r, err)
				return
			}
			web.JSON(w, http.StatusOK, out)
		}), params...))
	}
	route("GET /api/v1/seasons", func(r *http.Request) (any, error) { return s.Seasons(r.Context()) })
	route("GET /api/v1/search/index", func(r *http.Request) (any, error) { return s.SearchIndex(r.Context()) })
	route("GET /api/v1/history/points-systems", func(r *http.Request) (any, error) { return s.PointsSystems(r.Context()) })
	route("GET /api/v1/seasons/{season}/points-systems", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonPoints(r.Context(), season)
	})
	route("GET /api/v1/history/reliability", func(r *http.Request) (any, error) { return s.Reliability(r.Context()) })
	route("GET /api/v1/seasons/{season}/reliability", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonReliability(r.Context(), season)
	})
	route("GET /api/v1/history/circuits", func(r *http.Request) (any, error) { return s.Circuits(r.Context()) })
	route("GET /api/v1/history/circuits/{circuit}/leaderboard", func(r *http.Request) (any, error) {
		circuit := r.PathValue("circuit")
		if !idRe.MatchString(circuit) {
			return nil, invalidParam("circuit", "circuit must be a circuit id like yas_marina")
		}
		entity, err := oneOf(r, "entity", "driver", "driver", "constructor")
		if err != nil {
			return nil, err
		}
		from, to := 1950, 2100
		for name, v := range map[string]*int{"from": &from, "to": &to} {
			if q := r.URL.Query().Get(name); q != "" {
				n, err := strconv.Atoi(q)
				if err != nil || n < 1950 || n > 2100 {
					return nil, invalidParam(name, "%s must be a year from 1950", name)
				}
				*v = n
			}
		}
		return s.CircuitLeaderboard(r.Context(), circuit, entity, from, to)
	}, "entity", "from", "to")
	route("GET /api/v1/seasons/{season}/teammates", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		asOf, err := eventParam(r.URL.Query().Get("as_of"), "as_of")
		if err != nil {
			return nil, err
		}
		return s.Teammates(r.Context(), season, asOf)
	}, "as_of")
	route("GET /api/v1/seasons/{season}/driver-pace", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		asOf, err := eventParam(r.URL.Query().Get("as_of"), "as_of")
		if err != nil {
			return nil, err
		}
		return s.DriverPace(r.Context(), season, asOf)
	}, "as_of")
	route("GET /api/v1/history/circuits/{circuit}", func(r *http.Request) (any, error) {
		circuit := r.PathValue("circuit")
		if !idRe.MatchString(circuit) {
			return nil, invalidParam("circuit", "circuit must be a circuit id like yas_marina")
		}
		return s.Circuit(r.Context(), circuit)
	})
	route("GET /api/v1/circuits/{circuit}/map", func(r *http.Request) (any, error) {
		circuit := r.PathValue("circuit")
		if !idRe.MatchString(circuit) {
			return nil, invalidParam("circuit", "circuit must be a circuit id like yas_marina")
		}
		// a sealed or unknown weekend falls back to the circuit's newest map
		event := r.URL.Query().Get("event")
		if event != "" && !eventKeyRe.MatchString(event) {
			return nil, invalidParam("event", "event must be an event key like 2024-05")
		}
		layout := r.URL.Query().Get("layout")
		if layout != "" && !layoutRe.MatchString(layout) {
			return nil, invalidParam("layout", "layout must be a layout id like yas_marina/2021")
		}
		return s.CircuitMap(r.Context(), circuit, event, layout)
	}, "event", "layout")
	route("GET /api/v1/history/drivers", func(r *http.Request) (any, error) { return s.Directory(r.Context(), "drivers") })
	route("GET /api/v1/history/drivers/{id}/starts", func(r *http.Request) (any, error) {
		id, _, err := entityParams(r)
		if err != nil {
			return nil, err
		}
		return s.DriverStarts(r.Context(), id)
	})
	recordKind := func(r *http.Request) (string, error) {
		kind := r.PathValue("kind")
		if _, ok := recordKinds[kind]; !ok {
			return "", notFound("no records of %s", kind)
		}
		return kind, nil
	}
	route("GET /api/v1/records/{kind}", func(r *http.Request) (any, error) {
		kind, err := recordKind(r)
		if err != nil {
			return nil, err
		}
		return s.Records(r.Context(), kind)
	})
	route("GET /api/v1/records/{kind}/{record}", func(r *http.Request) (any, error) {
		kind, err := recordKind(r)
		if err != nil {
			return nil, err
		}
		if !idRe.MatchString(r.PathValue("record")) {
			return nil, invalidParam("record", "record must be a record id like wins")
		}
		return s.Record(r.Context(), kind, r.PathValue("record"))
	})
	route("GET /api/v1/history/strike-rate", func(r *http.Request) (any, error) {
		count, err := oneOf(r, "count", strikeCounts[0], strikeCounts...)
		if err != nil {
			return nil, err
		}
		return s.StrikeRate(r.Context(), count)
	}, "count")
	route("GET /api/v1/history/strike-rate/{driver}", func(r *http.Request) (any, error) {
		id := r.PathValue("driver")
		if !idRe.MatchString(id) {
			return nil, invalidParam("driver", "unknown driver id format")
		}
		return s.StrikeCareer(r.Context(), id)
	})
	for path, read := range map[string]func(context.Context, string, string) (GarageSide, error){"drivers": s.GarageDriver, "constructors": s.GarageTeam} {
		route("GET /api/v1/garage/"+path+"/{id}", func(r *http.Request) (any, error) {
			id, circuit := r.PathValue("id"), r.URL.Query().Get("circuit")
			if !idRe.MatchString(id) {
				return nil, invalidParam("id", "unknown id format")
			}
			if circuit != "" && !idRe.MatchString(circuit) {
				return nil, invalidParam("circuit", "circuit must be a circuit id like yas_marina")
			}
			return read(r.Context(), id, circuit)
		}, "circuit")
	}
	route("GET /api/v1/history/constructors", func(r *http.Request) (any, error) {
		return s.Directory(r.Context(), "constructors")
	})
	route("GET /api/v1/history/engines", func(r *http.Request) (any, error) { return s.Directory(r.Context(), "engines") })
	route("GET /api/v1/history/nations", func(r *http.Request) (any, error) { return s.Directory(r.Context(), "nations") })
	route("GET /api/v1/seasons/{season}", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.Season(r.Context(), season)
	})
	route("GET /api/v1/seasons/{season}/standings", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		champ, err := oneOf(r, "championship", "drivers", "drivers", "constructors")
		if err != nil {
			return nil, err
		}
		asOf, err := eventParam(r.URL.Query().Get("as_of"), "as_of")
		if err != nil {
			return nil, err
		}
		return s.Standings(r.Context(), season, champ, asOf)
	}, "as_of", "championship")
	route("GET /api/v1/seasons/{season}/races", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.Races(r.Context(), season)
	})
	route("GET /api/v1/seasons/{season}/progression", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		asOf, err := eventParam(r.URL.Query().Get("as_of"), "as_of")
		if err != nil {
			return nil, err
		}
		return s.Progression(r.Context(), season, asOf)
	}, "as_of")
	weekend := func(path string, read func(context.Context, int, int) (any, error)) {
		route("GET /api/v1/seasons/{season}/rounds/{round}/"+path, func(r *http.Request) (any, error) {
			season, err := seasonParam(r)
			if err != nil {
				return nil, err
			}
			round, err := strconv.Atoi(r.PathValue("round"))
			if err != nil || round < 1 || round > 99 {
				return nil, web.Errorf(http.StatusBadRequest, "invalid_round", "round must be a positive whole number")
			}
			return read(r.Context(), season, round)
		})
	}
	weekend("stakes", func(ctx context.Context, season, round int) (any, error) { return s.Stakes(ctx, season, round) })
	weekend("records", func(ctx context.Context, season, round int) (any, error) { return s.RecordReach(ctx, season, round) })
	route("GET /api/v1/seasons/{season}/stats", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		entity, err := oneOf(r, "entity", "driver", "driver", "constructor")
		if err != nil {
			return nil, err
		}
		asOf, err := eventParam(r.URL.Query().Get("as_of"), "as_of")
		if err != nil {
			return nil, err
		}
		return s.SeasonStats(r.Context(), season, entity, asOf)
	}, "as_of", "entity")
	route("GET /api/v1/events/{event}", func(r *http.Request) (any, error) {
		return withEvent(r, s.Event)
	})
	route("GET /api/v1/events/{event}/results", func(r *http.Request) (any, error) {
		session, err := oneOf(r, "session", "race", "race", "sprint")
		if err != nil {
			return nil, err
		}
		return withEvent(r, func(ctx context.Context, key string) (ResultsResponse, error) { return s.Results(ctx, key, session) })
	}, "session")
	route("GET /api/v1/events/{event}/qualifying", func(r *http.Request) (any, error) {
		return withEvent(r, s.Qualifying)
	})
	route("GET /api/v1/drivers/{id}", func(r *http.Request) (any, error) {
		id, asOf, err := entityParams(r)
		if err != nil {
			return nil, err
		}
		return s.Driver(r.Context(), id, asOf)
	}, "as_of")
	route("GET /api/v1/constructors/{id}", func(r *http.Request) (any, error) {
		id, asOf, err := entityParams(r)
		if err != nil {
			return nil, err
		}
		return s.Constructor(r.Context(), id, asOf)
	}, "as_of")
}

func invalidParam(name, format string, args ...any) error {
	return web.Errorf(http.StatusUnprocessableEntity, "invalid_"+name, format, args...)
}

func seasonParam(r *http.Request) (int, error) {
	season, err := strconv.Atoi(r.PathValue("season"))
	if err != nil || season < 1950 || season > 2100 {
		return 0, invalidParam("season", "season must be a year from 1950")
	}
	return season, nil
}

// eventParam checks an event key (empty allowed: the caller's default). Sealed events
// are answered as not found.
func eventParam(value, name string) (string, error) {
	if value == "" {
		return "", nil
	}
	if !eventKeyRe.MatchString(value) {
		return "", invalidParam(name, "%s must be an event key like 2024-05", name)
	}
	if IsSealed(value) {
		return "", notFound("no event %s", value)
	}
	return value, nil
}

func withEvent[T any](r *http.Request, f func(context.Context, string) (T, error)) (any, error) {
	key := r.PathValue("event")
	if !eventKeyRe.MatchString(key) {
		return nil, invalidParam("event", "the event must be a key like 2024-05")
	}
	if IsSealed(key) {
		return nil, notFound("no event %s", key)
	}
	return f(r.Context(), key)
}

func oneOf(r *http.Request, name, fallback string, allowed ...string) (string, error) {
	v := r.URL.Query().Get(name)
	if v == "" {
		return fallback, nil
	}
	for _, a := range allowed {
		if v == a {
			return v, nil
		}
	}
	return "", invalidParam(name, "%s must be one of %v", name, allowed)
}

func entityParams(r *http.Request) (string, string, error) {
	id := r.PathValue("id")
	if !idRe.MatchString(id) {
		return "", "", invalidParam("id", "unknown id format")
	}
	asOf, err := eventParam(r.URL.Query().Get("as_of"), "as_of")
	return id, asOf, err
}
