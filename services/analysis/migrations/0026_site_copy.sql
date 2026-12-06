-- What the site's analysis section serves (config/catalog.json) and its reader-facing wording (config/wording.json),
-- published with the data so the API serves them from the database.
create table analysis.site_copy (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    catalog jsonb not null,
    wording jsonb not null
);
create index site_copy_output on analysis.site_copy (output_id);
create view analysis.site_copy_current as
select r.* from analysis.site_copy r join analysis.outputs o on o.id = r.output_id where o.current;
