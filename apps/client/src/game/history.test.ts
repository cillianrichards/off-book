import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { GameView } from '@off-book/protocol';

import {
  afterMessage,
  goTo,
  type History,
  isLookingBack,
  LIVE,
  showsYourMove,
  step,
  stepForKey,
  viewedPly,
} from './history.ts';
import { applyMessage, playMove, positionAt, roundFromState } from './round.ts';

// After 1.d4 d5 2.c4 e6 3.Nc3 Nf6 4.Bg5 Nbd7 5.e3 c6 6.Nf3: Black to move, move 6.
const BLACK_TO_MOVE = 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N1PN2/PP3PPP/R2QKB1R b KQkq - 1 6';
const AFTER_ND2 = 'r1b1kb1r/pp1n1ppp/2p1pn2/q2p2B1/2PP4/2N1P3/PP1N1PPP/R2QKB1R b KQkq - 3 7';
const CLOCK = { initialSeconds: 600, incrementSeconds: 0, white: 60_000, black: 60_000, running: true };

function round(moves: string[], you: 'white' | 'black' = 'black', status: GameView['status'] = 'started') {
  return roundFromState({
    t: 'state',
    you,
    game: {
      id: 'abcd1234',
      players: { white: 'alice', black: 'bob' },
      initialFen: BLACK_TO_MOVE,
      fen: BLACK_TO_MOVE,
      moves,
      ply: moves.length,
      turn: moves.length % 2 === 0 ? 'black' : 'white',
      status,
      clock: CLOCK,
    },
    opponent: { connected: true },
  });
}

test('arrow keys step as in lila: left and right one move, up to the start, down to the latest', () => {
  assert.equal(stepForKey('ArrowLeft'), 'prev');
  assert.equal(stepForKey('ArrowRight'), 'next');
  assert.equal(stepForKey('ArrowUp'), 'first');
  assert.equal(stepForKey('ArrowDown'), 'last');
  assert.equal(stepForKey('a'), undefined);
});

test('steps back to the starting position and forward to the live one', () => {
  const game = round(['Qa5', 'Nd2', 'Bb4']);
  let history: History = LIVE;
  assert.equal(viewedPly(history, game), 3);
  history = step(history, game, 'prev');
  assert.deepEqual(history, { ply: 2, yourMove: false });
  assert.ok(isLookingBack(history, game));
  history = step(history, game, 'first');
  assert.equal(viewedPly(history, game), 0);
  // Nothing before the start.
  assert.deepEqual(step(history, game, 'prev'), { ply: 0, yourMove: false });
  history = step(history, game, 'next');
  assert.equal(viewedPly(history, game), 1);
  assert.deepEqual(step(history, game, 'last'), LIVE);
  assert.deepEqual(step(step(history, game, 'next'), game, 'next'), LIVE);
  // Nothing after the latest move either.
  assert.deepEqual(step(LIVE, game, 'next'), LIVE);
});

test('choosing a move in the list goes to the position after it; the latest is live', () => {
  const game = round(['Qa5', 'Nd2', 'Bb4']);
  assert.deepEqual(goTo(game, 1), { ply: 1, yourMove: false });
  assert.deepEqual(goTo(game, 3), LIVE);
  assert.deepEqual(goTo(game, 9), LIVE);
  assert.deepEqual(goTo(game, -2), { ply: 0, yourMove: false });
});

test('an earlier position is only for looking at', () => {
  const game = round(['Qa5', 'Nd2']);
  const start = positionAt(game, 0);
  assert.equal(start.fen, BLACK_TO_MOVE);
  assert.equal(start.playing, false);
  assert.equal(start.dests.size, 0);
  assert.equal(start.lastMove, undefined);
  const afterQa5 = positionAt(game, 1);
  assert.deepEqual(afterQa5.lastMove, ['d8', 'a5']);
  assert.deepEqual(afterQa5.moves, ['Qa5']);
  // The latest ply is the live position, which Black may move from.
  const live = positionAt(game, 2);
  assert.equal(live.playing, true);
  assert.ok(live.dests.size > 0);
});

test('the board stays put when the opponent moves, and a "Your move" pop-up appears', () => {
  const before = round(['Qa5']);
  const looking = step(LIVE, before, 'first');
  const { round: after } = applyMessage(before, {
    t: 'move',
    ply: 1,
    san: 'Nd2',
    uci: 'f3d2',
    fen: AFTER_ND2,
    clock: { white: 59_000, black: 60_000, running: true },
  });
  const history = afterMessage(looking, before, after);
  assert.deepEqual(history, { ply: 0, yourMove: true });
  assert.equal(viewedPly(history, after), 0);
  assert.ok(showsYourMove(history, after));
  // Stepping about keeps it; reaching the live position clears it.
  assert.ok(showsYourMove(step(history, after, 'next'), after));
  assert.deepEqual(step(history, after, 'last'), LIVE);
  assert.equal(showsYourMove(LIVE, after), false);
});

test('no pop-up when following the live position, or when the move was the player’s own', () => {
  const before = round(['Qa5']);
  const { round: after } = applyMessage(before, {
    t: 'move',
    ply: 1,
    san: 'Nd2',
    uci: 'f3d2',
    fen: AFTER_ND2,
    clock: { white: 59_000, black: 60_000, running: true },
  });
  assert.deepEqual(afterMessage(LIVE, before, after), LIVE);

  // Black moves, then looks back before the server confirms it.
  const mine = playMove(round([]), 'd8', 'a5');
  assert.ok(mine !== undefined);
  const looking = step(LIVE, mine.round, 'prev');
  assert.deepEqual(looking, { ply: 0, yourMove: false });
  const { round: confirmed } = applyMessage(mine.round, {
    t: 'move',
    ply: 0,
    san: 'Qa5',
    uci: 'd8a5',
    fen: 'r1b1kb1r/pp1n1ppp/2p1pn2/q2p2B1/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQkq - 2 7',
    clock: { white: 60_000, black: 59_000, running: true },
  });
  assert.deepEqual(afterMessage(looking, mine.round, confirmed), looking);
  assert.equal(showsYourMove(looking, confirmed), false);
});

test('no pop-up once the game is over: looking back is what a finished game is for', () => {
  const finished = round(['Qa5', 'Nd2'], 'black', 'finished');
  assert.equal(showsYourMove({ ply: 0, yourMove: true }, finished), false);
});

test('a position that no longer exists after a resync falls back to the live one', () => {
  const longer = round(['Qa5', 'Nd2', 'Bb4']);
  const shorter = round(['Qa5']);
  assert.deepEqual(afterMessage({ ply: 2, yourMove: false }, longer, shorter), LIVE);
});
