package analysis

import (
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/aditya/f1stratagem/api/internal/sealed"
	"github.com/aditya/f1stratagem/api/internal/web"
)

var (
	eventKeyRe = regexp.MustCompile(`^\d{4}-\d{2}$`)
	idRe       = regexp.MustCompile(`^[a-z0-9_\-]{1,64}$`)
	keyRe      = regexp.MustCompile(`^[a-z0-9\-]{1,64}$`)
)

func invalid(name, format string, args ...any) error {
	return web.Errorf(http.StatusBadRequest, "invalid_"+name, format, args...)
}

func eventParam(r *http.Request) (string, error) {
	return eventKey(r.PathValue("event"))
}

func eventKey(key string) (string, error) {
	if !eventKeyRe.MatchString(key) {
		return "", invalid("event", "the event must be a key like 2024-05")
	}
	if sealed.Is(key) {
		return "", notFound("no event %s", key)
	}
	return key, nil
}

func seasonParam(r *http.Request) (int, error) {
	season, err := strconv.Atoi(r.PathValue("season"))
	if err != nil || season < 1950 || season > 2100 {
		return 0, invalid("season", "season must be a year from 1950")
	}
	return season, nil
}

func intQuery(r *http.Request, name string) (int, error) {
	v := r.URL.Query().Get(name)
	if v == "" {
		return 0, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 1 {
		return 0, invalid(name, "%s must be a positive whole number", name)
	}
	return n, nil
}

// Routes: the catalog, and per measure the routes its family serves (listed in the catalog), plus lap data.
// wrap is the response cache; each route names the query parameters it reads.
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
	// measureOf resolves the {measure} of a route and checks its family serves the route.
	measureOf := func(r *http.Request, routeName string) (measure, site, error) {
		key := r.PathValue("measure")
		if !keyRe.MatchString(key) {
			return measure{}, site{}, invalid("measure", "unknown measure format")
		}
		st, err := s.site(r.Context())
		if err != nil {
			return measure{}, site{}, err
		}
		m, err := st.measure(key)
		if err != nil {
			return measure{}, site{}, err
		}
		if !contains(m.Routes, routeName) {
			return measure{}, site{}, notFound("%s has no %s route", key, routeName)
		}
		return m, st, nil
	}

	route("GET /api/v1/analysis", func(r *http.Request) (any, error) { return s.Catalog(r.Context()) })
	route("GET /api/v1/analysis/{measure}/events/{event}", func(r *http.Request) (any, error) {
		m, st, err := measureOf(r, "events/{event}")
		if err != nil {
			return nil, err
		}
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		switch m.Family {
		case "skills":
			return s.SkillsEvent(r.Context(), m, event)
		default:
			return s.PaceEvent(r.Context(), m, st, event)
		}
	})
	route("GET /api/v1/analysis/{measure}/seasons/{season}", func(r *http.Request) (any, error) {
		m, _, err := measureOf(r, "seasons/{season}")
		if err != nil {
			return nil, err
		}
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		asOf := r.URL.Query().Get("as_of")
		if asOf != "" && (!eventKeyRe.MatchString(asOf) || sealed.Is(asOf)) {
			return nil, invalid("as_of", "as_of must be the key of a published event like 2024-05")
		}
		return s.PaceSeason(r.Context(), m, season, asOf)
	}, "as_of")
	route("GET /api/v1/analysis/{measure}/seasons/{season}/events", func(r *http.Request) (any, error) {
		m, _, err := measureOf(r, "seasons/{season}/events")
		if err != nil {
			return nil, err
		}
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.PaceSeasonEvents(r.Context(), m, season)
	})
	route("GET /api/v1/analysis/{measure}/drivers/{id}", func(r *http.Request) (any, error) {
		m, _, err := measureOf(r, "drivers/{id}")
		if err != nil {
			return nil, err
		}
		id := r.PathValue("id")
		if !idRe.MatchString(id) {
			return nil, invalid("id", "unknown driver id format")
		}
		season := 0
		if v := r.URL.Query().Get("season"); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < 1950 || n > 2100 {
				return nil, invalid("season", "season must be a year from 1950")
			}
			season = n
		}
		return s.SkillsDriver(r.Context(), m, id, season)
	}, "season")
	route("GET /api/v1/events/{event}/laps", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			return s.LapSessions(r.Context(), event)
		}
		if !lapSessions[session] {
			return nil, invalid("session", "session must be race, sprint, qualifying or sprint_qualifying")
		}
		drivers := []string{} // never nil: a nil slice reaches Postgres as NULL and cardinality(NULL) = 0 is not true
		for _, d := range strings.Split(strings.ToLower(r.URL.Query().Get("drivers")), ",") {
			if d = strings.TrimSpace(d); d != "" {
				if !idRe.MatchString(d) {
					return nil, invalid("drivers", "drivers must be driver ids or codes, separated by commas")
				}
				drivers = append(drivers, d)
			}
		}
		if len(drivers) > 30 {
			return nil, invalid("drivers", "at most 30 drivers")
		}
		return s.Laps(r.Context(), event, session, drivers)
	}, "drivers", "session")
	route("GET /api/v1/events/{event}/pit-stops", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "race"
		}
		if session != "race" && session != "sprint" {
			return nil, invalid("session", "session must be race or sprint")
		}
		return s.EventPitStops(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/seasons/{season}/pit-stops", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonPitStops(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/tyre-wear", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "race"
		}
		if session != "race" && session != "sprint" {
			return nil, invalid("session", "session must be race or sprint")
		}
		return s.EventTyreWear(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/seasons/{season}/tyre-wear", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonTyreWear(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/undercuts", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "race"
		}
		if session != "race" && session != "sprint" {
			return nil, invalid("session", "session must be race or sprint")
		}
		return s.EventUndercuts(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/seasons/{season}/undercuts", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonUndercuts(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/traffic", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "race"
		}
		if session != "race" && session != "sprint" {
			return nil, invalid("session", "session must be race or sprint")
		}
		return s.EventTraffic(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/seasons/{season}/traffic", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonTraffic(r.Context(), season)
	})
	route("GET /api/v1/seasons/{season}/saturday-sunday", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		var asOf *string
		if v := r.URL.Query().Get("as_of"); v != "" {
			if !eventKeyRe.MatchString(v) || sealed.Is(v) {
				return nil, invalid("as_of", "as_of must be the key of a published event like 2024-05")
			}
			asOf = &v
		}
		return s.SaturdaySunday(r.Context(), season, asOf)
	}, "as_of")
	route("GET /api/v1/events/{event}/corners", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "qualifying"
		}
		if session != "qualifying" && session != "sprint_qualifying" {
			return nil, invalid("session", "session must be qualifying or sprint_qualifying")
		}
		return s.EventCorners(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/seasons/{season}/corners", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonCorners(r.Context(), season)
	})
	// as_of: the season as it stood at one of its races
	asOfParam := func(r *http.Request, season int) (*string, error) {
		v := r.URL.Query().Get("as_of")
		if v == "" {
			return nil, nil
		}
		if !eventKeyRe.MatchString(v) || sealed.Is(v) || !strings.HasPrefix(v, itoa(season)+"-") {
			return nil, invalid("as_of", "as_of must be the key of a published event of the season, like 2024-05")
		}
		return &v, nil
	}
	route("GET /api/v1/seasons/{season}/circuit-fit", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		asOf, err := asOfParam(r, season)
		if err != nil {
			return nil, err
		}
		return s.CircuitFit(r.Context(), season, asOf)
	}, "as_of")
	route("GET /api/v1/seasons/{season}/corner-speeds", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.CornerSpeeds(r.Context(), season)
	})
	route("GET /api/v1/circuits/{circuit}/races", func(r *http.Request) (any, error) {
		id := r.PathValue("circuit")
		if !idRe.MatchString(id) {
			return nil, invalid("circuit", "unknown circuit format")
		}
		return s.CircuitRaces(r.Context(), id)
	})
	route("GET /api/v1/seasons/{season}/circuit-passing", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		asOf, err := asOfParam(r, season)
		if err != nil {
			return nil, err
		}
		return s.CircuitPassing(r.Context(), season, asOf)
	}, "as_of")
	route("GET /api/v1/events/{event}/cornering-style", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "qualifying"
		}
		if session != "qualifying" && session != "sprint_qualifying" {
			return nil, invalid("session", "session must be qualifying or sprint_qualifying")
		}
		return s.EventStyle(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/seasons/{season}/cornering-style", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonStyle(r.Context(), season)
	})
	route("GET /api/v1/seasons/{season}/envelope/rounds", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonEnvelopeRounds(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/lap-traces", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "qualifying"
		}
		if session != "qualifying" && session != "sprint_qualifying" {
			return nil, invalid("session", "session must be qualifying or sprint_qualifying")
		}
		drivers := []string{}
		for _, d := range strings.Split(strings.ToLower(r.URL.Query().Get("drivers")), ",") {
			if d = strings.TrimSpace(d); d != "" {
				if !idRe.MatchString(d) {
					return nil, invalid("drivers", "drivers must be driver ids or codes, separated by commas")
				}
				drivers = append(drivers, d)
			}
		}
		if len(drivers) > 12 {
			return nil, invalid("drivers", "at most 12 drivers")
		}
		return s.LapTraces(r.Context(), event, session, drivers)
	}, "drivers", "session")
	// driver swap and driver comparison (full-data skills)
	yearQuery := func(r *http.Request, name string, def int) (int, error) {
		v := r.URL.Query().Get(name)
		if v == "" {
			if def > 0 {
				return def, nil
			}
			return 0, invalid(name, "%s is required", name)
		}
		y, err := strconv.Atoi(v)
		if err != nil || y < 1950 || y > 2100 {
			return 0, invalid(name, "%s must be a year from 1950", name)
		}
		return y, nil
	}
	idQuery := func(r *http.Request, name string, required bool) (string, error) {
		v := r.URL.Query().Get(name)
		if v == "" && !required {
			return "", nil
		}
		if !idRe.MatchString(v) {
			return "", invalid(name, "%s must be an id like max_verstappen or red_bull", name)
		}
		return v, nil
	}
	roundQuery := func(r *http.Request) (*int, error) {
		n, err := intQuery(r, "race")
		if err != nil || n == 0 {
			return nil, err
		}
		return &n, nil
	}
	route("GET /api/v1/driver-swap/seasons/{season}", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SwapSeason(r.Context(), season)
	})
	route("GET /api/v1/driver-swap", func(r *http.Request) (any, error) {
		season, err := yearQuery(r, "season", 0)
		if err != nil {
			return nil, err
		}
		car, err := idQuery(r, "car", true)
		if err != nil {
			return nil, err
		}
		d, err := idQuery(r, "driver", true)
		if err != nil {
			return nil, err
		}
		from, err := yearQuery(r, "from", season)
		if err != nil {
			return nil, err
		}
		rep, err := idQuery(r, "replacing", false)
		if err != nil {
			return nil, err
		}
		round, err := roundQuery(r)
		if err != nil {
			return nil, err
		}
		return s.Swap(r.Context(), d, from, car, season, rep, round)
	}, "car", "driver", "from", "race", "replacing", "season")
	route("GET /api/v1/driver-swap/people", func(r *http.Request) (any, error) {
		return s.SwapPeople(r.Context())
	})
	route("GET /api/v1/champions", func(r *http.Request) (any, error) {
		view, err := championViewOf(r)
		if err != nil {
			return nil, err
		}
		return s.Champions(r.Context(), view)
	}, "basis", "session")
	route("GET /api/v1/champions/drivers/{id}", func(r *http.Request) (any, error) {
		id := r.PathValue("id")
		if !idRe.MatchString(id) {
			return nil, invalid("driver", "unknown driver id format")
		}
		view, err := championViewOf(r)
		if err != nil {
			return nil, err
		}
		return s.ChampionDriver(r.Context(), id, view)
	}, "basis", "session")
	route("GET /api/v1/events/{event}/turning-point", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		return s.TurningPoint(r.Context(), event)
	})
	route("GET /api/v1/seasons/{season}/turning-points", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.TurningPoints(r.Context(), season)
	})
	route("GET /api/v1/seasons/{season}/without-luck", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.WithoutLuck(r.Context(), season)
	})
	route("GET /api/v1/same-car", func(r *http.Request) (any, error) { return s.SameCar(r.Context()) })
	route("GET /api/v1/without-luck", func(r *http.Request) (any, error) { return s.LuckTitles(r.Context()) })
	route("GET /api/v1/events/{event}/held-off", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		return s.HeldOffRace(r.Context(), event)
	})
	route("GET /api/v1/seasons/{season}/held-off", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.HeldOffSeason(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/tenth", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		return s.TenthRace(r.Context(), event)
	})
	route("GET /api/v1/seasons/{season}/tenth", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.TenthSeason(r.Context(), season)
	})
	route("GET /api/v1/comebacks", func(r *http.Request) (any, error) {
		return s.Comebacks(r.Context())
	})
	route("GET /api/v1/rewatch", func(r *http.Request) (any, error) {
		return s.Rewatch(r.Context())
	})
	// the latest race, or the one of ?event=
	route("GET /api/v1/findings", func(r *http.Request) (any, error) {
		event := r.URL.Query().Get("event")
		if event != "" {
			if _, err := eventKey(event); err != nil {
				return nil, err
			}
		}
		return s.Findings(r.Context(), event)
	}, "event")
	route("GET /api/v1/dominant-cars", func(r *http.Request) (any, error) {
		return s.DominantCars(r.Context())
	})
	route("GET /api/v1/seasons/{season}/dominant-car", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		session, err := dominantSession(r)
		if err != nil {
			return nil, err
		}
		return s.DominantSeason(r.Context(), season, session)
	}, "session")
	route("GET /api/v1/rookies", func(r *http.Request) (any, error) {
		from, session, against, err := rookiesQuery(r)
		if err != nil {
			return nil, err
		}
		return s.Rookies(r.Context(), from, session, against)
	}, "against", "from", "session")
	route("GET /api/v1/seasons/{season}/car-and-drivers", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		session, err := fastestSession(r)
		if err != nil {
			return nil, err
		}
		event := r.URL.Query().Get("event")
		if event != "" && (!eventKeyRe.MatchString(event) || sealed.Is(event)) {
			return nil, invalid("event", "event must be the key of a published event like 2024-05")
		}
		st, err := s.site(r.Context())
		if err != nil {
			return nil, err
		}
		return s.CarAndDrivers(r.Context(), st, session, season, event)
	}, "event", "session")
	route("GET /api/v1/fastest-drivers", func(r *http.Request) (any, error) {
		session, err := fastestSession(r)
		if err != nil {
			return nil, err
		}
		return s.FastestDrivers(r.Context(), session)
	}, "session")
	route("GET /api/v1/ratings/all-time", func(r *http.Request) (any, error) { return s.AllTime(r.Context()) })
	route("GET /api/v1/careers/{id}", func(r *http.Request) (any, error) {
		id := r.PathValue("id")
		if !idRe.MatchString(id) {
			return nil, invalid("driver", "unknown driver id format")
		}
		session, err := fastestSession(r)
		if err != nil {
			return nil, err
		}
		return s.Career(r.Context(), id, session)
	}, "session")
	route("GET /api/v1/typical-career", func(r *http.Request) (any, error) {
		session, err := fastestSession(r)
		if err != nil {
			return nil, err
		}
		return s.TypicalCareer(r.Context(), session)
	}, "session")
	route("GET /api/v1/teammate-pairs", func(r *http.Request) (any, error) {
		session, err := fastestSession(r)
		if err != nil {
			return nil, err
		}
		return s.TeammatePairs(r.Context(), session)
	}, "session")
	route("GET /api/v1/closest-grids", func(r *http.Request) (any, error) {
		session, err := fastestSession(r)
		if err != nil {
			return nil, err
		}
		return s.ClosestGrids(r.Context(), session)
	}, "session")
	route("GET /api/v1/teammate-graph", func(r *http.Request) (any, error) {
		return s.TeammateGraph(r.Context())
	})
	route("GET /api/v1/driver-swap/matrix", func(r *http.Request) (any, error) {
		season, err := yearQuery(r, "season", 0)
		if err != nil {
			return nil, err
		}
		round, err := roundQuery(r)
		if err != nil {
			return nil, err
		}
		d, err := idQuery(r, "driver", false)
		if err != nil {
			return nil, err
		}
		from, err := yearQuery(r, "from", season)
		if err != nil {
			return nil, err
		}
		return s.SwapMatrix(r.Context(), season, round, d, from)
	}, "driver", "from", "race", "season")
	route("GET /api/v1/driver-compare", func(r *http.Request) (any, error) {
		a, err := idQuery(r, "a", true)
		if err != nil {
			return nil, err
		}
		b, err := idQuery(r, "b", true)
		if err != nil {
			return nil, err
		}
		as, err := yearQuery(r, "a_season", 0)
		if err != nil {
			return nil, err
		}
		bs, err := yearQuery(r, "b_season", 0)
		if err != nil {
			return nil, err
		}
		return s.DriverCompare(r.Context(), a, as, b, bs)
	}, "a", "a_season", "b", "b_season")
	route("GET /api/v1/seasons/{season}/lap-explorer", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.LapExplorerSeason(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/lap-explorer", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		ids := []string{}
		for _, id := range strings.Split(r.URL.Query().Get("laps"), ",") {
			if id = strings.TrimSpace(id); id != "" {
				if !explorerLapRe.MatchString(id) {
					return nil, invalid("laps", "laps must be lap ids like q:B1, q:R1.Q3.2 or r:1.23, separated by commas")
				}
				ids = append(ids, id)
			}
		}
		if len(ids) > 3 {
			return nil, invalid("laps", "at most 3 laps")
		}
		return s.LapExplorer(r.Context(), event, ids)
	}, "laps")
	route("GET /api/v1/events/{event}/quali-runs", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "qualifying"
		}
		if session != "qualifying" && session != "sprint_qualifying" {
			return nil, invalid("session", "session must be qualifying or sprint_qualifying")
		}
		driver := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("driver")))
		if driver != "" && !idRe.MatchString(driver) {
			return nil, invalid("driver", "driver must be a driver id or code")
		}
		return s.QualiRuns(r.Context(), event, session, driver)
	}, "driver", "session")
	route("GET /api/v1/events/{event}/car-updates", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		return s.EventCarUpdates(r.Context(), event)
	})
	route("GET /api/v1/seasons/{season}/car-updates", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonCarUpdates(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/race-summary", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "race"
		}
		if session != "race" && session != "sprint" {
			return nil, invalid("session", "session must be race or sprint")
		}
		return s.EventRaceSummary(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/events/{event}/race-events", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "race"
		}
		if session != "race" && session != "sprint" {
			return nil, invalid("session", "session must be race or sprint")
		}
		return s.EventRaceEvents(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/seasons/{season}/race-events", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonRaceEvents(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/starts", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "race"
		}
		if session != "race" && session != "sprint" {
			return nil, invalid("session", "session must be race or sprint")
		}
		return s.EventStarts(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/events/{event}/safety-car-luck", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		return s.EventSafetyCarLuck(r.Context(), event)
	})
	route("GET /api/v1/seasons/{season}/development", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonDevelopment(r.Context(), season)
	})
	route("GET /api/v1/seasons/{season}/following", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonFollowing(r.Context(), season)
	})
	route("GET /api/v1/seasons/{season}/starts", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonStarts(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/envelope", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "qualifying"
		}
		if session != "qualifying" && session != "sprint_qualifying" {
			return nil, invalid("session", "session must be qualifying or sprint_qualifying")
		}
		return s.EventEnvelope(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/seasons/{season}/envelope", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonEnvelope(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/top-speeds", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "qualifying"
		}
		if !lapSessions[session] {
			return nil, invalid("session", "session must be race, sprint, qualifying or sprint_qualifying")
		}
		return s.EventTopSpeeds(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/seasons/{season}/top-speeds", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		return s.SeasonTopSpeeds(r.Context(), season)
	})
	route("GET /api/v1/events/{event}/fastest-laps", func(r *http.Request) (any, error) {
		event, err := eventParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "qualifying"
		}
		if !lapSessions[session] {
			return nil, invalid("session", "session must be race, sprint, qualifying or sprint_qualifying")
		}
		return s.FastestLaps(r.Context(), event, session)
	}, "session")
	route("GET /api/v1/seasons/{season}/fastest-laps", func(r *http.Request) (any, error) {
		season, err := seasonParam(r)
		if err != nil {
			return nil, err
		}
		session := r.URL.Query().Get("session")
		if session == "" {
			session = "qualifying"
		}
		if session != "race" && session != "qualifying" {
			return nil, invalid("session", "session must be race or qualifying")
		}
		return s.SeasonFastest(r.Context(), season, session)
	}, "session")
}
