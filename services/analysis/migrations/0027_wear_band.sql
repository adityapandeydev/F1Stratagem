-- Team race pace with tyre wear from an earlier race: the gap's band from the borrowed rates' uncertainty (laps fixed).
alter table analysis.race_pace_teams add column wear_band_pct_lo double precision, add column wear_band_pct_hi double precision;
