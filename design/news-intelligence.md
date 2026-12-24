# News and upgrade intelligence (planned)

A separate service that collects F1 news and official documents and publishes verified
items to the platform. Not implemented. It does not feed the
[prediction engine](prediction-engine.md), which reads measured inputs only.

## Responsibilities

1. Collect: team press releases, Pirelli press releases (compound nominations
   before 2022, which the FIA did not publish), then selected reputable outlets.
   FIA documents (upgrade sheets, PU usage, decisions, Pirelli previews) are
   collected and parsed by the data archive pipeline, see
   [data-archive.md](data-archive.md); this service reads those tables, not
   the PDFs.
2. Deduplicate and attribute: one item per underlying fact, with every source and
   its publication time.
3. Extract: an LLM converts text into structured records. It only classifies and
   extracts.
4. Publish: headline, short summary, source link and publication time to the
   platform. Full articles are not republished.

```mermaid
flowchart LR
    subgraph sources["Sources"]
        team["Team press releases"]
        pirelli["Pirelli releases"]
        outlets["Selected outlets"]
        fiat[("Archive: FIA tables<br/>car_updates, pu_usage, tyre_nominations")]
    end
    collect["Collect"] --> dedupe["Deduplicate and attribute<br/>every source, publication time"]
    team & pirelli & outlets --> collect
    dedupe --> llm["Extract with an LLM<br/>classify and extract only"]
    llm --> records[("Structured records<br/>with availability time")]
    fiat --> records
    records --> site["Platform: headline, summary,<br/>source link, time"]
```

The community news feed (all F1 news, linked, with discussion threads) is a
separate path.

## Upgrade record

| Field | Example |
|---|---|
| team | McLaren |
| component | floor |
| type | performance / circuit-specific / reliability (as declared) |
| stated purpose | "local load" |
| geometry change | "revised floor edge and fences" |
| first event | 2024-06 |
| affected regimes | slow corners, medium corners (inferred, with confidence) |
| sources | FIA car presentation sheet (2024+), publication time |
| confidence | official / reported / rumour |

From 2024 the official record comes straight from the archive's `car_updates`
table. For 2022–2023, and for anything outside the official sheets, records come
from news and carry a lower confidence.

## Rules

- A claimed gain is shown as a claim, with its source, never as a measured figure.
- No fabricated upgrades or effects.
