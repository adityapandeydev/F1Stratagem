-- Race teammate gaps 1996-2017 from lap times, lap numbers and pit-stop laps only (times-only method), with each race's
-- condition label (dry / wet or mixed / uncertain) from the curated history config; the unified table applies the training rules.
create table analysis.teammate_race_history_gaps (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    event_key   text not null,
    season      int not null,
    round       int not null,
    team_id     text not null,
    driver_a    text not null,
    driver_b    text not null,
    gap_s       double precision not null,
    gap_pct     double precision not null,
    base_lap_s  double precision not null,
    condition   text not null
);
create index teammate_race_history_gaps_output on analysis.teammate_race_history_gaps (output_id);
create view analysis.teammate_race_history_gaps_current as
select r.* from analysis.teammate_race_history_gaps r join analysis.outputs o on o.id = r.output_id where o.current;
