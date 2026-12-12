-- Saved calendars have no real years any more (design §11.3): a season is a year of the calendar (1, 2, 3...) and a race
-- is on a weekend, 1 to 42 (the first of March to the second of December), the same in every year. Every revision is
-- converted, its document and its check: year = season - first_season + 1; weekend = the one whose reference Sunday
-- (1 March, then every 7 days) is nearest to the stored date's day and month. The Sundays of one year all move by the same
-- few days, so the order and the gaps between races stay as they were.
create or replace function pg_temp.weekend(date text) returns int language sql immutable as $$
    select case when substr(date, 6, 2) < '03' then 1
                else least(42, greatest(1, 1 + round((('2026' || substr(date, 5))::date - date '2026-03-01') / 7.0)::int)) end
$$;

create or replace function pg_temp.races(races jsonb) returns jsonb language sql immutable as $$
    select coalesce(jsonb_agg((r - 'date') || jsonb_build_object('weekend', pg_temp.weekend(r->>'date')) order by n), '[]'::jsonb)
    from jsonb_array_elements(races) with ordinality x(r, n)
$$;

create or replace function pg_temp.route(route jsonb) returns jsonb language sql immutable as $$
    select case when jsonb_typeof(route) = 'object' then route || jsonb_build_object('races', pg_temp.races(route->'races')) else route end
$$;

update app.calendar_revisions r set
    document = (r.document - 'first_season') || jsonb_build_object('seasons', (
        select coalesce(jsonb_agg((s - 'season') || jsonb_build_object('year', (s->>'season')::int - f.first + 1,
                                  'races', pg_temp.races(s->'races')) order by n), '[]'::jsonb)
        from jsonb_array_elements(r.document->'seasons') with ordinality x(s, n))),
    check_result = r.check_result || jsonb_build_object('seasons', (
        select coalesce(jsonb_agg((s - 'season') || jsonb_build_object('year', (s->>'season')::int - f.first + 1,
                                  'best', pg_temp.route(s->'best'), 'user', pg_temp.route(s->'user')) order by n), '[]'::jsonb)
        from jsonb_array_elements(r.check_result->'seasons') with ordinality x(s, n)))
from (select calendar_id, revision, (document->>'first_season')::int as first from app.calendar_revisions where document ? 'first_season') f
where f.calendar_id = r.calendar_id and f.revision = r.revision;
