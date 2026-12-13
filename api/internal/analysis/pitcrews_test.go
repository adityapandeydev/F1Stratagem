package analysis

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
)

func crewRun(season, lap int, driver, team string, lane float64) crewStop {
	return crewStop{event: string(rune('A' + season - 2018)), season: season, round: 1, lap: lap, driver: driver, team: TeamRef{ID: team, Name: team}, lane: lane, green: true}
}

func TestPitCrews(t *testing.T) {
	stops := []crewStop{
		crewRun(2025, 10, "o", "sauber", 20), crewRun(2025, 11, "p", "haas", 20), crewRun(2025, 12, "q", "haas", 23),
		crewRun(2026, 1, "a", "audi", 28),                                    // damage at the start
		crewRun(2026, 9, "a", "audi", 19), crewRun(2026, 9, "b", "audi", 24), // the second car waited
		crewRun(2026, 10, "c", "haas", 20), crewRun(2026, 11, "d", "haas", 25), crewRun(2026, 12, "e", "haas", 30), // served a penalty
		crewRun(2026, 13, "a", "audi", 20), crewRun(2026, 14, "b", "audi", 45), // a repair
		crewRun(2026, 15, "c", "haas", 20), crewRun(2026, 16, "x", "mclaren", 20), crewRun(2026, 17, "x", "mclaren", 20), crewRun(2026, 18, "y", "mclaren", 20),
		crewRun(2026, 19, "y", "mclaren", 20), crewRun(2026, 20, "y", "mclaren", 20),
	}
	stops[8].penalty = true
	out := pitCrews(stops, 2026)
	if out.Early != 1 || out.SecondCars != 1 || out.Penalties != 1 || out.Repairs != 1 {
		t.Fatalf("left out: %+v", out)
	}
	if len(out.Crews) != 3 || out.Crews[0].Team.ID != "audi" || out.Crews[0].TypicalS != -0.5 {
		t.Fatalf("crews: %+v", out.Crews)
	}
	if s := out.Crews[0].Seasons; len(s) != 2 || s[0].Team.ID != "sauber" {
		t.Errorf("audi was sauber: %+v", s)
	}
	for _, c := range out.Crews {
		if c.Team.ID == "haas" && (len(c.Stops) != 3 || c.Slow != 1 || c.LostS != 5 || c.SlowShare.K != 2 || c.SlowShare.N != 5) {
			t.Errorf("haas: %+v", c)
		}
	}
}

func TestShare(t *testing.T) {
	if s := newShare(0, 12); s.Low != 0 || s.High < 0.08 || s.High > 0.2 {
		t.Errorf("none of 12: %+v", s)
	}
	if s := newShare(50, 100); math.Abs(s.Low-0.436) > 0.002 || math.Abs(s.High-0.564) > 0.002 {
		t.Errorf("half of 100: %+v", s)
	}
}

func TestUndercutOdds(t *testing.T) {
	var pairs []triedPair
	for i := 0; i < 12; i++ {
		after := 1.0
		if i < 9 {
			after = -1
		}
		pairs = append(pairs, triedPair{before: 0.5, after: after, wait: 1, circuit: "spa", place: "Spa"})
	}
	pairs = append(pairs, triedPair{before: 0.51, after: 1, wait: 5, circuit: "monza"}, triedPair{before: 3, after: 1, wait: 5, circuit: "monza"},
		triedPair{before: -1, after: 0.2, wait: 2, circuit: "spa"}, triedPair{before: -1, after: -2, wait: 2, circuit: "spa"})
	out := oddsOf(pairs)
	if out.Undercuts.K != 9 || out.Undercuts.N != 14 || out.Overcuts.K != 1 || out.Overcuts.N != 2 {
		t.Fatalf("%+v", out)
	}
	if out.Gaps[0].Worked.N != 12 || out.Gaps[1].Worked.N != 1 || out.Gaps[5].Worked.N != 1 || out.Waits[0].Worked.K != 9 || out.Waits[4].Worked.N != 2 {
		t.Errorf("bands %+v %+v", out.Gaps, out.Waits)
	}
	if len(out.Circuits) != 1 || out.Circuits[0].Place != "Spa" || out.Few != 1 {
		t.Errorf("circuits %+v, few %d", out.Circuits, out.Few)
	}
}

// The teams that share a crew are the ones f1data's team lineages join.
func TestCrewsFollowTheTeamLineages(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "packages", "f1data", "src", "f1data", "config", "team-lineage.json"))
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Lineages map[string]struct {
			Members []struct {
				ID string `json:"constructor_id"`
				To int    `json:"to"`
			} `json:"members"`
		} `json:"lineages"`
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatal(err)
	}
	crew := map[string]string{} // crew -> lineage
	for name, l := range file.Lineages {
		joined := ""
		for _, m := range l.Members {
			if m.To != 0 && m.To < crewsFrom {
				continue
			}
			c := crewOf(m.ID)
			if joined != "" && c != joined {
				t.Errorf("%s: %s and %s are one team", name, joined, c)
			}
			if other := crew[c]; other != "" && other != name {
				t.Errorf("%s is in %s and %s", c, other, name)
			}
			joined, crew[c] = c, name
		}
	}
}
