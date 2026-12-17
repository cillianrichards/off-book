import assert from 'node:assert/strict';
import { test } from 'node:test';

import { STANDARD_FEN } from '@off-book/rules';
import type { GameView } from '@off-book/protocol';

import { canAbort, canResign, movesBy } from './controls.ts';
import { roundFromState } from './round.ts';

const BLACK_FIRST = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const CLOCK = { initialSeconds: 600, incrementSeconds: 0, white: 60_000, black: 60_000, running: false };

function round(
  ply: number,
  you: 'white' | 'black' = 'white',
  initialFen = STANDARD_FEN,
  status: GameView['status'] = 'started',
) {
  return roundFromState({
    t: 'state',
    you,
    game: {
      id: 'abcd1234',
      players: { white: 'alice', black: 'bob' },
      initialFen,
      fen: initialFen,
      moves: Array.from({ length: ply }, () => 'x'),
      ply,
      turn: 'white',
      status,
      clock: CLOCK,
    },
    opponent: { connected: true },
  });
}

test('counts each side’s moves from whoever moved first', () => {
  assert.equal(movesBy(round(1), 'white'), 1);
  assert.equal(movesBy(round(1), 'black'), 0);
  assert.equal(movesBy(round(1, 'black', BLACK_FIRST), 'black'), 1);
  assert.equal(movesBy(round(1, 'black', BLACK_FIRST), 'white'), 0);
});

test('abort until the player has moved, then resign once both have, as lila', () => {
  assert.ok(canAbort(round(0)));
  assert.equal(canResign(round(0)), false);
  assert.equal(canAbort(round(1, 'white')), false, 'White has moved');
  assert.ok(canAbort(round(1, 'black')), 'Black has not');
  assert.equal(canResign(round(1, 'white')), false, 'Black may still abort, so nobody resigns yet');
  assert.ok(canResign(round(2)));
  assert.equal(canAbort(round(2, 'black')), false);
  assert.equal(canResign(round(2, 'white', STANDARD_FEN, 'finished')), false);
});
