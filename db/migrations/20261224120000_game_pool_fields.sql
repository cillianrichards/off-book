-- migrate:up

-- P3-13: a game from the pool records its position, the pool version, each player's band and its pairing,
-- so any rating can be recomputed from the game. Games from any other FEN have none of these.

alter table position add constraint position_id_pool_version unique (id, pool_version);

alter table game
  add column position_id bigint,
  add column pool_version integer,
  add column white_band text check (white_band in ('balanced', 'better', 'worse')),
  add column black_band text check (black_band in ('balanced', 'better', 'worse')),
  -- Not unique: a redraw makes another game in the same pairing.
  add column pairing_id text references pairing,
  -- The position is one of that pool version's.
  add constraint game_position foreign key (position_id, pool_version)
    references position (id, pool_version),
  -- All of them or none.
  add constraint game_pool_fields check (
    num_nulls(position_id, pool_version, white_band, black_band, pairing_id) in (0, 5)
  ),
  -- Balanced meets Balanced, and Better meets Worse.
  add constraint game_bands check (
    (white_band = 'balanced' and black_band = 'balanced')
    or (white_band = 'better' and black_band = 'worse')
    or (white_band = 'worse' and black_band = 'better')
  );

create index game_pairing on game (pairing_id) where pairing_id is not null;

-- migrate:down

-- Forward-only (P0-04): a mistake is fixed by a new migration, so rolling back always fails.
do $$ begin raise exception 'migrations are forward-only; write a new migration instead'; end $$;
