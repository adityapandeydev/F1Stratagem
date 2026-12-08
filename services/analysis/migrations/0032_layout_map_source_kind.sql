-- The type of the session that drew a layout map's outline (Q, SQ, FP3, FP2, FP1; empty for a placeholder outline).
alter table analysis.layout_maps add column source_kind text not null default '';
create or replace view analysis.layout_maps_current as
select r.* from analysis.layout_maps r join analysis.outputs o on o.id = r.output_id where o.current;
