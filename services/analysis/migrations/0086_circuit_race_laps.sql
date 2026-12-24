-- What a Grand Prix would be at every circuit today: its laps and its typical dry race lap (job calendar.race_laps).
create table analysis.circuit_race_laps (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    circuit_id  text not null,
    layout      text not null,             -- the layout last raced on
    last_season int not null,
    length_km   double precision not null,
    laps        int not null,
    laps_basis  text not null check (laps_basis in ('raced', 'rule')),        -- its last race, or the distance rule
    lap_s       double precision not null, -- the middle of all clean dry race laps, with the cars of `cars_of`
    lap_basis   text not null check (lap_basis in ('measured', 'estimated')), -- race laps since 2018, or its qualifying times
    lap_error_pct double precision,        -- 90 % of the laps that can be checked are within this
    lap_error_years int,                   -- estimated: checked with nothing known of the circuit for this many years
    races       int not null,              -- the races or qualifyings behind the lap
    cars_of     int not null
);
create index circuit_race_laps_output on analysis.circuit_race_laps (output_id);
create view analysis.circuit_race_laps_current as
select t.* from analysis.circuit_race_laps t join analysis.outputs o on o.id = t.output_id where o.current;
