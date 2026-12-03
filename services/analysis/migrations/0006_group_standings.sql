-- Tables by engine (as entered and by builder) and by driver nationality after every event.
create table analysis.group_standings (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    event_key   text not null,
    season      int not null,
    round       int not null,
    grouping    text not null check (grouping in ('engine', 'engine_builder', 'nation')),
    group_id    text not null,
    group_name  text not null,
    position    int not null,
    points      double precision not null,
    wins        int not null,
    members     jsonb not null
);
create index group_standings_output on analysis.group_standings (output_id);
create index group_standings_event on analysis.group_standings (season, round, grouping);

create view analysis.group_standings_current as
select g.* from analysis.group_standings g join analysis.outputs o on o.id = g.output_id where o.current;
