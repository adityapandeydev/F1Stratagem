-- Champions and their cars: every figure in qualifying (from 1950) and in the race (from 1996); the seasons without figures,
-- with the reason; the constructors' titles of a driver's main teams.
alter table analysis.champion_field add column session text not null default 'qualifying' check (session in ('qualifying', 'race'));
alter table analysis.champion_field alter column session drop default;
alter table analysis.champion_cars add column session text not null default 'qualifying' check (session in ('qualifying', 'race'));
alter table analysis.champion_cars alter column session drop default;
alter table analysis.champion_titles add column session text not null default 'qualifying' check (session in ('qualifying', 'race'));
alter table analysis.champion_titles alter column session drop default;
alter table analysis.champion_driver_spans add column session text not null default 'qualifying' check (session in ('qualifying', 'race'));
alter table analysis.champion_driver_spans alter column session drop default;
alter table analysis.champion_driver_spans add column team_titles int not null default 0;
alter table analysis.champion_driver_spans alter column team_titles drop default;

create table analysis.champion_unmeasured (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    season     int not null,
    session    text not null check (session in ('qualifying', 'race')),
    basis      text not null check (basis in ('car', 'team')),
    reason     text not null
);
create index champion_unmeasured_output on analysis.champion_unmeasured (output_id);

create or replace view analysis.champion_field_current as
select t.* from analysis.champion_field t join analysis.outputs o on o.id = t.output_id where o.current;
create or replace view analysis.champion_cars_current as
select t.* from analysis.champion_cars t join analysis.outputs o on o.id = t.output_id where o.current;
create or replace view analysis.champion_titles_current as
select t.* from analysis.champion_titles t join analysis.outputs o on o.id = t.output_id where o.current;
create or replace view analysis.champion_driver_spans_current as
select t.* from analysis.champion_driver_spans t join analysis.outputs o on o.id = t.output_id where o.current;
create or replace view analysis.champion_unmeasured_current as
select t.* from analysis.champion_unmeasured t join analysis.outputs o on o.id = t.output_id where o.current;
