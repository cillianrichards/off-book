-- migrate:up

-- P3-04: the best-move gap can be negative. A search stopped at its node count can leave the second line
-- scored above the first, as 956 of pool v1's 18,216 positions do, typically by 3 centipawns. The pool
-- keeps what the engine reported (decided 22 December 2026), so the check the first migration made goes.
-- No row changes: `position` has none until a pool is loaded.

alter table position drop constraint position_best_move_gap_cp_check;

-- migrate:down

-- Forward-only (P0-04): a mistake is fixed by a new migration, so rolling back always fails.
do $$ begin raise exception 'migrations are forward-only; write a new migration instead'; end $$;
