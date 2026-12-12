package calendar

import (
	"fmt"
	"time"
)

// A fan calendar has no real years: its seasons are Year 1, 2, 3... and every year has the same Weekends, so a weekend
// means the same in every calendar and every year. Weekend 1 is the first weekend of March and weekend 42 the second of
// December. Each has a reference Sunday (1 March, then every 7 days), which only gives its month, whether it is in July
// or August, and its week of the climate table; it is never shown as a date.
const Weekends = 42

// weekendSunday: the reference Sunday of weekend w (1 to Weekends), in a year whose 1 March is a Sunday.
func weekendSunday(w int) time.Time {
	return time.Date(2026, time.March, 1+7*(w-1), 0, 0, 0, 0, time.UTC)
}

// weekendLabel: "2nd weekend of April".
func weekendLabel(w int) string {
	d := weekendSunday(w)
	return fmt.Sprintf("%s weekend of %s", [...]string{"1st", "2nd", "3rd", "4th", "5th"}[(d.Day()-1)/7], d.Month())
}

// climateWeek is the week of the year (1-52) of a date, as the climate table counts them.
func climateWeek(d time.Time) int { return min(52, (d.YearDay()-1)/7+1) }
