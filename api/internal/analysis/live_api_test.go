package analysis

import (
	"io"
	"net/http"
	"os"
	"testing"

	"github.com/aditya/f1stratagem/api/internal/contract"
)

// TestResponsesMatchContracts checks real responses of a running API against the contracts. It runs only when
// F1S_API_URL names the API (e.g. http://127.0.0.1:8080), against the data that API serves.
func TestResponsesMatchContracts(t *testing.T) {
	base := os.Getenv("F1S_API_URL")
	if base == "" {
		t.Skip("F1S_API_URL is not set")
	}
	cases := map[string]string{
		"/api/v1/analysis": "analysis-catalog",
		"/api/v1/analysis/team-race-pace/events/2024-15":             "analysis-pace-event",
		"/api/v1/analysis/car-race-pace/events/2018-01":              "analysis-pace-event",
		"/api/v1/analysis/combined-team-pace/events/2026-20":         "analysis-pace-event",
		"/api/v1/analysis/team-qualifying-pace/events/2005-03":       "analysis-pace-event",
		"/api/v1/analysis/car-qualifying-pace/events/2024-15":        "analysis-pace-event",
		"/api/v1/analysis/car-qualifying-pace/seasons/2024":          "analysis-pace-season",
		"/api/v1/analysis/team-race-pace/seasons/2024?as_of=2024-10": "analysis-pace-season",
		"/api/v1/analysis/combined-car-pace/seasons/2025/events":     "analysis-pace-season-events",
		"/api/v1/analysis/driver-race-skill/events/2024-15":          "analysis-skills-event",
		"/api/v1/analysis/driver-qualifying-skill/drivers/antonelli": "analysis-skills-driver",
		"/api/v1/events/2024-15/laps":                                "event-lap-sessions",
		"/api/v1/events/2024-15/laps?session=race&drivers=ver,nor":   "event-laps",
		"/api/v1/events/2024-15/laps?session=race":                   "event-laps",
		"/api/v1/events/2024-15/fastest-laps?session=qualifying":     "event-fastest-laps",
		"/api/v1/events/2024-15/fastest-laps?session=race":           "event-fastest-laps",
		"/api/v1/events/2024-15/pit-stops":                           "event-pit-stops",
		"/api/v1/seasons/2024/fastest-laps?session=race":             "season-fastest-laps",
		"/api/v1/seasons/2024/pit-stops":                             "season-pit-stops",
		"/api/v1/events/2024-15/tyre-wear":                           "event-tyre-wear",
		"/api/v1/seasons/2024/tyre-wear":                             "season-tyre-wear",
		"/api/v1/events/2024-15/undercuts":                           "event-undercuts",
		"/api/v1/seasons/2024/undercuts":                             "season-undercuts",
		"/api/v1/events/2024-15/traffic":                             "event-traffic",
		"/api/v1/seasons/2024/traffic":                               "season-traffic",
		"/api/v1/events/2024-15/corners":                             "event-corners",
		"/api/v1/seasons/2024/corners":                               "season-corners",
		"/api/v1/seasons/2024/corner-speeds":                         "season-corner-speeds",
		"/api/v1/seasons/2018/circuit-fit":                           "season-circuit-fit",
		"/api/v1/seasons/2024/circuit-fit?as_of=2024-15":             "season-circuit-fit",
		"/api/v1/circuits/spa/races":                                 "circuit-races",
		"/api/v1/seasons/2018/circuit-passing":                       "season-circuit-passing",
		"/api/v1/seasons/2024/circuit-passing?as_of=2024-15":         "season-circuit-passing",
		"/api/v1/events/2024-15/lap-traces?drivers=ver,nor":          "event-lap-traces",
		"/api/v1/events/2024-15/top-speeds?session=race":             "event-top-speeds",
		"/api/v1/seasons/2024/top-speeds":                            "season-top-speeds",
		"/api/v1/events/2024-15/envelope":                            "event-envelope",
		"/api/v1/seasons/2024/envelope":                              "season-envelope",
		"/api/v1/events/2024-15/race-events":                         "event-race-events",
		"/api/v1/seasons/2024/race-events":                           "season-race-events",
		"/api/v1/events/2024-15/starts":                              "event-starts",
		"/api/v1/seasons/2024/starts":                                "season-starts",
		"/api/v1/seasons/2024/development":                           "season-development",
		"/api/v1/seasons/2024/following":                             "season-following",
		"/api/v1/events/2024-15/car-updates":                         "event-car-updates",
		"/api/v1/seasons/2024/car-updates":                           "season-car-updates",
		"/api/v1/seasons/2024/saturday-sunday?as_of=2024-15":         "season-saturday-sunday",
		"/api/v1/rookies?session=race":                               "rookies",
		"/api/v1/dominant-cars":                                      "dominant-cars",
		"/api/v1/seasons/2023/dominant-car":                          "season-dominant-car",
		"/api/v1/seasons/1955/dominant-car?session=qualifying":       "season-dominant-car",
		"/api/v1/comebacks":                                          "comebacks",
		"/api/v1/rewatch":                                            "rewatch",
		"/api/v1/findings":                                           "findings",
		"/api/v1/same-car":                                           "same-car",
		"/api/v1/without-luck":                                       "without-luck-titles",
		"/api/v1/seasons/1997/without-luck":                          "without-luck",
		"/api/v1/seasons/2021/without-luck":                          "without-luck",
		"/api/v1/seasons/2026/without-luck":                          "without-luck",
		"/api/v1/findings?event=2019-11":                             "findings",
		"/api/v1/findings?event=2018-01":                             "findings",
		"/api/v1/findings?event=2021-12":                             "findings",
		"/api/v1/events/2020-16/turning-point":                       "turning-point",
		"/api/v1/events/1999-14/turning-point":                       "turning-point",
		"/api/v1/events/2021-12/turning-point":                       "turning-point",
		"/api/v1/seasons/2020/turning-points":                        "turning-point-season",
		"/api/v1/seasons/1996/turning-points":                        "turning-point-season",
		"/api/v1/events/2026-21/held-off":                            "held-off-race",
		"/api/v1/events/2018-01/held-off":                            "held-off-race",
		"/api/v1/events/2024-21/held-off":                            "held-off-race",
		"/api/v1/seasons/2026/held-off":                              "held-off-season",
		"/api/v1/seasons/2018/held-off":                              "held-off-season",
		"/api/v1/events/2026-08/tenth":                               "tenth-race",
		"/api/v1/events/1996-01/tenth":                               "tenth-race",
		"/api/v1/events/2005-02/tenth":                               "tenth-race",
		"/api/v1/events/2015-16/tenth":                               "tenth-race",
		"/api/v1/seasons/2026/tenth":                                 "tenth-season",
		"/api/v1/seasons/1999/tenth":                                 "tenth-season",
		"/api/v1/rookies?from=1980":                                  "rookies",
		"/api/v1/ratings/all-time":                                   "ratings-all-time",
	}
	for path, name := range cases {
		res, err := http.Get(base + path)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Errorf("%s: status %d: %.200s", path, res.StatusCode, body)
			continue
		}
		if err := contract.Validate(contract.Schema(name, Contracts[name]), body); err != nil {
			t.Errorf("%s does not match %s: %v", path, name, err)
		}
	}
}
