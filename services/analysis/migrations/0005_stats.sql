-- Driver and constructor statistics after every event: one row per participant of
-- the event and scope (the event itself, the season to date, the career to date).
-- Anyone's figures as of an event are their latest rows at or before it.
create table analysis.stats (
    output_id          bigint not null references analysis.outputs(id) on delete cascade,
    event_key          text not null,
    season             int not null,
    round              int not null,
    entity_type        text not null check (entity_type in ('driver', 'constructor')),
    entity_id          text not null,
    entity_name        text not null,
    scope              text not null check (scope in ('event', 'season', 'career')),
    entries            int not null,
    starts             int not null,
    wins               int not null,
    podiums            int not null,
    poles              int not null,
    fastest_laps       int,
    points             double precision not null,
    points_finishes    int not null,
    classified         int not null,
    retirements        int not null,
    disqualifications  int not null,
    laps               bigint not null,
    sprint_starts      int not null,
    sprint_wins        int not null,
    sprint_podiums     int not null,
    one_twos           int not null,
    titles             int not null,
    runner_ups         int not null,
    best_finish        int,
    best_grid          int
);
create index stats_output on analysis.stats (output_id);
create index stats_entity on analysis.stats (entity_type, entity_id, scope, event_key);
create index stats_event on analysis.stats (event_key, entity_type, scope);

create view analysis.stats_current as
select s.* from analysis.stats s join analysis.outputs o on o.id = s.output_id where o.current;
