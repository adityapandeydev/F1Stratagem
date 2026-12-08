-- F1DB's layout id of every race (e.g. silverstone-8): names the layout drawing the site shows.
alter table analysis.event_circuits add column f1db_layout text not null default '';
create or replace view analysis.event_circuits_current as
select r.* from analysis.event_circuits r join analysis.outputs o on o.id = r.output_id where o.current;
