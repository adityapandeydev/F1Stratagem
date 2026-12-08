package calendar

import (
	"context"
	"fmt"
	"time"

	"github.com/aditya/f1stratagem/api/internal/circuits"
)

// ClimateWeek is a venue's long-run weather in one week of the year (week w = days 7(w-1)+1..7w; week 52 takes the year's
// last days) over 30 years, and what the builder makes of it: ok, warn or blocked, with the reasons.
type ClimateWeek struct {
	Week   int      `json:"week"`
	Status string   `json:"status"`
	Why    []string `json:"why"`
	// shares of years with: snow or a freezing day, a day of 31 C or more, a day of 40 C or more
	Cold        float64 `json:"cold_share"`
	Heat        float64 `json:"heat_share"`
	ExtremeHeat float64 `json:"extreme_heat_share"`
	// share of days with 1 mm of rain or more; typical daily top and low (C)
	RainDays   float64 `json:"rain_day_share"`
	TmaxMedian float64 `json:"tmax_median"`
	TminMedian float64 `json:"tmin_median"`
}

// Venue is a circuit the builder can place: where it is, when it last raced and on which layout (a venue always runs its
// last-used layout), and its climate by week (null with Unavailable set until the climate is computed).
type Venue struct {
	Circuit
	Races      int     `json:"races"`
	LastSeason int     `json:"last_season"`
	Recent     bool    `json:"recent"`
	LastLayout *string `json:"last_layout"`
	// the F1DB drawing of the last layout, for the outline
	Drawing     *string       `json:"drawing"`
	LengthKm    *float64      `json:"length_km"`
	Timezone    *string       `json:"timezone"`
	Climate     []ClimateWeek `json:"climate"`
	Unavailable *string       `json:"unavailable"`
}

type VenuesResponse struct {
	Rules  Rules   `json:"rules"`
	Venues []Venue `json:"venues"`
}

// weekStatus applies the climate limits.
func weekStatus(w *ClimateWeek) {
	w.Status, w.Why = "ok", []string{}
	if w.Cold >= BlockedColdShare {
		w.Status = "blocked"
		w.Why = append(w.Why, fmt.Sprintf("snow or a freezing day in %.0f %% of years", w.Cold*100))
	}
	if w.Heat >= WarnHeatShare {
		if w.Status == "ok" {
			w.Status = "warn"
		}
		w.Why = append(w.Why, fmt.Sprintf("a day of 31 °C or more in %.0f %% of years: the driver heat rule is likely", w.Heat*100))
	}
	if w.ExtremeHeat >= WarnExtremeHeatShare {
		if w.Status == "ok" {
			w.Status = "warn"
		}
		w.Why = append(w.Why, fmt.Sprintf("a day of 40 °C or more in %.0f %% of years", w.ExtremeHeat*100))
	}
}

// Venues: every circuit that has hosted a championship race and has coordinates.
func (c *Calendar) Venues(ctx context.Context, now time.Time) (VenuesResponse, error) {
	out := VenuesResponse{Rules: rules(), Venues: []Venue{}}
	rows, err := c.pool.Query(ctx, `
		with agg as (select circuit_id, count(*)::int races, max(season)::int last from analysis.event_circuits_current group by 1),
		latest as (select distinct on (circuit_id) circuit_id, layout_id, nullif(f1db_layout, '') drawing, length_km
		           from analysis.event_circuits_current order by circuit_id, event_key desc)
		select c.id, c.name, c.locality, c.country, c.country_code, c.latitude, c.longitude, c.bacinger_id, agg.races, agg.last,
		       latest.layout_id, latest.drawing, latest.length_km
		from ref.circuits c join agg on agg.circuit_id = c.id left join latest on latest.circuit_id = c.id
		where c.latitude is not null and c.longitude is not null order by c.name`)
	if err != nil {
		return out, err
	}
	idx := map[string]int{}
	for rows.Next() {
		var v Venue
		ci := &v.Circuit
		if err := rows.Scan(&ci.ID, &ci.Name, &ci.Locality, &ci.Country, &ci.CountryCode, &ci.Latitude, &ci.Longitude, &ci.BacingerID,
			&v.Races, &v.LastSeason, &v.LastLayout, &v.Drawing, &v.LengthKm); err != nil {
			rows.Close()
			return out, err
		}
		ci.Code = circuits.Code(ci.ID)
		v.Recent = v.LastSeason >= now.Year()-RecentYears
		v.Climate = []ClimateWeek{}
		idx[ci.ID] = len(out.Venues)
		out.Venues = append(out.Venues, v)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	cl, err := c.pool.Query(ctx, `select circuit_id, week, cold_share, heat_share, extreme_heat_share, rain_day_share, tmax_median, tmin_median, timezone
		from analysis.circuit_climate_current order by circuit_id, week`)
	if err != nil {
		return out, err
	}
	defer cl.Close()
	for cl.Next() {
		var id, tz string
		var w ClimateWeek
		if err := cl.Scan(&id, &w.Week, &w.Cold, &w.Heat, &w.ExtremeHeat, &w.RainDays, &w.TmaxMedian, &w.TminMedian, &tz); err != nil {
			return out, err
		}
		k, ok := idx[id]
		if !ok {
			continue
		}
		weekStatus(&w)
		v := &out.Venues[k]
		v.Timezone = &tz
		v.Climate = append(v.Climate, w)
	}
	if err := cl.Err(); err != nil {
		return out, err
	}
	why := "the climate of this venue is still being computed (30 years of daily weather)"
	for k := range out.Venues {
		if len(out.Venues[k].Climate) != 52 {
			out.Venues[k].Climate = []ClimateWeek{}
			out.Venues[k].Unavailable = &why
		}
	}
	return out, nil
}
