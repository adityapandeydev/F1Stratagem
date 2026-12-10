package analysis

import (
	"time"

	"github.com/aditya/f1stratagem/api/internal/history"
)

// ---- catalog ------------------------------------------------------------------------

// CatalogResponse lists every published measure with its reader-facing wording. New measures appear here when the
// analysis service publishes them; a measure's `family` names the shape of its cards and which routes it has.
type CatalogResponse struct {
	Measures []CatalogMeasure `json:"measures"`
	// Statuses: reader text per card status (provisional, swept, final, revised, withdrawn); {version} is filled by the page.
	Statuses map[string]string `json:"statuses"`
	// Notes: general notes shown with the cards (field, retrospective_settings, open_method).
	Notes map[string]string `json:"notes"`
}

type CatalogMeasure struct {
	Key    string `json:"key"`
	Family string `json:"family"`
	Group  string `json:"group"`
	// Session: race, qualifying or weekend.
	Session     string `json:"session"`
	FirstSeason int    `json:"first_season"`
	// Routes available: events/{event}, seasons/{season}, seasons/{season}/events, drivers/{id}.
	Routes []string `json:"routes"`
	Title  string   `json:"title"`
	// Text: the measure's explanations (what, range, field, ...), keyed by part.
	Text map[string]string `json:"text"`
}

// MeasureRef names the measure a card belongs to.
type MeasureRef struct {
	Key   string `json:"key"`
	Title string `json:"title"`
}

// ---- cards --------------------------------------------------------------------------

// Card is a published card's version and status. Status: provisional, swept or final (from the source data sweeps);
// Withdrawn: a correction left no publishable figure (its reasons say why). Current is false when an earlier version
// was asked for.
type Card struct {
	Key            string    `json:"key"`
	Version        int       `json:"version"`
	Current        bool      `json:"current"`
	LatestVersion  int       `json:"latest_version"`
	Status         string    `json:"status"`
	RevisesVersion *int      `json:"revises_version"`
	CreatedAt      time.Time `json:"created_at"`
	Withdrawn      bool      `json:"withdrawn"`
}

// Reason explains a team (or the whole session, empty team) the card cannot show as a plain published figure.
// State: unmeasured (no figure), hidden (measured, not published), not_in_season_table (published, not counted) or note
// (counted and published, with a short note for readers, e.g. a race run at managed pace).
type Reason struct {
	State   string              `json:"state"`
	Code    string              `json:"code"`
	Session string              `json:"session"`
	Team    *TeamRef            `json:"team"`
	Input   string              `json:"input"`
	Details []map[string]string `json:"details"`
	// Text: the reader-facing explanation, one line per detail group (e.g. per driver).
	Text []string `json:"text"`
}

type TeamRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type DriverRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Segment: the part of qualifying the driver's lap came from, when it matters.
	Segment string `json:"segment,omitempty"`
}

// CardVersion is one version in a card's history.
type CardVersion struct {
	Version        int       `json:"version"`
	RevisesVersion *int      `json:"revises_version"`
	CreatedAt      time.Time `json:"created_at"`
	PublishedRows  int       `json:"published_rows"`
}

type CardVersionsResponse struct {
	Measure  MeasureRef    `json:"measure"`
	CardKey  string        `json:"card_key"`
	Versions []CardVersion `json:"versions"`
}

// ---- pace family --------------------------------------------------------------------

// PaceRow is one team's published figure at a weekend. Gaps are in percent of lap time (and seconds) to the reference
// named in IntervalReference; lower is quicker. Counted: included in the season table.
type PaceRow struct {
	Team              TeamRef     `json:"team"`
	Input             string      `json:"input"`
	Counted           bool        `json:"counted"`
	GapPct            *float64    `json:"gap_pct"`
	GapS              *float64    `json:"gap_s"`
	Lo80Pct           *float64    `json:"lo80_pct"`
	Hi80Pct           *float64    `json:"hi80_pct"`
	IntervalReference string      `json:"interval_reference"`
	PQuickest         *float64    `json:"p_quickest"`
	RankLo80          *int        `json:"rank_lo80"`
	RankHi80          *int        `json:"rank_hi80"`
	StronglyLinked    *bool       `json:"strongly_linked"`
	Flags             []string    `json:"flags"`
	Drivers           []DriverRef `json:"drivers"`
	Basis             string      `json:"basis"`
	WQualifying       *float64    `json:"w_qualifying"`
}

type PaceEventResponse struct {
	Measure MeasureRef    `json:"measure"`
	Event   history.Event `json:"event"`
	Card    Card          `json:"card"`
	Rows    []PaceRow     `json:"rows"`
	Reasons []Reason      `json:"reasons"`
}

// PaceSeasonRow is one team in a season table view, as measured and rebased to the quickest team.
type PaceSeasonRow struct {
	Team             TeamRef  `json:"team"`
	Events           int      `json:"events"`
	EventsInView     int      `json:"events_in_view"`
	MeanPct          *float64 `json:"mean_pct"`
	MedianPct        *float64 `json:"median_pct"`
	MeanS            *float64 `json:"mean_s"`
	MedianS          *float64 `json:"median_s"`
	RebasedMeanPct   *float64 `json:"rebased_mean_pct"`
	RebasedMedianPct *float64 `json:"rebased_median_pct"`
	RebasedMeanS     *float64 `json:"rebased_mean_s"`
	RebasedMedianS   *float64 `json:"rebased_median_s"`
}

