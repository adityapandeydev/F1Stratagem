-- Grand Prix results per event (all seasons from 1950), one row per car, as recorded
-- by the results source. Rows belong to one output version; the view shows the
-- published one.
create table analysis.race_results (
    output_id             bigint  not null references analysis.outputs (id) on delete cascade,
    event_key             text    not null,
    season                integer not null,
    round                 integer not null,
    race_name             text,
    circuit_id            text,
    race_date             date,
    driver_id             text    not null,
    driver_code           text,
    driver_given_name     text,
    driver_family_name    text,
    driver_nationality    text,
    driver_date_of_birth  date,
    car_number            text,
    constructor_id        text,
    constructor_name      text,
    constructor_nationality text,
    grid                  integer,
    position              integer,
    position_text         text,
    points                double precision,
    laps                  integer,
    status                text,
    time_ms               bigint,
    time_text             text,
    fastest_lap_rank      integer,
    fastest_lap_number    integer,
    fastest_lap_time      text
);
create index race_results_output on analysis.race_results (output_id);
create index race_results_event on analysis.race_results (event_key);

create view analysis.race_results_current as
select r.*
from analysis.race_results r
join analysis.outputs o on o.id = r.output_id and o.current;
