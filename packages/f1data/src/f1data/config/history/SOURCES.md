# Historical conditions, reviews and constructor aliases

Curated from docs/analysis-research/driver-graph for F21 step 1a on 2026-12-05.
The research copies remain the Rust parity reference. Qualifying session formats and fuel are documented in [qualifying/formats.csv](../qualifying/formats.csv).

| file | rows | sha256 | from (research file: sha256) |
|---|---|---|---|
| race-conditions-1996-2017.csv | 395 | 1e46459f2434fa13 | dry_set_frozen_v2_1996_2017.csv: 9e875e3294b38e1c |
| qualifying-conditions-1996-2017.csv | 763 | 9f6e9be20d96001c | quali_teammate_gaps_1996_2026_segment_conditions.csv: cf0d110957893fdb; quali_segment_overrides_1996_2017.csv: 712f2ab37756257a; quali_review_verdicts_1996_2017.csv: b862a23216e48f83; quali_review_verdicts_addendum_1996_2017.csv: d063638448b19847 |
| qualifying-review-verdicts-1996-2017.csv | 167 | 99fa8b8181afdd36 | quali_review_verdicts_1996_2017.csv: b862a23216e48f83; quali_review_verdicts_addendum_1996_2017.csv: d063638448b19847 |
| race-review-verdicts-1996-2017.csv | 147 | 136e173b8136487c | review_hist_verdicts.csv: eeee91b5060cf3ce |
| team-aliases-f1db-jolpica.csv | 47 | 062ad25879a9c862 | team_aliases_f1db_to_jolpica.csv: 9f17223dbe89fc09 |

For 1996–2017, ERA5 and the Wikipedia wet-word screen triggered review. The source-backed verdict determines whether a session is dry, wet or mixed, or uncertain.
The skill fit uses the vetted dry sessions from this period.
