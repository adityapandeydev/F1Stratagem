# Published measurement tables

The six measurements are published through one set of tables per season:

1. [team race pace](team-race-pace.md) (2018 on)
2. team qualifying pace ([qualifying pace](qualifying-pace.md), 1996 on)
3. [car-only race pace](car-only-race-pace.md) (2018 on)
4. car-only qualifying pace ([qualifying pace](qualifying-pace.md), 1996 on)
5. combined team pace ([combined pace](combined-pace.md), 2018 on)
6. combined car-only pace ([combined pace](combined-pace.md), 2018 on)

## The event table

One row per measurement, weekend, team and input, with the gap in percent and seconds (combined indexes: seconds through the
race's percentage base), the 80 % range and what it is measured against, the chance of being quickest and the rank range where
the measurement has them, flags, the drivers and segment or basis, and whether the row is published.

Team race pace ranges are shown against the race's quickest team, scaled to their calibrated width:
gap +- sqrt(0.33) x the stated half-widths. A race that took its tyre wear from an earlier race adds its wear band in
quadrature on each side: gap - sqrt(0.33 x (gap - lo)^2 + (gap - wear lo)^2) and the same above.

**Publication is decided per team-event.** Car-only team-events are published when every driver used is strongly linked; a
combined car-only team-event when both of its inputs are (a single-input row follows its input). Everything else is published.

## Season tables

As of every round of the championship calendar, from the season's first counted event: the mean and median gap of every team
over all counted events and over the events every team was measured in (combined indexes also over any input), as measured
and rebased to the quickest team. Season tables use published team-events only. Counted events: dry sessions for qualifying,
counted races for race pace, both inputs for the combined indexes.

## Reasons

Every team-event the site cannot show as a plain published figure carries a stable reason code and the facts behind it, in one
of three states:

- **unmeasured**: no figure (for example: no valid lap, no part of the session run in the same conditions by every team, no
  teammate comparison before the weekend, the team did not complete enough clean laps, neither combined input);
- **hidden**: measured but not published (the driver that fails the strong-link rule and which check failed);
- **not in the season table**: published but not counted (a session that was not dry, a race that does not count, a single
  combined input).

The reader-facing wording of every code is kept in `services/analysis/config/wording.json`.

## Versions and status

Every card (a measurement at a weekend, and every season snapshot) records a hash of exactly what it used: its own session data
(for race pace, the session's lap file and any tyre wear borrowed from an earlier race), the earlier evidence admitted before
the weekend (driver comparisons, earlier comparable qualifying sessions), and the pinned calibrations and method versions. A
card gets a new version only when that hash changes; equal inputs must give equal content. Earlier versions stay available.

- A correction to a weekend's data, or to an earlier weekend a card used, revises that card and only the later cards that used
  it. A results-only correction (a changed classification with unchanged laps) changes no pace card.
- Calibrations estimated from data are pinned versions with the first weekend they apply to; a recalibration reaches future
  weekends only.
- Status comes from the recorded sweeps of the source data: provisional after the weekend, swept once the mid-season
  re-download covered it, final after the season-end re-download. A card that no longer has a publishable figure after a
  correction is shown as withdrawn, with its reasons.

To my knowledge, this is the best way I've found to estimate it. Suggestions are welcome.
