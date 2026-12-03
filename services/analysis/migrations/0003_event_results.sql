-- Grand Prix and sprint results share one table (`session`: race or sprint), and
-- qualifying gets its own. Output kinds are renamed results.race / results.sprint /
-- results.qualifying; the earlier results.event outputs (nothing reads them yet) are
-- removed and recomputed under the new name.
delete from analysis.outputs where kind = 'results.event';
drop view analysis.race_results_current;
alter table analysis.race_results rename to event_results;
alter index analysis.race_results_output rename to event_results_output;
alter index analysis.race_results_event rename to event_results_event;
alter table analysis.event_results add column session text not null default 'race'
    check (session in ('race', 'sprint'));
alter table analysis.event_results alter column session drop default;

create view analysis.event_results_current as
select r.*
from analysis.event_results r
join analysis.outputs o on o.id = r.output_id and o.current;

-- Qualifying classification per event (from 1994), one row per car.
create table analysis.qualifying_results (
    output_id               bigint  not null references analysis.outputs (id) on delete cascade,
    event_key               text    not null,
    season                  integer not null,
    round                   integer not null,
    race_name               text,
    circuit_id              text,
    race_date               date,
    driver_id               text    not null,
    driver_code             text,
    driver_given_name       text,
    driver_family_name      text,
    driver_nationality      text,
    driver_date_of_birth    date,
    car_number              text,
    constructor_id          text,
    constructor_name        text,
    constructor_nationality text,
    position                integer,
    q1                      text,
    q2                      text,
    q3                      text
);
create index qualifying_results_output on analysis.qualifying_results (output_id);
create index qualifying_results_event on analysis.qualifying_results (event_key);

create view analysis.qualifying_results_current as
select q.*
from analysis.qualifying_results q
join analysis.outputs o on o.id = q.output_id and o.current;
