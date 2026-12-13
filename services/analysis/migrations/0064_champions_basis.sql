-- Champions and their cars: every figure on two bases, car pace (the driver taken out) and team pace (the team's quickest
-- lap as driven).
alter table analysis.champion_field add column basis text not null default 'car' check (basis in ('car', 'team'));
alter table analysis.champion_cars add column basis text not null default 'car' check (basis in ('car', 'team'));
alter table analysis.champion_titles add column basis text not null default 'car' check (basis in ('car', 'team'));
alter table analysis.champion_driver_spans add column basis text not null default 'car' check (basis in ('car', 'team'));
alter table analysis.champion_field alter column basis drop default;
alter table analysis.champion_cars alter column basis drop default;
alter table analysis.champion_titles alter column basis drop default;
alter table analysis.champion_driver_spans alter column basis drop default;

create or replace view analysis.champion_field_current as
select t.* from analysis.champion_field t join analysis.outputs o on o.id = t.output_id where o.current;
create or replace view analysis.champion_cars_current as
select t.* from analysis.champion_cars t join analysis.outputs o on o.id = t.output_id where o.current;
create or replace view analysis.champion_titles_current as
select t.* from analysis.champion_titles t join analysis.outputs o on o.id = t.output_id where o.current;
create or replace view analysis.champion_driver_spans_current as
select t.* from analysis.champion_driver_spans t join analysis.outputs o on o.id = t.output_id where o.current;