type PaceSeasonView struct {
	View string          `json:"view"`
	Rows []PaceSeasonRow `json:"rows"`
}

// Publication says whether the measure's season is published and by which rule.
type Publication struct {
	Publishable         bool     `json:"publishable"`
	Rule                string   `json:"rule"`
	Share               *float64 `json:"share"`
	TeamEvents          int      `json:"team_events"`
	PublishedTeamEvents int      `json:"published_team_events"`
	Teams               int      `json:"teams"`
	TeamsPublished      int      `json:"teams_published"`
}

type PaceSeasonResponse struct {
	Measure MeasureRef    `json:"measure"`
	Season  int           `json:"season"`
	AsOf    history.Event `json:"as_of"`
	// AsOfEvents: every event the season table can be viewed as of (oldest first).
	AsOfEvents  []string         `json:"as_of_events"`
	Card        Card             `json:"card"`
	Publication *Publication     `json:"publication"`
	Views       []PaceSeasonView `json:"views"`
}

// PaceSeasonEvent is one weekend's published rows, for season charts.
type PaceSeasonEvent struct {
	Event   history.Event `json:"event"`
	Status  string        `json:"status"`
	Version int           `json:"version"`
	Rows    []PaceRow     `json:"rows"`
}

type PaceSeasonEventsResponse struct {
	Measure MeasureRef        `json:"measure"`
	Season  int               `json:"season"`
	Events  []PaceSeasonEvent `json:"events"`
}

// ---- skills family ------------------------------------------------------------------

// SkillRow is a driver's skill before a weekend, from teammate comparisons made before it (percent of lap time; lower
// is quicker). Seen false: no prior estimate (never compared with a teammate before), and the skill fields are null.
type SkillRow struct {
	Driver             DriverRef `json:"driver"`
	Team               *TeamRef  `json:"team"`
	Seen               bool      `json:"seen"`
	Comparisons        int       `json:"comparisons"`
	SkillPct           *float64  `json:"skill_pct"`
	SkillSDPct         *float64  `json:"skill_sd_pct"`
	WetAdjustmentPct   *float64  `json:"wet_adjustment_pct"`
	WetAdjustmentSDPct *float64  `json:"wet_adjustment_sd_pct"`
}

type SkillsEventResponse struct {
	Measure MeasureRef    `json:"measure"`
	Event   history.Event `json:"event"`
	Rows    []SkillRow    `json:"rows"`
}

type SkillPoint struct {
	Event              string   `json:"event_key"`
	Season             int      `json:"season"`
	Team               *TeamRef `json:"team"`
	Seen               bool     `json:"seen"`
	Comparisons        int      `json:"comparisons"`
	SkillPct           *float64 `json:"skill_pct"`
	SkillSDPct         *float64 `json:"skill_sd_pct"`
	WetAdjustmentPct   *float64 `json:"wet_adjustment_pct"`
	WetAdjustmentSDPct *float64 `json:"wet_adjustment_sd_pct"`
}

type SkillsDriverResponse struct {
	Measure MeasureRef   `json:"measure"`
	Driver  DriverRef    `json:"driver"`
	Points  []SkillPoint `json:"points"`
}

// ---- laps ---------------------------------------------------------------------------

type LapSession struct {
	Session string `json:"session"`
	Laps    int    `json:"laps"`
	Drivers int    `json:"drivers"`
}

type LapSessionsResponse struct {
	Event    history.Event `json:"event"`
	Sessions []LapSession  `json:"sessions"`
}

// LapsResponse holds a session's laps column by column: entry i of every column is lap i. Times in seconds.
type LapsResponse struct {
	Event   history.Event `json:"event"`
	Session string        `json:"session"`
	Drivers []LapDriver   `json:"drivers"`
	Count   int           `json:"count"`
	Columns LapColumns    `json:"columns"`
}

type LapDriver struct {
	ID     string  `json:"id"`
	Code   string  `json:"code"`
	Number string  `json:"number"`
	Team   TeamRef `json:"team"`
}

type LapColumns struct {
	Driver    []string   `json:"driver"`
	Lap       []int      `json:"lap"`
	LapTimeS  []*float64 `json:"lap_time_s"`
	Sector1S  []*float64 `json:"sector1_s"`
	Sector2S  []*float64 `json:"sector2_s"`
	Sector3S  []*float64 `json:"sector3_s"`
	Position  []*int     `json:"position"`
	Stint     []*int     `json:"stint"`
	Compound  []*string  `json:"compound"`
	TyreAge   []*float64 `json:"tyre_age"`
	PitIn     []bool     `json:"pit_in"`
	PitOut    []bool     `json:"pit_out"`
	Track     []*string  `json:"track_status"`
	Deleted   []bool     `json:"deleted"`
	Clean     []bool     `json:"clean"`
	SpeedTrap []*float64 `json:"speed_trap"`
	// session time at the end of the lap (s): the race trace, gaps to the leader
	LapEndS []*float64 `json:"lap_end_s"`
	// gap to the car ahead at the finish line (s)
	GapAheadS []*float64 `json:"gap_ahead_s"`
	// a new set of tyres for this stint
	FreshTyre []*bool `json:"fresh_tyre"`
}
