-- The drivers of a measured race without a race pace, and why.
create table analysis.race_pace_left_out (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    session_id  text not null,
    event_key   text not null,
    season      int not null,
    driver_code text not null,
    driver_id   text,
    team_id     text,
    -- half the 80 % range (% of a lap) that was too wide to show a figure; null: too few usable laps
    half_pct    double precision,
    primary key (output_id, driver_code)
);
create view analysis.race_pace_left_out_current as
select t.* from analysis.race_pace_left_out t join analysis.outputs o on o.id = t.output_id where o.current;

-- A race pace rests on more than the laps in clear air.
alter table analysis.driver_rating_facts rename column clear_laps to pace_laps;
alter view analysis.driver_rating_facts_current rename column clear_laps to pace_laps;
