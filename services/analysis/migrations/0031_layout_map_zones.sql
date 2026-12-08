-- Layout maps: telemetry drawings or placeholder outlines (bacinger/f1-circuits, no speed, turns or pit lane), and the
-- overtaking zones along the lap: DRS (measured, 2018-2025) and straight mode (curated, 2026 on).
alter table analysis.layout_maps add column kind text not null default 'telemetry' check (kind in ('telemetry', 'outline'));
-- [{"kind": "drs" | "straight_mode", "zone": "1", "start_m": .., "end_m": .., "source": ".."}]; end before start = across the line
alter table analysis.layout_maps add column zones jsonb not null default '[]';
create or replace view analysis.layout_maps_current as
select r.* from analysis.layout_maps r join analysis.outputs o on o.id = r.output_id where o.current;
