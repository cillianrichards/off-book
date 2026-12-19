import assert from 'node:assert/strict';
import { test } from 'node:test';

import { STANDARD_FEN } from '@off-book/rules';

import { bestMoveShapes } from './arrows.ts';
import type { Eval } from './uci.ts';

const BLACK_TO_MOVE = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

function evaluation(fen: string, lines: [number, string][]): Eval {
  return { fen, depth: 20, nodes: 1, lines: lines.map(([cp, move]) => ({ cp, moves: [move], depth: 20 })) };
}

test('the best move is a pale blue arrow, as on Lichess', () => {
  assert.deepEqual(bestMoveShapes(evaluation(STANDARD_FEN, [[30, 'e2e4']])), [
    { orig: 'e2', dest: 'e4', brush: 'paleBlue' },
  ]);
  assert.deepEqual(bestMoveShapes(undefined), []);
});

test('other lines are grey and thinner the worse they are, and left out when well behind', () => {
  const shapes = bestMoveShapes(
    evaluation(STANDARD_FEN, [
      [30, 'e2e4'],
      [30, 'd2d4'],
      [10, 'g1f3'],
      [-200, 'g2g4'],
    ]),
  );
  assert.deepEqual(
    shapes.map(shape => [shape.orig, shape.brush, shape.modifiers?.lineWidth]),
    [
      ['e2', 'paleBlue', undefined],
      ['d2', 'paleGrey', 12],
      ['g1', 'paleGrey', 11],
    ],
  );
});

test('for Black to move, lines are judged from Black’s side', () => {
  // White's eval: -30 is best for Black, and +600 is far worse for Black.
  const shapes = bestMoveShapes(
    evaluation(BLACK_TO_MOVE, [
      [-30, 'c7c5'],
      [-25, 'e7e5'],
      [600, 'g7g5'],
    ]),
  );
  assert.deepEqual(
    shapes.map(shape => shape.orig),
    ['c7', 'e7'],
  );
});

test('a promotion shows the piece it makes', () => {
  const shapes = bestMoveShapes(evaluation('4k3/1P6/8/8/8/8/8/4K3 w - - 0 1', [[900, 'b7b8q']]));
  assert.deepEqual(shapes[1], {
    orig: 'b8',
    brush: 'green',
    piece: { role: 'queen', color: 'white', scale: 0.8 },
  });
});
