-- Starts from 2nd on the grid, and how many of them were won, per driver and span.
alter table analysis.champion_driver_spans add column second_starts int not null default 0, add column second_wins int not null default 0;
alter table analysis.champion_driver_spans alter column second_starts drop default, alter column second_wins drop default;
create or replace view analysis.champion_driver_spans_current as
select t.* from analysis.champion_driver_spans t join analysis.outputs o on o.id = t.output_id where o.current;
