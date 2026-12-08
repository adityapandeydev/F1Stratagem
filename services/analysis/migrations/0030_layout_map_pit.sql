-- The pit lane of a layout map: [[x, y], ...] from pit entry to exit (timing-frame decimetres), drawn from one
-- race pit stop; null with the reason when no stop could be drawn.
alter table analysis.layout_maps add column pit jsonb;
alter table analysis.layout_maps add column pit_source text not null default '';
-- a view's columns are fixed when it is created: rebuild it with the new ones
create or replace view analysis.layout_maps_current as
select r.* from analysis.layout_maps r join analysis.outputs o on o.id = r.output_id where o.current;
