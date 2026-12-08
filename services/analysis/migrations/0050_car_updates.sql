-- Car updates declared to the FIA before each grand prix from 2024 (job cars.updates).
create table analysis.car_updates (
    output_id            bigint not null references analysis.outputs(id) on delete cascade,
    event_key            text not null,
    season               int not null,
    round                int not null,
    team_id              text not null,
    item                 int not null,
    component            text not null,
    reason               text not null,
    reason_group         text not null,
    geometric_difference text not null,
    description          text not null
);
create index car_updates_output on analysis.car_updates (output_id);
create view analysis.car_updates_current as
select t.* from analysis.car_updates t join analysis.outputs o on o.id = t.output_id where o.current;

-- Per grand prix and team: how many updates it declared (0 = declared none); a team with no row had no document.
create table analysis.car_update_events (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    event_key    text not null,
    season       int not null,
    round        int not null,
    team_id      text not null,
    team_name    text not null,
    items        int not null,
    document_url text not null
);
create index car_update_events_output on analysis.car_update_events (output_id);
create view analysis.car_update_events_current as
select t.* from analysis.car_update_events t join analysis.outputs o on o.id = t.output_id where o.current;
