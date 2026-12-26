-- What the sessions of the weekend on the timing feed ended with, or stand at (package live): the first three, the laps and the
-- weather of each. One row; the next weekend replaces it.
create table ops.live_weekend (
    one         boolean primary key default true check (one),
    document    jsonb not null,
    updated_at  timestamptz not null default now()
);
