-- Reasons for every team-event the site cannot show as a plain published figure, card states, and explicit sweep boundaries.
-- state: unmeasured (no figure), hidden (measured, not published), not_in_season_table (published, left out of the season
-- table). Codes are stable identifiers; detail holds the facts behind them (key=value; ...). Reader-facing wording is separate.
create table analysis.measure_reasons (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    measure    text not null,
    event_key  text not null,
    session    text not null default '',
    team_id    text not null,
    input      text not null,
    state      text not null check (state in ('unmeasured', 'hidden', 'not_in_season_table')),
    code       text not null,
    detail     text not null default ''
);
create index measure_reasons_output on analysis.measure_reasons (output_id);
create index measure_reasons_event on analysis.measure_reasons (event_key);
create view analysis.measure_reasons_current as
select r.* from analysis.measure_reasons r join analysis.outputs o on o.id = r.output_id where o.current;

-- why a car-only qualifying driver is or is not strongly linked
alter table analysis.car_quali_drivers add column in_main boolean, add column bridge_side boolean, add column skill_sd double precision,
                                         add column rel_sd double precision;

-- published team-events per card version: a card whose earlier version had published rows and whose current one has none
-- is withdrawn (its reasons say why)
alter table analysis.measure_cards add column published_rows int not null default 0;
alter table analysis.card_versions add column published_rows int not null default 0;

-- sweeps always state the last event they covered; a year-end sweep makes final only the events it covered
create or replace view analysis.event_status as
select e.event_key,
       case when exists (select 1 from analysis.data_sweeps s where s.kind = 'year_end' and s.season = left(e.event_key, 4)::int
                                                         and s.through_event >= e.event_key) then 'final'
            when exists (select 1 from analysis.data_sweeps s where s.kind = 'summer' and s.season = left(e.event_key, 4)::int
                                                         and s.through_event >= e.event_key) then 'swept'
            else 'provisional' end as status
from (select distinct event_key from analysis.measure_cards) e;

drop view analysis.cards_current;
create view analysis.cards_current as
select c.measure, c.card_key, c.event_key, c.version, c.input_hash, c.published_rows, s.status, v.revises_version,
       v.created_at as version_created_at,
       (c.published_rows = 0 and exists (select 1 from analysis.card_versions p where p.measure = c.measure and p.card_key = c.card_key
                                                                              and p.version < c.version and p.published_rows > 0)) as withdrawn
from analysis.measure_cards c
join analysis.outputs o on o.id = c.output_id and o.current
join analysis.event_status s on s.event_key = c.event_key
join analysis.card_versions v on v.measure = c.measure and v.card_key = c.card_key and v.version = c.version;
