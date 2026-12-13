-- Rookies: every driver's first season from 1980 against the teammate in the same car, Grand Prix by Grand Prix, and what the
-- typical rookie gains over it. One output as of the latest race. Gaps are % of lap time, plus = the rookie is slower.

-- per driver: the first season with 8 starts or more
create table analysis.rookie_seasons (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    driver_id     text not null,
    season        int not null,
    starts        int not null,
    starts_before int not null,
    -- false: the driver had 8 starts or more before that season, so it is not a rookie season
    rookie        boolean not null
);
create index rookie_seasons_output on analysis.rookie_seasons (output_id);

-- per rookie, Grand Prix and session: the gap to the teammate, and to the average driver (from 1996)
create table analysis.rookie_gaps (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    driver_id     text not null,
    event_key     text not null,
    session       text not null check (session in ('qualifying', 'race')),
    -- the Grand Prix of the driver's career
    number        int not null,
    teammates     text[] not null,
    teammate_pct  double precision not null,
    average_pct   double precision,
    -- why the gap is shown but not counted; null when it counts
    left_out      text check (left_out in ('wet', 'unclear', 'apart'))
);
create index rookie_gaps_output on analysis.rookie_gaps (output_id);

-- per rookie, session and basis: the season's figures (from 8 counted qualifying sessions or 5 races) and the line
create table analysis.rookie_figures (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    driver_id     text not null,
    session       text not null check (session in ('qualifying', 'race')),
    basis         text not null check (basis in ('average', 'teammate')),
    counted       int not null,
    season_pct    double precision not null,
    -- half the 80 % range
    season_range  double precision not null,
    -- the first five Grands Prix and the rest, with half the 80 % range of their difference; null with under 3 gaps in either
    first_pct     double precision,
    rest_pct      double precision,
    change_range  double precision,
    line_from     int not null,
    line          double precision[] not null
);
create index rookie_figures_output on analysis.rookie_figures (output_id);

-- the typical rookie at each Grand Prix: the middle rookie and the middle half
create table analysis.rookie_curves (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    from_1996  boolean not null,
    session    text not null,
    basis      text not null,
    number     int not null,
    rookies    int not null,
    middle_pct double precision not null,
    lo_pct     double precision not null,
    hi_pct     double precision not null
);
create index rookie_curves_output on analysis.rookie_curves (output_id);

-- the same rookies through the season: Grands Prix 1-3, 4-12 and from 13, and the middle rookie's change with its 80 % range
create table analysis.rookie_stages (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    from_1996  boolean not null,
    session    text not null,
    basis      text not null,
    rookies    int not null,
    first_pct  double precision not null,
    middle_pct double precision not null,
    last_pct   double precision not null,
    change_pct double precision not null,
    change_lo  double precision not null,
    change_hi  double precision not null
);
create index rookie_stages_output on analysis.rookie_stages (output_id);

create view analysis.rookie_seasons_current as
select t.* from analysis.rookie_seasons t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.rookie_gaps_current as
select t.* from analysis.rookie_gaps t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.rookie_figures_current as
select t.* from analysis.rookie_figures t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.rookie_curves_current as
select t.* from analysis.rookie_curves t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.rookie_stages_current as
select t.* from analysis.rookie_stages t join analysis.outputs o on o.id = t.output_id where o.current;
