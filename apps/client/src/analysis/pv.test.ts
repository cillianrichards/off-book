import assert from 'node:assert/strict';
import { test } from 'node:test';

import { STANDARD_FEN } from '@off-book/rules';

import { pvMoves } from './pv.ts';

const BLACK_TO_MOVE = 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N1PN2/PP3PPP/R2QKB1R b KQkq - 1 6';

test('numbers a line from the searched position, as lila writes it', () => {
  const line = pvMoves(BLACK_TO_MOVE, ['d8a5', 'f3d2', 'f8b4']);
  assert.deepEqual(
    line.map(move => `${move.label ?? ''}${move.label === undefined ? '' : ' '}${move.san}`),
    ['6... Qa5', '7. Nd2', 'Bb4'],
  );
  assert.deepEqual(
    pvMoves(STANDARD_FEN, ['e2e4', 'e7e5']).map(move => move.label),
    ['1.', undefined],
  );
});

test('stops at the limit, and at a move that is not legal', () => {
  assert.equal(pvMoves(STANDARD_FEN, ['e2e4', 'e7e5', 'g1f3', 'b8c6'], 2).length, 2);
  assert.deepEqual(
    pvMoves(STANDARD_FEN, ['e2e4', 'e2e4']).map(move => move.san),
    ['e4'],
  );
  assert.equal(pvMoves(STANDARD_FEN, ['e7e8q']).length, 0);
});
