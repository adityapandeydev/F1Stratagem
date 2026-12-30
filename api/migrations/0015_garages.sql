-- My garage of a signed-in member: the driver and the team they picked, and whether the site marks them. Without an account the
-- browser keeps the same. The ids are those of the results; a pick nobody made is null.
create table app.garages (
    user_id        bigint primary key references app.users(id) on delete cascade,
    driver_id      text,
    constructor_id text,
    mark           boolean not null default false,
    updated_at     timestamptz not null default now()
);
