package analysis

import (
	"math"
	"testing"
)

func TestOutlineFillsTheBoxWithoutGaps(t *testing.T) {
	var circle [][3]float64
	for i := range 200 {
		a := float64(i) / 200 * 2 * math.Pi
		circle = append(circle, [3]float64{5000 + 900*math.Cos(a), 200 + 900*math.Sin(a), 100})
	}
	parts := newLayoutLine(circle, 30).parts([]CornerSection{{Kind: "straight", StartM: 0, EndM: 1500}, {Kind: "slow", StartM: 1500, EndM: 2000}, {Kind: "straight", StartM: 2000, EndM: 5000}})
	if len(parts) != 3 {
		t.Fatalf("%d parts", len(parts))
	}
	for i, p := range parts {
		next := parts[(i+1)%3].Points[0]
		end := p.Points[len(p.Points)-1]
		if math.Hypot(next[0]-end[0], next[1]-end[1]) > 0.01 {
			t.Errorf("a gap after part %d: %v to %v", i, end, next)
		}
		for _, q := range p.Points {
			if r := math.Hypot(q[0], q[1]); math.Abs(r-100) > 1 {
				t.Errorf("a point %v off the circle", q)
			}
		}
	}
}

func TestCornerSpeedLeavesStraightsOut(t *testing.T) {
	v := cornerSpeed([]CornerSection{{Kind: "straight", EndM: 1000}, {Kind: "slow", StartM: 1000, EndM: 1200}, {Kind: "fast", StartM: 1200, EndM: 1500}}, []float64{12, 8, 5})
	if v == nil || math.Abs(*v-500.0/13*3.6) > 1e-9 {
		t.Fatalf("got %v", v)
	}
	if cornerSpeed([]CornerSection{{Kind: "straight", EndM: 1000}}, []float64{12}) != nil {
		t.Error("a lap without corners has no corner speed")
	}
}

func TestMostAlike(t *testing.T) {
	c := func(key, layout string, slow float64) CircuitProfile {
		return CircuitProfile{EventKey: key, Layout: layout, Measured: true, Share: map[string]float64{"slow": slow, "straight": 1 - slow}}
	}
	all := []CircuitProfile{c("1", "a", .7), c("2", "b", .1), c("3", "b", .5), c("4", "c", .65), c("5", "a", .71), c("6", "d", .2), {EventKey: "7", Layout: "e"}}
	mostAlike(all)
	if got := all[0].Like; len(got) != 3 || got[0] != "4" || got[1] != "3" || got[2] != "6" {
		t.Errorf("like %v: each other layout once, the closest first", got)
	}
	if all[6].Like != nil {
		t.Error("an unmeasured circuit is like none")
	}
}

func TestWearRange(t *testing.T) {
	if wearRange([]float64{.1, -.1}, []float64{1, 1}) != nil {
		t.Error("two stints give no range")
	}
	// four equal stints 0.02 s off the rate: se = 0.02 / sqrt(3), t(3) = 1.638
	r := wearRange([]float64{.02, -.02, .02, -.02}, []float64{5, 5, 5, 5})
	if r == nil || math.Abs(*r-1.638*.02/math.Sqrt(3)) > 1e-9 {
		t.Errorf("got %v", r)
	}
}
