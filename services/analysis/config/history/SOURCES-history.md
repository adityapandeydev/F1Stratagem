# Curated inputs and frozen settings for teammate comparisons, driver skills and the six pace measurements

Copied from the private research folder (docs/analysis-research/driver-graph/) at F21 step 1a, 2026-12-05.
The research copies stay until the Rust parity check passes. Never read by the predictor.
Qualifying session formats and fuel: packages/f1data config/qualifying/formats.csv (not copied).

| file | rows | sha256 | from (research file: sha256) |
|---|---|---|---|
| race-conditions-1996-2017.csv | 395 | 1e46459f2434fa13 | dry_set_frozen_v2_1996_2017.csv: 9e875e3294b38e1c |
| qualifying-conditions-1996-2017.csv | 763 | 9f6e9be20d96001c | quali_teammate_gaps_1996_2026_segment_conditions.csv: cf0d110957893fdb; quali_segment_overrides_1996_2017.csv: 712f2ab37756257a; quali_review_verdicts_1996_2017.csv: b862a23216e48f83; quali_review_verdicts_addendum_1996_2017.csv: d063638448b19847 |
| qualifying-review-verdicts-1996-2017.csv | 167 | 99fa8b8181afdd36 | quali_review_verdicts_1996_2017.csv: b862a23216e48f83; quali_review_verdicts_addendum_1996_2017.csv: d063638448b19847 |
| race-review-verdicts-1996-2017.csv | 147 | 136e173b8136487c | review_hist_verdicts.csv: eeee91b5060cf3ce |
| team-aliases-f1db-jolpica.csv | 47 | 062ad25879a9c862 | team_aliases_f1db_to_jolpica.csv: 9f17223dbe89fc09 |
| driver-graph-settings.json | - | 6e88f2cd6f724d0a | e18_results.json: 19ae78398b97473a; PLAN.md / RESULTS.md (D13, D14, E16-E19) |

Conditions rule (1996-2017): a screen flag (ERA5 or the Wikipedia wet-word screen) only triggered review; the
source-backed verdict decided (dry / wet or mixed / uncertain). Old wet and uncertain gaps never train skills.
