package analysis

import (
	"math"
	"math/rand/v2"
	"testing"
)

func TestDevelopThirds(t *testing.T) {
	for n, want := range map[int][3]int{24: {8, 8, 8}, 20: {6, 8, 6}, 17: {5, 7, 5}, 2: {0, 2, 0}} {
		var got [3]int
		for _, k := range developThirds(n) {
			got[k-1]++
		}
		if got != want {
			t.Errorf("%d races: %v, want %v", n, got, want)
		}
	}
}

func TestDevelopChange(t *testing.T) {
	// averages 1.0 and 0.5; both spreads 0.1 over 4 races: error sqrt(2*(0.02/3)/4), 6 degrees of freedom
	c, h := developChange([]float64{0.9, 1.1, 1, 1}, []float64{0.4, 0.6, 0.5, 0.5})
	if want := math.Sqrt(0.02/3/4*2) * 1.440; math.Abs(c+0.5) > 1e-9 || math.Abs(h-want) > 1e-9 {
		t.Fatalf("change %v half %v, want -0.5 and %v", c, h, want)
	}
	// with no real change, about one range in five is clear of nought
	rng := rand.New(rand.NewPCG(1, 2))
	clear, n := 0, 20000
	for range n {
		a, b := make([]float64, 7), make([]float64, 7)
		for i := range a {
			a[i], b[i] = rng.NormFloat64(), rng.NormFloat64()
		}
		if c, h := developChange(a, b); math.Abs(c) > h {
			clear++
		}
	}
	if share := float64(clear) / float64(n); share < 0.18 || share > 0.22 {
		t.Fatalf("clear by chance %.3f, want about 0.20", share)
	}
}

func TestDevelopTeam(t *testing.T) {
	third, in := map[int]int{}, [4]int{}
	for i, k := range developThirds(15) {
		third[i+1] = k
		in[k]++
	}
	var all, late []DevelopmentRace
	for r := 1; r <= 15; r++ {
		g := DevelopmentRace{Round: r, Gap: 1 - 0.05*float64(r)}
		all = append(all, g)
		if r > 3 {
			late = append(late, g)
		}
	}
	if d := developTeam(all, third, in, "car"); d.Change == nil || math.Abs(*d.Change+0.5) > 1e-9 || !d.Clear || d.Middle.Races != 5 {
		t.Fatalf("%+v", d)
	}
	// two of the five races of the first third: no change, the reason, the last third still given
	d := developTeam(late, third, in, "car")
	if d.Change != nil || d.First.Gap != nil || d.Last.Gap == nil ||
		d.Reason != "Its car-only race pace is known for 2 of the 5 races of the first third; 4 are needed." {
		t.Fatalf("%+v", d)
	}
	// early in a season
	if d := developTeam(all[:3], map[int]int{1: 1, 2: 2, 3: 3}, [4]int{0, 1, 1, 1}, "team"); d.Reason != "Shown once 12 races are measured." {
		t.Fatalf("%+v", d)
	}
}
