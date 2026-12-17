-- migrate:up

-- Endings the players choose (P2-21 to P2-23): resigning, a draw by agreement, a draw claimed for threefold
-- repetition, and a draw claimed by a player who cannot lose because their opponent can never mate, as
-- lila's draw button allows.
alter table game drop constraint game_termination_check;
alter table game add constraint game_termination_check check (
  termination in (
    'checkmate', 'stalemate', 'insufficientMaterial', 'fiftyMoves', 'fivefoldRepetition',
    'flag', 'abandonment', 'aborted',
    'resign', 'agreement', 'threefoldRepetition', 'insufficientMaterialClaim'
  )
);

-- migrate:down

do $$ begin raise exception 'migrations are forward-only; write a new migration instead'; end $$;
