-- Teammate head-to-heads: every pair of drivers of one constructor at a race, who was ahead in qualifying and in the race.
create table analysis.teammate_h2h (
    output_id        bigint not null references analysis.outputs(id) on delete cascade,
    event_key        text not null,
    season           int not null,
    round            int not null,
    constructor_id   text not null,
    constructor_name text not null,
    -- the pair, in id order
    driver_a         text not null,
    driver_b         text not null,
    -- qualifying: the qualifying classification, else (no qualifying table for the race) the grid
    quali_basis      text,
    quali_winner     text,
    -- why no qualifying decision: one or both without a position
    quali_reason     text not null default '',
    race_winner      text,
    -- why no race decision: not both classified
    race_reason      text not null default ''
);
create index teammate_h2h_output on analysis.teammate_h2h (output_id);
create view analysis.teammate_h2h_current as
select r.* from analysis.teammate_h2h r join analysis.outputs o on o.id = r.output_id where o.current;
