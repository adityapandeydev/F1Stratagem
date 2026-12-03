-- Championship standings after every event, and per-season notes on how they were
-- scored and where they differ from the results source's own table.
create table analysis.standings (
    output_id      bigint not null references analysis.outputs(id) on delete cascade,
    event_key      text not null,
    season         int not null,
    round          int not null,
    championship   text not null check (championship in ('drivers', 'constructors')),
    entity_id      text not null,
    entity_name    text not null,
    position       int,
    position_text  text not null,
    points         double precision not null,
    gross_points   double precision not null,
    wins           int not null
);
create index standings_output on analysis.standings (output_id);
create index standings_event on analysis.standings (season, round, championship);

create view analysis.standings_current as
select s.* from analysis.standings s join analysis.outputs o on o.id = s.output_id where o.current;

create table analysis.standings_notes (
    output_id      bigint not null references analysis.outputs(id) on delete cascade,
    season         int not null,
    championship   text not null check (championship in ('drivers', 'constructors')),
    rules_text     text not null,
    note           text,
    sources        jsonb not null,
    differences    jsonb not null,
    penalties      jsonb not null
);
create index standings_notes_output on analysis.standings_notes (output_id);

create view analysis.standings_notes_current as
select n.* from analysis.standings_notes n join analysis.outputs o on o.id = n.output_id where o.current;
