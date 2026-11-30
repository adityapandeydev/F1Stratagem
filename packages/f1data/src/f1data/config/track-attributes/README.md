# Track attributes (hand-filled)

Hand-verified facts about each Grand Prix track, 2018-2026, that telemetry cannot
measure: corner names, pit lane length and speed limit, DRS zones (2018-2025),
overtake-mode zones (2026) and the main overtaking spots. Used for display
(analysis) and, after a walk-forward test, as starting values in the prediction
model for new circuits or changed layouts, pit lanes and DRS zones. Nothing reads
these files yet, so editing them changes no model or cached fit.

## Files

| File | One row per | Pre-filled | You fill |
|---|---|---|---|
| `track-events.csv` | Grand Prix (196 events, 2018-2026) | event, circuit, layout, turn count | lap length, pit lane, DRS / overtake zones, overtaking turns, sources |
| `corners.csv` | corner of a layout version (631 rows) | circuit, layout, years, turn number | name, direction, overtaking spot |
| `drs-zones.csv` | DRS zone of an event | one example row | every zone of every event 2018-2025 |

## How to fill `track-events.csv`

- **layout_status**:
  - `known`: taken from `services/predictor/src/predictor/circuit_layouts.csv`. Check the turn count, nothing else.
  - `assumed: verify` (2025-2026 events): the latest known layout was copied forward. If the track changed, write the new layout name in `layout`, add its corners to `corners.csv`, and set this to `known`.
  - `unknown: fill`: a circuit with no layout row yet (Madring 2026, Sepang 2026). Fill `layout` and `turns`, then add its corners.
- **lap_length_m**: official lap length in metres (e.g. 5412), from the FIA event notes or the official timing sheets.
- **pit_lane_length_m**: from pit entry line to pit exit line, in metres. Write a range or leave it empty rather than guess. If a source gives only the time loss, put that in `notes`.
- **pit_speed_limit_kph**: the race limit (usually 80, or 60 at tight pit lanes such as Monaco, Singapore, Baku and Zandvoort). If practice or the race used a different limit, or it changed during the weekend, explain in `pit_speed_limit_note`.
- **drs_zones** (2018-2025): the number of zones. Put each zone's details in `drs-zones.csv`.
- **overtake_mode_zones** (2026 only): the zones or detection points for the 2026 overtake mode, as the FIA notes give them. Leave empty for 2018-2025.
- **main_overtaking_turns**: turn numbers where most passes happen, separated by semicolons (e.g. `1;4;11`). Use the turn numbering of that event's layout. Keep it to the real spots (usually 2-4).
- **source_urls**: every source you used, separated by semicolons.
- **verified**: `y` once you have checked the row against a primary source.
- **notes**: anything unusual, e.g. a temporary chicane, a pit lane moved, a zone shortened mid-weekend.

## Filled 2026-11-30 (for review)

Pre-filled from two kinds of evidence; `verified` stays empty until reviewed:

- **Measured** (`direction`, `flat_out`, `flat_out_events`, `min_speed_kph`): each turn of
  F1's official circuit map (numbered corners and positions, via FastF1) located on the
  three fastest qualifying laps of every event of the layout, from the archive's position
  and car data. `direction` by majority; `flat_out` = `y` when at least 80 % of the events
  show no braking and throttle never below 95 % from 150 m before to 50 m after the turn
  (bounded at halfway to the neighbouring turns), `n` at 20 % or less, `varies` between;
  `flat_out_events` = flat events / events. A map is used only if it numbers exactly the
  layout's turns and sits on the lap (median distance 15 m or less); within it, a turn
  counts on a lap only if it is matched within 25 m and in sequence around the lap, from
  each driver's fastest dry, accurate, not deleted lap, and on two laps at least (wet
  qualifyings leave a turn unmeasured that year). Flat-out turns are turns: they keep
  their rows even where telemetry shows no braking.
- These measured columns are **observed qualifying behaviour, for display**. They pool
  every season of a layout, so they are not a model input as they stand: a forecast may
  only read a version built from the qualifying sessions available at its cutoff.
- **Sourced** (`name`, `overtaking_spot`, lap length, overtaking turns, official turn
  counts): web sources and FIA documents, each value with its URL; names only where a
  source ties them to a turn number. Disagreements are listed in
  `docs/track-attributes/REVIEW.md` (private).

## Second fill 2026-11-30 (for review): web sources with a confidence

Overnight agents searched the web and the archive's FIA documents for what the first fill
left empty; every value has a source and a `confidence`: `confirmed` (an official source
for that season: FIA document or formula1.com), `likely` (reliable secondary source, or an
official source of another season of the same layout with no change reported), `unsure`
(sources disagree or the value is inferred; the reason is in `notes`). Nothing filled
before was overwritten.

| File | One row per |
|---|---|
| `drs-zones.csv` | DRS zone of an event, 2018-2025: detection and activation points as the sources word them, end and length where stated |
| `straight-mode-zones-2026.csv` | 2026 straight-line-mode or overtake-mode zone of an event (`zone_type`) |
| `track-changes.csv` | change of a circuit from a season on: `layout`, `resurfacing`, `kerbs`, `track_limits`, `run_off`, `pit_lane`, `calendar_entry`, `calendar_exit` |

`track-events.csv` gained `pit_loss_s` (pit-stop time loss where a source gives it);
`overtake_mode_zones` holds the 2026 straight-mode zone count.

## How to fill `corners.csv`

- **turn**: official FIA turn number for that layout (pre-filled 1..turns). If the
  official numbering skips or merges numbers (some tracks count kinks), make the rows
  match the official numbering, add or delete rows, and fix `turns` in
  `track-events.csv` to match.
- **name**: the corner's common name if it has one (e.g. Copse, Eau Rouge, Parabolica),
  otherwise leave empty. One name per row. For a complex (Becketts, Maggotts), name
  each turn the way the official map does.
- **direction**: `L` or `R`.
- **overtaking_spot**: `y` if it is one of the event's main overtaking turns.
- A layout change (Albert Park 2022, Barcelona 2023, Yas Marina 2021, Marina Bay 2023)
  has its own set of rows. Never renumber the old layout's rows.

## How to fill `drs-zones.csv` (2018-2025)

One row per zone per event: `event_key` (e.g. `2024-01`), `zone` (1, 2, 3...),
`detection_turn` (detection point, as "before T1" or a turn number),
`activation_after_turn` (where it opens), `ends_at_turn` (the braking zone it ends
at), `length_m` if given. Delete the example row.

## Best sources, in order

1. **FIA event notes** (the Race Director's notes for each Grand Prix): official turn
   numbers on the circuit map, DRS detection and activation points, pit lane speed
   limit, sometimes pit lane length. The archive already holds the FIA documents of
   2019-2026 under `data/external/fia/` (read them, never edit the archive).
2. **Official timing and the FIA circuit maps**: lap length, turn numbering.
3. **formula1.com circuit pages**: lap length, DRS zones, corner names.
4. **Wikipedia** and circuit websites: corner names, layout history. Use these only to
   support another source.

## Rules

- Never guess a value. An empty cell is better than a wrong one.
- Every filled row needs a source in `source_urls`.
- Keep the column names and file names as they are, so the code can read them later.
- These are track facts, not race results, so filling the 2025-2026 rows is fine.
