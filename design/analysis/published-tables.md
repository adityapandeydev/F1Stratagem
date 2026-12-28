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

Team race pace ranges are shown as measured, each car's own. A race that took its tyre wear from an earlier race adds its wear band in
quadrature on each side:

```math
\text{low} = g - \sqrt{(g - g_{\text{low}})^2 + (g - w_{\text{low}})^2}
```

and the same above, with the gap $g$, the low end $g_{\text{low}}$ of its own range and the low end $w_{\text{low}}$ of the wear band. The
squares add up because the two errors have separate causes and rarely point the same way with full force; the sides stay apart because
neither range has to be symmetric.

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
  teammate comparison before the weekend, the team did not complete enough green-flag laps or was held up most of the race, neither combined input);
- **hidden**: measured but not published (the driver that fails the strong-link rule and which check failed);
- **not in the season table**: published but not counted (a session that was not dry, a race that does not count, a single
  combined input).

The reader-facing wording of every code is kept in `services/analysis/config/wording.json`.

## Corrections and status

There is one copy of every card (a measurement at a weekend, and every season snapshot). A card is worked out again only when what
it used changed, and the new figures take the place of the old ones.

- A card uses only what was known at its weekend: its own session data, and the evidence from before the weekend (driver
  comparisons, earlier comparable qualifying sessions). A correction to a weekend therefore changes that weekend's card and the
  later cards that used it, never an earlier one.
- Settings estimated from data are pinned with the first weekend they apply to, so new settings reach future weekends only.
- Status comes from the recorded sweeps of the source data: provisional after the weekend, swept once the mid-season
  re-download covered it, final after the season-end re-download. A card without a publishable figure says why.
