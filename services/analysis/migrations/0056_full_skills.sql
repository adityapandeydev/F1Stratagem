-- Driver skills from every teammate comparison (the full-data fit, as of the latest race): per kind (race, qualifying) the
-- fit's header, every parameter (a driver-season skill or a driver's wet adjustment, % of lap time, lower = quicker), its
-- row of the joint posterior covariance (in idx order, so the gap of any two parameters has its variance), and the teammate
-- pairs behind the fit (the chain that links any two drivers).
create table analysis.full_skill_fits (
    output_id    bigint not null references analysis.outputs(id) on delete cascade,
    kind         text not null check (kind in ('race', 'qualifying')),
    as_of_event  text not null,
    settings     text not null,
    observations int not null,
    params       int not null
);
create index full_skill_fits_output on analysis.full_skill_fits (output_id);
create view analysis.full_skill_fits_current as
select t.* from analysis.full_skill_fits t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.full_skills (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    kind        text not null,
    idx         int not null,
    param       text not null check (param in ('skill', 'wet')),
    driver_id   text not null,
    season      int,
    exp_bin     smallint,
    comparisons int not null,
    mean_pct    double precision not null,
    sd_pct      double precision not null
);
create index full_skills_output on analysis.full_skills (output_id, kind, driver_id);
create view analysis.full_skills_current as
select t.* from analysis.full_skills t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.full_skill_cov (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    kind      text not null,
    idx       int not null,
    cov       double precision[] not null
);
create index full_skill_cov_output on analysis.full_skill_cov (output_id, kind, idx);
create view analysis.full_skill_cov_current as
select t.* from analysis.full_skill_cov t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.full_skill_links (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    kind        text not null,
    season      int not null,
    driver_a    text not null,
    driver_b    text not null,
    comparisons int not null,
    wet         int not null
);
create index full_skill_links_output on analysis.full_skill_links (output_id, kind);
create view analysis.full_skill_links_current as
select t.* from analysis.full_skill_links t join analysis.outputs o on o.id = t.output_id where o.current;
