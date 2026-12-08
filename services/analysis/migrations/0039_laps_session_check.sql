-- The lap table holds qualifying and sprint qualifying laps too.
alter table analysis.laps drop constraint laps_session_check;
alter table analysis.laps add constraint laps_session_check check (session in ('race', 'sprint', 'qualifying', 'sprint_qualifying'));
