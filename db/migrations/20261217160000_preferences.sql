-- migrate:up

-- A player's game preferences, as lila keeps them (P2-23, P2-25): whether a threefold repetition is claimed
-- for them automatically, and whether takebacks may be proposed in their games. A player with no row has
-- lila's defaults, which the server supplies.
create table preference (
  user_id text primary key references users on delete cascade,
  auto_threefold text not null check (auto_threefold in ('always', 'time', 'never')),
  takeback text not null check (takeback in ('always', 'casual', 'never')),
  updated_at timestamptz not null
);

-- migrate:down

do $$ begin raise exception 'migrations are forward-only; write a new migration instead'; end $$;
