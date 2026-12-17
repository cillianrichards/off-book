import assert from 'node:assert/strict';
import { test } from 'node:test';

import { STANDARD_FEN } from '@off-book/rules';

import { finalScore, graphHeight, graphPoints } from './graph.ts';
import { mainline, treeFromGame } from './tree.ts';

function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`nothing at ${index}`);
  return item;
}

test('a finished position is scored without a search', () => {
  const mate = ['f3', 'e5', 'g4', 'Qh4#'];
  const nodes = mainline(treeFromGame(STANDARD_FEN, mate));
  assert.deepEqual(finalScore(nth(nodes, 4), STANDARD_FEN, mate), { mate: -1 }, 'Black has mated');
  assert.equal(finalScore(nth(nodes, 3), STANDARD_FEN, mate.slice(0, 3)), undefined);
  // Kg6 leaves Black's king on h8 with no move and not in check.
  const before = '7k/5Q2/5K2/8/8/8/8/8 w - - 0 1';
  const stalemated = mainline(treeFromGame(before, ['Kg6']));
  assert.deepEqual(finalScore(nth(stalemated, 1), before, ['Kg6']), { cp: 0 });
});

test('each move is judged against the position before it, for the side that made it', () => {
  const nodes = mainline(treeFromGame(STANDARD_FEN, ['f3', 'e5', 'g4', 'Qh4#']));
  const points = graphPoints(nodes, [{ cp: 30 }, { cp: 0 }, { cp: -10 }, { mate: -1 }, { mate: -1 }]);
  assert.deepEqual(
    points.map(point => [point.ply, point.mover, point.judgement]),
    [
      [0, undefined, undefined],
      [1, 'white', undefined],
      [2, 'black', undefined],
      [3, 'white', 'blunder'],
      [4, 'black', undefined],
    ],
  );
});

test('a position not yet searched has no score and judges nothing either side of it', () => {
  const nodes = mainline(treeFromGame(STANDARD_FEN, ['e4', 'e5']));
  const points = graphPoints(nodes, [{ cp: 30 }, undefined, { cp: 900 }]);
  assert.equal(points[1]?.score, undefined);
  assert.equal(points[2]?.judgement, undefined);
});

test('the graph runs from White winning at the top to Black winning at the bottom', () => {
  assert.equal(graphHeight({ cp: 0 }), 0.5);
  assert.equal(graphHeight({ mate: 2 }), 0);
  assert.equal(graphHeight({ mate: -2 }), 1);
});
