-- Champions: each title with an average driver in the champion's place (no chance but a reason where it cannot be measured), the
-- quickest other car of every ranked car, the teams a driver raced for.
create table analysis.champion_odds (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    season      int not null,
    driver_id   text not null,
    team_id     text not null,
    team_name   text not null,
    car_chance  double precision,
    seat_chance double precision,
    own_chance  double precision,
    favourite   boolean,
    reason      text,
    check ((car_chance is null) = (reason is not null))
);
create index champion_odds_output on analysis.champion_odds (output_id);
create view analysis.champion_odds_current as
select t.* from analysis.champion_odds t join analysis.outputs o on o.id = t.output_id where o.current;

alter table analysis.champion_cars add column next_team_name text;
create or replace view analysis.champion_cars_current as
select t.* from analysis.champion_cars t join analysis.outputs o on o.id = t.output_id where o.current;

alter table analysis.champion_driver_spans add column teams text[] not null default '{}';
alter table analysis.champion_driver_spans alter column teams drop default;
create or replace view analysis.champion_driver_spans_current as
select t.* from analysis.champion_driver_spans t join analysis.outputs o on o.id = t.output_id where o.current;

-- The fastest drivers: per session and span (the best three seasons in a row, the career) every driver with four measured
-- seasons, in steps ahead of the average driver of their seasons; and one step, the SD of drivers' speed, in % of lap time.
create table analysis.fastest_drivers (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    session      text not null check (session in ('qualifying', 'race')),
    span         text not null check (span in ('best3', 'career')),
    rank         int not null,
    driver_id    text not null,
    first_season int not null,
    last_season  int not null,
    steps        double precision not null,
    steps_lo     double precision not null,
    steps_hi     double precision not null,
    rank_lo      int not null,
    rank_hi      int not null,
    comparisons  int not null,
    mates        text[] not null
);
create index fastest_drivers_output on analysis.fastest_drivers (output_id);
create view analysis.fastest_drivers_current as
select t.* from analysis.fastest_drivers t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.driver_spread (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    session   text not null check (session in ('qualifying', 'race')),
    season    int not null,
    step_pct  double precision not null,
    step_lo   double precision not null,
    step_hi   double precision not null
);
create index driver_spread_output on analysis.driver_spread (output_id);
create view analysis.driver_spread_current as
select t.* from analysis.driver_spread t join analysis.outputs o on o.id = t.output_id where o.current;
