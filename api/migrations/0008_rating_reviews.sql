-- Ratings reviewed by reason: the owner says why a score does not tell about the driver and the reason has its fixed effect, so the
-- same reason always gives the same rating. Only a custom review carries a score of its own, with its reason in words.
drop table app.rating_overrides;

create table app.rating_reviews (
    event_key  text not null,
    driver_id  text not null,
    category   text not null check (category in ('qualifying', 'race_pace', 'racecraft', 'consistency', 'result',
                                                  'overtaking', 'defending', 'overall')),
    reason     text not null check (reason in ('car_failure', 'stopped_by_others', 'nothing_to_gain', 'own_mistake', 'custom')),
    score      double precision,
    note       text not null default '',
    updated_at timestamptz not null default now(),
    primary key (event_key, driver_id, category),
    check ((reason = 'custom') = (score is not null)),
    check (category <> 'overall' or (reason = 'custom' and score between 0 and 9.9))
);

-- The approvals were of ratings that no longer exist.
delete from app.rating_approvals;

-- What the season pages show, worked out from the race ratings: one value per key, put in place of the one before (no versions).
-- basis = what it was worked out from (rating output, reviews, published races): when that changes, the value is worked out again.
create table app.rating_store (
    key        text primary key,
    basis      text not null,
    value      jsonb not null,
    updated_at timestamptz not null default now()
);

-- Why a driver set no qualifying time, 2018 to 2026 (looked up once; the owner approved the list on 2026-12-14).
insert into app.rating_reviews (event_key, driver_id, category, reason, note) values
    ('2018-05', 'brendon_hartley', 'qualifying', 'own_mistake', 'The car could not be repaired in time after his crash in practice 3.'),
    ('2018-06', 'max_verstappen', 'qualifying', 'own_mistake', 'The car could not be repaired in time after his crash in practice 3.'),
    ('2018-07', 'grosjean', 'qualifying', 'car_failure', 'The power unit failed as he left the garage.'),
    ('2018-10', 'stroll', 'qualifying', 'car_failure', 'He spun off in Q1; the team found the car stalling at the rear wing that day.'),
    ('2019-03', 'albon', 'qualifying', 'own_mistake', 'The car could not be repaired in time after his crash in practice 3.'),
    ('2019-03', 'giovinazzi', 'qualifying', 'car_failure', 'An engine problem on his first run.'),
    ('2019-04', 'raikkonen', 'qualifying', 'car_failure', 'He set a time, but the car was excluded: the front wing failed the deflection test.'),
    ('2019-11', 'vettel', 'qualifying', 'car_failure', 'An intercooler part failed on his first lap.'),
    ('2019-13', 'kubica', 'qualifying', 'car_failure', 'The engine failed on his first lap.'),
    ('2019-15', 'ricciardo', 'qualifying', 'car_failure', 'He set a time, but the car was excluded: the MGU-K went over its power limit.'),
    ('2019-17', 'kubica', 'qualifying', 'own_mistake', 'He crashed at the last corner in Q1.'),
    ('2019-17', 'kevin_magnussen', 'qualifying', 'own_mistake', 'He crashed at the last corner in Q1.'),
    ('2019-20', 'sainz', 'qualifying', 'car_failure', 'An ignition wiring fault on his first lap.'),
    ('2020-02', 'grosjean', 'qualifying', 'car_failure', 'A water pump failed on his first lap.'),
    ('2021-02', 'tsunoda', 'qualifying', 'own_mistake', 'He crashed on his first lap in Q1.'),
    ('2021-05', 'mick_schumacher', 'qualifying', 'own_mistake', 'The car could not be repaired in time after his crash in practice 3.'),
    ('2021-06', 'giovinazzi', 'qualifying', 'own_mistake', 'He hit the wall in Q1.'),
    ('2021-07', 'stroll', 'qualifying', 'car_failure', 'His lap was deleted for track limits, and a red flag stopped his last try.'),
    ('2021-07', 'tsunoda', 'qualifying', 'own_mistake', 'He crashed on his first lap in Q1.'),
    ('2021-11', 'mick_schumacher', 'qualifying', 'own_mistake', 'The car could not be repaired in time after his crash in practice 3.'),
    ('2022-03', 'stroll', 'qualifying', 'own_mistake', 'A collision in Q1 for which he was penalised.'),
    ('2022-04', 'albon', 'qualifying', 'car_failure', 'The brakes caught fire after a wrong setting by the team.'),
    ('2022-05', 'ocon', 'qualifying', 'own_mistake', 'The car could not be repaired in time after his crash in practice 3.'),
    ('2023-03', 'perez', 'qualifying', 'car_failure', 'He went off in Q1 with a brake problem from practice 3.'),
    ('2023-22', 'sargeant', 'qualifying', 'own_mistake', 'Both his laps were deleted for track limits.'),
    ('2024-02', 'zhou', 'qualifying', 'own_mistake', 'Out too late for a lap after his crash in practice 3.'),
    ('2024-07', 'sargeant', 'qualifying', 'own_mistake', 'All his laps were deleted for track limits.'),
    ('2024-15', 'sargeant', 'qualifying', 'own_mistake', 'The car could not be repaired in time after his crash in practice 3.'),
    ('2025-01', 'bearman', 'qualifying', 'car_failure', 'The gearbox failed on his first lap.'),
    ('2025-07', 'tsunoda', 'qualifying', 'own_mistake', 'He crashed in Q1.'),
    ('2025-15', 'stroll', 'qualifying', 'own_mistake', 'He crashed in Q1.'),
    ('2025-17', 'ocon', 'qualifying', 'car_failure', 'He set a time, but the car was excluded: the rear wing flexed too much.'),
    ('2025-18', 'albon', 'qualifying', 'car_failure', 'He set a time, but the car was excluded: the rear wing opened too far.'),
    ('2025-18', 'sainz', 'qualifying', 'car_failure', 'He set a time, but the car was excluded: the rear wing opened too far.'),
    ('2025-19', 'hadjar', 'qualifying', 'own_mistake', 'He crashed in Q1.'),
    ('2026-01', 'sainz', 'qualifying', 'car_failure', 'The energy recovery system could not be repaired in time.'),
    ('2026-01', 'stroll', 'qualifying', 'car_failure', 'The engine could not be repaired in time.'),
    ('2026-01', 'max_verstappen', 'qualifying', 'car_failure', 'The car''s software locked the rear wheels on his first lap and he crashed.'),
    ('2026-14', 'bearman', 'qualifying', 'own_mistake', 'The car could not be repaired in time after his crash in practice 3.'),
    ('2026-17', 'hadjar', 'qualifying', 'car_failure', 'The car broke down on his first lap.');
