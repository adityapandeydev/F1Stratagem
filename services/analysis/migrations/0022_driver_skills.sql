-- Driver skills as known before every weekend, one output per season: for every driver entered in the race, the race and the
-- qualifying skill fitted on the teammate comparisons available before the weekend (percent of lap time, lower = quicker),
-- the wet adjustment, their uncertainties, and how many teammate comparisons the driver had.
create table analysis.driver_skills (
    output_id              bigint not null references analysis.outputs(id) on delete cascade,
    event_key              text not null,
    season                 int not null,
    driver_id              text not null,
    kind                   text not null check (kind in ('race', 'qualifying')),
    seen                   boolean not null,
    comparisons            int not null,
    skill_pct              double precision not null,
    skill_sd_pct           double precision not null,
    wet_adjustment_pct     double precision,
    wet_adjustment_sd_pct  double precision
);
create index driver_skills_output on analysis.driver_skills (output_id);
create index driver_skills_driver on analysis.driver_skills (driver_id, event_key);
create view analysis.driver_skills_current as
select r.* from analysis.driver_skills r join analysis.outputs o on o.id = r.output_id where o.current;
