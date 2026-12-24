-- migrate:up

-- The side to move in the drawn position makes the first move, and half the pool has Black to move, so each
-- draw records it (P3-07, corrected 24 December 2026). The state after one first move is no longer named
-- for White.

alter table pairing_draw add column turn text check (turn in ('white', 'black'));
update pairing_draw
set turn = case when split_part(position.fen, ' ', 2) = 'b' then 'black' else 'white' end
from position where position.id = pairing_draw.position_id;
alter table pairing_draw alter column turn set not null;

alter table pairing drop constraint pairing_state_check, drop constraint pairing_check2;
update pairing set state = 'firstMoved' where state = 'whiteMoved';
alter table pairing
  add constraint pairing_state_check
    check (state in ('revealed', 'firstMoved', 'playing', 'finished', 'aborted')),
  add constraint pairing_first_move_deadline
    check ((state in ('revealed', 'firstMoved')) = (first_move_deadline is not null));

-- migrate:down

-- Forward-only (P0-04): a mistake is fixed by a new migration, so rolling back always fails.
do $$ begin raise exception 'migrations are forward-only; write a new migration instead'; end $$;
