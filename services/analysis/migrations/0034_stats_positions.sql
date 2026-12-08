-- Statistics: top-10 finishes and position sums (finish, grid, qualifying, places gained) for averages over any range of
-- events, and the worst classified finish.
alter table analysis.stats
    add column top10s int not null default 0,
    add column finish_sum bigint not null default 0, add column finish_n int not null default 0,
    add column grid_sum bigint not null default 0, add column grid_n int not null default 0,
    add column quali_sum bigint not null default 0, add column quali_n int not null default 0,
    add column gained_sum bigint not null default 0, add column gained_n int not null default 0,
    add column worst_finish int;
create or replace view analysis.stats_current as
select s.* from analysis.stats s join analysis.outputs o on o.id = s.output_id where o.current;
