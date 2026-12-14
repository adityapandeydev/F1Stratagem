package calendar

import (
	"fmt"
	"time"
)

// A fan calendar has no real years: its seasons are Year 1, 2, 3... and every year has the same Weekends, so a weekend
// means the same in every calendar and every year. Weekend 1 is the first weekend of March and weekend 42 the second of
// December. Each has a reference Sunday (1 March, then every 7 days), which only gives its month and whether it is in
// July or August; it is never shown as a date. The climate table has the same weekends.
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

// weekendOf: the weekend a real date's race weekend is in the climate table (its Sunday against the year's reference
// Sundays, as the table is made); 0 outside March to mid-December.
func weekendOf(d time.Time) int {
	d = time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, time.UTC)
	sunday := d.AddDate(0, 0, (7-int(d.Weekday()))%7)
	days := int(sunday.Sub(time.Date(sunday.Year(), time.March, 1, 0, 0, 0, 0, time.UTC)).Hours() / 24)
	if w := (days+3)/7 + 1; days >= -3 && w <= Weekends {
		return w
	}
	return 0
}
