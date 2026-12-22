package analysis

import (
	"math"
	"testing"
)

func envelopeOf(id string, values ...*float64) EnvelopeDriver {
	return EnvelopeDriver{Driver: LapDriver{ID: id}, values: values, VsField: make([]*float64, len(envelopeColumns))}
}

func TestEnvelopeAgainstTheField(t *testing.T) {
	d := []EnvelopeDriver{envelopeOf("a", ptr(1), nil, nil, ptr(0.1), ptr(10)), envelopeOf("b", ptr(2), nil, nil, ptr(-0.1), ptr(20)), envelopeOf("c", ptr(4), nil, nil, ptr(0.0), ptr(30))}
	vsField(d)
	// acceleration as km/h gained per second more than the middle car, braking in % of it
	if v := *d[2].VsField[0]; math.Abs(v-7.2) > 1e-9 {
		t.Errorf("acceleration %v", v)
	}
	if v := *d[2].VsField[4]; math.Abs(v-50) > 1e-9 {
		t.Errorf("braking %v", v)
	}
	if d[0].VsField[1] != nil {
		t.Error("a band nobody had has no figure")
	}
}

func TestCorneringAgainstTheField(t *testing.T) {
	d := []EnvelopeDriver{envelopeOf("a"), envelopeOf("b"), envelopeOf("c")}
	var s []turnSpeed
	for i, id := range []string{"a", "b", "c"} {
		s = append(s, turnSpeed{id, "1", "slow", 90 + float64(i)}, turnSpeed{id, "2", "slow", 100 + 3*float64(i)})
	}
	s = append(s, turnSpeed{"a", "3", "fast", 250}, turnSpeed{"b", "3", "fast", 240})
	cornering(d, s)
	if v := *d[2].VsField[corneringFrom]; math.Abs(v-2) > 1e-9 {
		t.Errorf("the mean over the slow turns of +1 and +3: %v", v)
	}
	if d[0].VsField[corneringFrom+2] != nil {
		t.Error("two cars are no field")
	}
}

func TestLatestBrakersAreLevelWithinFiveMetres(t *testing.T) {
	turns := []CornerTurn{{BrakeM: []*float64{ptr(104), nil, ptr(99.5), ptr(105.2)}, BrakeBest: []string{}}}
	drivers := []CornerDriver{{Driver: LapDriver{Number: "1"}}, {Driver: LapDriver{Number: "2"}}, {Driver: LapDriver{Number: "3"}}, {Driver: LapDriver{Number: "4"}}}
	markLatest(turns, drivers)
	if got := turns[0].BrakeBest; len(got) != 2 || got[0] != "3" || got[1] != "1" {
		t.Errorf("level %v", got)
	}
}

func TestStyleFullThrottleHasToHold(t *testing.T) {
	section := CornerSection{StartM: 0, EndM: 100}
	speed := make([]float64, 40)
	throttle := make([]float64, 40)
	for i := range speed {
		speed[i] = 100 + math.Abs(float64(i-5))
		if i == 7 || i >= 12 {
			throttle[i] = 100 // a touch at 70 m, for good from 120 m
		}
	}
	slower := append([]float64{}, speed...)
	slower[5] = 98
	v := measureStyle(styleTrace{laps: []styleLap{{10, speed, throttle}, {10, slower, throttle}}}, section)
	if v == nil || v.Min != 99 || v.BackM == nil || *v.BackM != 70 {
		t.Errorf("%+v", v)
	}
}
