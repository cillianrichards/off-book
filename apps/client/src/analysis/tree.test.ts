import assert from 'node:assert/strict';
import { test } from 'node:test';

import { STANDARD_FEN } from '@off-book/rules';

import {
  addMove,
  destsAt,
  mainline,
  mainlinePath,
  needsPromotion,
  nodeAt,
  step,
  treeFromGame,
  ucisTo,
  validPath,
} from './tree.ts';

// After 1.d4 d5 2.c4 e6 3.Nc3 Nf6 4.Bg5 Nbd7 5.e3 c6 6.Nf3: Black to move, move 6.
const BLACK_TO_MOVE = 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N1PN2/PP3PPP/R2QKB1R b KQkq - 1 6';

test('the game becomes the mainline, from its starting FEN', () => {
  const root = treeFromGame(BLACK_TO_MOVE, ['Qa5', 'Nd2', 'Bb4']);
  assert.equal(root.fen, BLACK_TO_MOVE);
  const nodes = mainline(root);
  assert.deepEqual(
    nodes.map(node => [node.ply, node.san, node.uci]),
    [
      [0, undefined, undefined],
      [1, 'Qa5', 'd8a5'],
      [2, 'Nd2', 'f3d2'],
      [3, 'Bb4', 'f8b4'],
    ],
  );
  assert.ok(nodes.every(node => node.mainline));
  assert.deepEqual(ucisTo(root, mainlinePath(2)), ['d8a5', 'f3d2']);
  assert.equal(nodeAt(root, mainlinePath(3)).san, 'Bb4');
});

test('a move of the player’s own becomes a side line, and the game is left as it was', () => {
  const root = treeFromGame(BLACK_TO_MOVE, ['Qa5', 'Nd2', 'Bb4']);
  const added = addMove(root, mainlinePath(1), 'd1', 'b3');
  assert.ok(added);
  assert.deepEqual(added.path, [0, 1]);
  const side = nodeAt(added.root, added.path);
  assert.equal(side.san, 'Qb3');
  assert.equal(side.mainline, false);
  assert.equal(side.ply, 2);
  assert.deepEqual(
    mainline(added.root).map(node => node.san),
    [undefined, 'Qa5', 'Nd2', 'Bb4'],
  );
  // The line goes on from the side line.
  const further = addMove(added.root, added.path, 'f8', 'b4');
  assert.ok(further);
  assert.deepEqual(further.path, [0, 1, 0]);
  assert.deepEqual(ucisTo(further.root, further.path), ['d8a5', 'd1b3', 'f8b4']);
});

test('playing a move already there follows it instead of adding it again', () => {
  const root = treeFromGame(BLACK_TO_MOVE, ['Qa5', 'Nd2']);
  const followed = addMove(root, [], 'd8', 'a5');
  assert.ok(followed);
  assert.equal(followed.root, root);
  assert.deepEqual(followed.path, [0]);
});

test('an illegal move is refused; a promotion needs its piece', () => {
  const root = treeFromGame(BLACK_TO_MOVE, []);
  assert.equal(addMove(root, [], 'd8', 'd1'), undefined);
  const promoting = treeFromGame('4k3/1P6/8/8/8/8/8/4K3 w - - 0 1', []);
  assert.ok(needsPromotion(promoting, [], 'b7', 'b8'));
  assert.equal(addMove(promoting, [], 'b7', 'b8'), undefined);
  assert.equal(addMove(promoting, [], 'b7', 'b8', 'n')?.root.children[0]?.san, 'b8=N');
});

test('steps back and forth along the line the board is on', () => {
  const root = treeFromGame(STANDARD_FEN, ['e4', 'e5', 'Nf3']);
  const side = addMove(root, [0], 'c7', 'c5');
  assert.ok(side);
  const deeper = addMove(side.root, side.path, 'g1', 'f3');
  assert.ok(deeper);
  const tree = deeper.root;
  assert.deepEqual(step(tree, [0, 1], 'next'), [0, 1, 0]);
  assert.deepEqual(step(tree, [0, 1, 0], 'prev'), [0, 1]);
  assert.deepEqual(step(tree, [0, 1], 'last'), [0, 1, 0], 'the end of the side line, not the game');
  assert.deepEqual(step(tree, [0], 'last'), [0, 0, 0]);
  assert.deepEqual(step(tree, [0, 0, 0], 'next'), [0, 0, 0], 'nothing after the last move');
  assert.deepEqual(step(tree, [0, 0], 'first'), []);
  assert.deepEqual(validPath(tree, [0, 5, 2]), [0]);
});

test('no moves once the game is over', () => {
  const mated = treeFromGame(STANDARD_FEN, ['f3', 'e5', 'g4', 'Qh4#']);
  assert.equal(destsAt(mated, mainlinePath(4)).size, 0);
  assert.ok(nodeAt(mated, mainlinePath(4)).check);
  assert.ok(destsAt(mated, mainlinePath(3)).size > 0);
});
