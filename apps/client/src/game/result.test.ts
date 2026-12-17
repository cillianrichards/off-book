import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { GameView } from '@off-book/protocol';
import { STANDARD_FEN } from '@off-book/rules';

import { resultOf } from './result.ts';

const game = (overrides: Partial<GameView>): GameView => ({
  id: 'abcd1234',
  players: { white: 'alice', black: 'bob' },
  initialFen: STANDARD_FEN,
  fen: STANDARD_FEN,
  moves: [],
  ply: 0,
  turn: 'white',
  status: 'finished',
  clock: { initialSeconds: 600, incrementSeconds: 0, white: 0, black: 0, running: false },
  ...overrides,
});

test('says nothing while the game is being played', () => {
  assert.equal(resultOf(game({ status: 'started' }), 'white'), undefined);
});

test('names every ending as lila does, and who won', () => {
  const cases: [Partial<GameView>, string, string, string][] = [
    [{ result: '1-0', termination: 'checkmate' }, '1-0', 'Checkmate', 'White is victorious'],
    [{ result: '0-1', termination: 'flag' }, '0-1', 'Time out', 'Black is victorious'],
    [{ result: '1/2-1/2', termination: 'flag' }, '½-½', 'Time out', 'Draw'],
    [{ result: '1/2-1/2', termination: 'stalemate' }, '½-½', 'Stalemate', 'Draw'],
    [{ result: '1/2-1/2', termination: 'insufficientMaterial' }, '½-½', 'Insufficient material', 'Draw'],
    [{ result: '1/2-1/2', termination: 'fiftyMoves' }, '½-½', 'Fifty moves without progress', 'Draw'],
    [{ result: '1/2-1/2', termination: 'fivefoldRepetition' }, '½-½', 'Fivefold repetition', 'Draw'],
    [{ result: '1-0', termination: 'abandonment' }, '1-0', 'Black left the game', 'White is victorious'],
    [{ result: '1/2-1/2', termination: 'abandonment' }, '½-½', 'Opponent left the game', 'Draw'],
  ];
  for (const [overrides, score, reason, outcome] of cases) {
    const text = resultOf(game(overrides), 'white');
    assert.deepEqual([text?.score, text?.reason, text?.outcome], [score, reason, outcome], reason);
  }
});

test('says how it went for the player reading it', () => {
  assert.equal(resultOf(game({ result: '1-0', termination: 'checkmate' }), 'white')?.forYou, 'won');
  assert.equal(resultOf(game({ result: '1-0', termination: 'checkmate' }), 'black')?.forYou, 'lost');
  assert.equal(resultOf(game({ result: '1/2-1/2', termination: 'stalemate' }), 'black')?.forYou, 'drew');
});

test('an aborted game has no score and no winner', () => {
  assert.deepEqual(resultOf(game({ status: 'aborted', termination: 'aborted' }), 'white'), {
    score: '',
    reason: 'Game aborted',
    outcome: '',
    forYou: 'aborted',
  });
});
