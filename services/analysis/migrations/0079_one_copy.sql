-- One copy of everything: new figures take the place of the old ones. The numbers of methods and cards, the hashes that decided
-- a card's number and the record of the launch reset go.
drop view analysis.cards_current;
drop table analysis.card_versions;
drop table analysis.event_inputs;
drop table analysis.site_state;
alter table analysis.measure_cards drop column version, drop column input_hash, drop column content_hash, drop column published_rows;
alter table analysis.outputs drop column algorithm_version;

-- the published cards, the output that holds their rows, and their status
create view analysis.cards_current as
select c.measure, c.card_key, c.event_key, c.output_id, s.status, o.created_at
from analysis.measure_cards c
join analysis.outputs o on o.id = c.output_id and o.current
join analysis.event_status s on s.event_key = c.event_key;
