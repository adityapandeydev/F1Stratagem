-- Qualifying and sprint qualifying laps join the lap table, each with its part of qualifying (Q1-Q3, SQ1-SQ3).
alter table analysis.laps add column segment text;
drop view analysis.laps_current;
create view analysis.laps_current as
select l.* from analysis.laps l join analysis.outputs o on o.id = l.output_id where o.current;
