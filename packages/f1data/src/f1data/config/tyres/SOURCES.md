# Tyres

Pirelli's dry compounds at every Grand Prix from 2018, and which physical tyre each compound
name stood for. A race's hard, medium and soft are labels: the C3 can be the hard at one track
and the soft at another, and a name can stand for a different tyre in another season.

## Files

- `compounds.csv`: `event_key,season,round,event_name,hard,medium,soft,source`, one row per
  Grand Prix (2018 compounds by name, from 2019 C0-C6). Sprint weekends use the same three.
- `compound-specs.csv`: `season,compound,spec,basis,source`. Two names with the same `spec`
  are the same tyre (the 2022 C1 and the 2023 C0); the same name in two seasons with different
  specs is a different tyre. `basis` is `stated` where a source says so and `assumed` where no
  source documents a change and the tyre is taken as the previous season's.

## Sources

- **2018-2021 and the first race of 2022:** researched by hand (Pirelli previews, formula1.com,
  race articles and reports); each row names its source.
- **From the second race of 2022:** the FIA's nomination document for the event ("Pirelli
  Preview" event or competition notes), the last one published before the race, parsed by
  `f1data fia extract` into `external/fia/tables/tyre_nominations.parquet`. Each row names the
  event and document.
- **Check:** every hand-researched row from 2022 to 2024 that has an FIA document (67 of 68)
  agreed with it before the FIA documents became the source.
- **2025 São Paulo GP:** the FIA index holds no Pirelli preview for it; the row comes from
  Pirelli's press release of 3 November 2025 and formula1.com.
- **Sealed rounds** (`config/sealed-rounds.json`) are dropped by event before any nomination is used, except when read
  from the folder kept for them.
- **Specifications:** Pirelli's range notices, race releases and interviews, as cited per row.
  2025: new C1 and C2 and the added C6 (Pirelli to GPblog, January 2025); C3 substantially the
  same as in 2023-2024, C4 and C5 modified (Pirelli, 10 March 2025). Rows marked `assumed` have no
  documented change.

## Updating

- `f1data tyres update [--events 2027-01]` adds every event that has an FIA nomination and
  no row yet; existing rows are never changed. Run it after `f1data fia extract`.
- `f1data tyres check` compares every row from 2022 with the FIA documents (exit 1 on a
  difference).
- A new season: add its compounds to `compound-specs.csv` from Pirelli's range notice before
  its first race.
- Corrections: change the row, name the source, and note the case here.
