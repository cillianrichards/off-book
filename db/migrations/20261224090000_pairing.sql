-- migrate:up

-- P3-06: a pairing is two players and up to three positions, the original and one redraw each (settles D-03).
-- Saved at every transition, so a restarted server resumes it. The count of each player's consecutive aborts
-- is already on `users`.

create table pairing (
  -- Eight letters and digits, as game ids are.
  id text primary key check (id ~ '^[0-9A-Za-z]{8}$'),
  -- "First" and "second" say nothing about colour, which can change with each position drawn.
  first_id text not null references users,
  second_id text not null references users check (second_id <> first_id),
  first_band text not null check (first_band in ('balanced', 'better', 'worse')),
  second_band text not null check (second_band in ('balanced', 'better', 'worse')),
  -- Every game of the pairing is played at this time control, within the game table's limits.
  clock_initial_seconds integer not null check (clock_initial_seconds between 1 and 10800),
  clock_increment_seconds integer not null check (clock_increment_seconds between 0 and 180),
  first_redraw_used boolean not null default false,
  second_redraw_used boolean not null default false,
  state text not null check (state in ('revealed', 'whiteMoved', 'playing', 'finished', 'aborted')),
  -- When the player to make their first move runs out of time: White when revealed, Black once White moved.
  first_move_deadline timestamptz,
  created_at timestamptz not null,
  -- Balanced meets Balanced, and Better meets Worse.
  check (
    (first_band = 'balanced' and second_band = 'balanced')
    or (first_band = 'better' and second_band = 'worse')
    or (first_band = 'worse' and second_band = 'better')
  ),
  check ((state in ('revealed', 'whiteMoved')) = (first_move_deadline is not null))
);

-- The server reloads every unfinished pairing when it starts.
create index pairing_live on pairing (created_at) where state not in ('finished', 'aborted');

create table pairing_draw (
  pairing_id text not null references pairing on delete cascade,
  -- 1 for the original position, then one for each redraw.
  number smallint not null check (number between 1 and 3),
  position_id bigint not null references position,
  -- Who has White in this position; the other player of the pairing has Black.
  white_id text not null references users,
  primary key (pairing_id, number),
  -- A redraw never returns a position already drawn in the pairing (decided 24 December 2026).
  unique (pairing_id, position_id)
);

-- migrate:down

-- Forward-only (P0-04): a mistake is fixed by a new migration, so rolling back always fails.
do $$ begin raise exception 'migrations are forward-only; write a new migration instead'; end $$;
