-- Who each safety car, virtual safety car and red flag moved (job races.safety_car_luck, dry races from 2018): every car's
-- place counting the stops it still had to make, just before it started and at the end of the first green lap after it.
create table analysis.race_sc_luck (
    output_id      bigint not null references analysis.outputs(id) on delete cascade,
    session_id     text not null,
    event_key      text not null,
    season         int not null,
    round          int not null,
    -- the race's neutralisations in time order, from 1
    seq            int not null,
    kind           text not null check (kind in ('sc', 'vsc', 'red')),
    from_lap       int,
    to_lap         int,
    measured       boolean not null,
    reason         text not null default '',
    -- the race's median time lost by a stop under green, and by the stops made under this neutralisation (s)
    green_loss_s   double precision,
    neutral_loss_s double precision,
    neutral_stops  int not null,
    cars           int not null,
    check (measured = (reason = ''))
);
create index race_sc_luck_output on analysis.race_sc_luck (output_id);
create view analysis.race_sc_luck_current as
select t.* from analysis.race_sc_luck t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.race_sc_luck_drivers (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    seq           int not null,
    driver_number text not null,
    driver_code   text not null,
    driver_id     text,
    team_name     text not null,
    team_id       text,
    -- places from 1 among the cars compared and seconds behind the first of them, counting the stops still owed; null with
    -- the reason when the car is not compared
    place_before  int,
    place_after   int,
    gap_before_s  double precision,
    gap_after_s   double precision,
    -- under: stopped under it; just: had stopped in the 8 laps before; owed: stayed out still owing a stop; earlier
    took          text check (took in ('under', 'just', 'owed', 'earlier')),
    -- stops it still made after the first green lap
    stops_after   int,
    reason        text not null default '',
    check ((place_before is null) = (reason <> ''))
);
create index race_sc_luck_drivers_output on analysis.race_sc_luck_drivers (output_id);
create view analysis.race_sc_luck_drivers_current as
select t.* from analysis.race_sc_luck_drivers t join analysis.outputs o on o.id = t.output_id where o.current;
