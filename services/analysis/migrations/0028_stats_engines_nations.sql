-- Statistics also by engine (the company that built it) and by nation (drivers' nationality).
alter table analysis.stats drop constraint stats_entity_type_check;
alter table analysis.stats add constraint stats_entity_type_check
    check (entity_type in ('driver', 'constructor', 'engine', 'nation'));
