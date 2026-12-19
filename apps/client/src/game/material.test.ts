import assert from 'node:assert/strict';
import { test } from 'node:test';

import { STANDARD_FEN } from '@off-book/rules';

import { materialOf } from './material.ts';

test('level material shows nothing', () => {
  assert.deepEqual(materialOf(STANDARD_FEN), { extra: { white: [], black: [] }, score: 0 });
});

test('White up a bishop and down a pawn: a bishop by White, a pawn by Black, and +2 to White', () => {
  // The standard position without Black's dark-squared bishop and White's e-pawn.
  const material = materialOf('rnbqk1nr/pppppppp/8/8/8/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1');
  assert.deepEqual(material, { extra: { white: ['bishop'], black: ['pawn'] }, score: 2 });
});

test('pieces are listed in lila’s order, as many times as there are extra', () => {
  // White is without three pawns and a bishop.
  const material = materialOf('rnbqkbnr/pppppppp/8/8/8/8/3PPPPP/RN1QKBNR b KQkq - 0 1');
  assert.deepEqual(material.extra.black, ['bishop', 'pawn', 'pawn', 'pawn']);
  assert.equal(material.score, -6);
});
