// P3-08: one test per row of the architecture doc's table, the rules it relies on, and properties checked
// over every sequence of events a pairing can accept.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { Draw, Pairing } from './store.ts';
import { ABORT_LIMIT, type Context, type PairingEvent, startPairing, transition } from './transition.ts';

const at = (now: number, aborts: Record<string, number> = {}): Context => ({
  now,
  firstMoveMs: 30_000,
  consecutiveAborts: new Map(Object.entries(aborts)),
});
const FIRST: Draw = { positionId: '1', whiteId: 'alice', turn: 'white' };
const SECOND: Draw = { positionId: '2', whiteId: 'bob', turn: 'white' };
const THIRD: Draw = { positionId: '3', whiteId: 'alice', turn: 'white' };
const BOTH = ['alice', 'bob'];

const NEW = {
  id: 'pairing1',
  players: [
    { userId: 'alice', band: 'balanced' },
    { userId: 'bob', band: 'balanced' },
  ],
  clock: { initialSeconds: 600, incrementSeconds: 0 },
  draw: FIRST,
} as const;
const revealed = startPairing(NEW, at(0)).pairing;

const move = (userId: string, draw = 1): PairingEvent => ({ type: 'firstMove', userId, draw });
const abort = (userId: string, draw = 1, next = SECOND): PairingEvent => ({
  type: 'abort',
  userId,
  draw,
  next,
});
const timeout: PairingEvent = { type: 'firstMoveTimeout' };
const finished: PairingEvent = { type: 'gameFinished' };
const outage: PairingEvent = { type: 'gameAborted' };

const apply = (pairing: Pairing, event: PairingEvent, context = at(1000)) => {
  const result = transition(pairing, event, context);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  return result;
};
const refusal = (pairing: Pairing, event: PairingEvent, context = at(1000)) => {
  const result = transition(pairing, event, context);
  return result.ok ? undefined : result.reason;
};

const firstMoved = apply(revealed, move('alice')).pairing;
const playing = apply(firstMoved, move('bob')).pairing;

const countedAbort = (userId: string, draw = FIRST) => [
  { type: 'abortGame', draw },
  { type: 'countAbort', userId },
  { type: 'returnToLobby', userIds: BOTH },
];
const redraw = [
  { type: 'abortGame', draw: FIRST },
  { type: 'startGame', draw: SECOND },
];
/** A pairing in which `userId` has already used their redraw, on the second position, where Bob is White. */
const afterRedrawBy = (userId: string) => apply(revealed, abort(userId)).pairing;

describe('each row of the table', () => {
  test('Seeking to revealed: the game starts and White’s timer runs', () => {
    const started = startPairing(NEW, at(500));
    assert.equal(started.pairing.state, 'revealed');
    assert.deepEqual(started.pairing.draws, [FIRST]);
    assert.equal(started.pairing.firstMoveDeadline, 30_500);
    assert.deepEqual(started.effects, [{ type: 'startGame', draw: FIRST }]);
  });

  for (const userId of BOTH) {
    test(`revealed, ${userId} aborts with a redraw unused: a new position, not counted`, () => {
      const result = apply(revealed, abort(userId), at(4000));
      assert.equal(result.pairing.state, 'revealed');
      assert.deepEqual(result.pairing.draws, [FIRST, SECOND]);
      assert.equal(result.pairing.firstMoveDeadline, 34_000);
      assert.deepEqual(
        result.pairing.players.map(player => player.redrawUsed),
        BOTH.map(id => id === userId),
      );
      assert.deepEqual(result.effects, redraw);
    });

    test(`revealed, ${userId} aborts with the redraw used: aborted and counted`, () => {
      const result = apply(afterRedrawBy(userId), abort(userId, 2, THIRD));
      assert.equal(result.pairing.state, 'aborted');
      assert.deepEqual(result.effects, countedAbort(userId, SECOND));
    });
  }

  test('revealed, White’s timer expires: aborted and counted against White', () => {
    const result = apply(revealed, timeout, at(30_000));
    assert.equal(result.pairing.state, 'aborted');
    assert.deepEqual(result.effects, countedAbort('alice'));
  });

  test('revealed, White moves: Black’s timer starts', () => {
    const result = apply(revealed, move('alice'), at(5000));
    assert.equal(result.pairing.state, 'firstMoved');
    assert.equal(result.pairing.firstMoveDeadline, 35_000);
    assert.deepEqual(result.effects, []);
  });

  test('White has moved, Black aborts with a redraw unused: a new position', () => {
    const result = apply(firstMoved, abort('bob'));
    assert.equal(result.pairing.state, 'revealed');
    assert.deepEqual(result.effects, redraw);
  });

  test('White has moved, Black aborts with the redraw used: aborted and counted', () => {
    // Alice is White on the third position, so it is Bob, his redraw used, who aborts after her move.
    const third = apply(afterRedrawBy('bob'), abort('alice', 2, THIRD)).pairing;
    const result = apply(apply(third, move('alice', 3)).pairing, abort('bob', 3));
    assert.equal(result.pairing.state, 'aborted');
    assert.deepEqual(result.effects, countedAbort('bob', THIRD));
  });

  test('White has moved, Black’s timer expires: aborted and counted against Black', () => {
    const result = apply(firstMoved, timeout, at(31_000));
    assert.equal(result.pairing.state, 'aborted');
    assert.deepEqual(result.effects, countedAbort('bob'));
  });

  test('White has moved, Black moves: both clocks start', () => {
    const result = apply(firstMoved, move('bob'));
    assert.equal(result.pairing.state, 'playing');
    assert.equal(result.pairing.firstMoveDeadline, null);
    assert.deepEqual(result.effects, [{ type: 'startClocks' }]);
  });

  test('playing, the game ends: finished, both counters reset, back to the lobby', () => {
    const result = apply(playing, finished);
    assert.equal(result.pairing.state, 'finished');
    assert.deepEqual(result.effects, [
      { type: 'resetAborts', userIds: BOTH },
      { type: 'returnToLobby', userIds: BOTH },
    ]);
  });

  test('playing, an outage aborts the game: nobody is charged and no counter resets', () => {
    const result = apply(playing, outage);
    assert.equal(result.pairing.state, 'aborted');
    assert.deepEqual(result.effects, [{ type: 'returnToLobby', userIds: BOTH }]);
  });

  // The last two rows, Aborted and Finished back to Seeking, are the returnToLobby effect above.
  test('an ended pairing accepts nothing', () => {
    const over: readonly Pairing[] = [apply(playing, finished).pairing, apply(playing, outage).pairing];
    const events: readonly PairingEvent[] = [move('alice'), abort('bob'), timeout, finished, outage];
    for (const pairing of over)
      for (const event of events) assert.equal(refusal(pairing, event), 'notAllowed');
  });
});

describe('the rules the table relies on', () => {
  test('at the limit, the redraw still works and a counted abort does not', () => {
    const context = at(1000, { alice: ABORT_LIMIT });
    const redrawn = apply(revealed, abort('alice'), context).pairing;
    assert.equal(refusal(redrawn, abort('alice', 2, THIRD), context), 'abortLimit');
  });

  test('the timeout does not apply before the deadline, and nothing else after it', () => {
    assert.equal(refusal(revealed, timeout, at(29_999)), 'tooEarly');
    assert.equal(refusal(revealed, move('alice'), at(30_000)), 'tooLate');
    assert.equal(refusal(revealed, abort('bob'), at(30_000)), 'tooLate');
  });

  test('an intent about a redrawn position does not touch the new one', () => {
    const redrawn = afterRedrawBy('alice');
    assert.equal(refusal(redrawn, abort('bob', 1, THIRD)), 'staleDraw');
    assert.equal(refusal(redrawn, move('bob', 1)), 'staleDraw');
  });

  test('refuses moving out of turn, aborting after moving, strangers and repeats', () => {
    assert.equal(refusal(revealed, move('bob')), 'notAllowed');
    assert.equal(refusal(firstMoved, abort('alice')), 'notAllowed');
    assert.equal(refusal(revealed, abort('carol')), 'notAllowed');
    assert.equal(refusal(revealed, abort('alice', 1, FIRST)), 'positionAlreadyDrawn');
    assert.equal(refusal(revealed, finished), 'notAllowed');
    assert.equal(refusal(firstMoved, outage), 'notAllowed');
    assert.equal(refusal(playing, abort('alice')), 'notAllowed');
  });
});

/** Every event worth sending a pairing: each player, each intent, current and stale, on time and late. */
function everyStep(pairing: Pairing): { event: PairingEvent; now: number }[] {
  const draw = pairing.draws.length;
  const next = {
    positionId: String(draw + 1),
    whiteId: draw % 2 === 0 ? 'alice' : 'bob',
    turn: draw % 2 === 0 ? 'white' : 'black',
  } as const;
  const flipped = { ...next, turn: next.turn === 'white' ? 'black' : 'white' } as const;
  const intents = BOTH.flatMap(userId =>
    [draw, draw - 1].flatMap(number => [
      move(userId, number),
      abort(userId, number, next),
      abort(userId, number, flipped),
    ]),
  );
  const deadline = pairing.firstMoveDeadline ?? 1000;
  return [...intents, timeout, finished, outage].flatMap(event =>
    [deadline - 1, deadline].map(now => ({ event, now })),
  );
}

const ended = (pairing: Pairing) => pairing.state === 'finished' || pairing.state === 'aborted';

describe('over every sequence of events', () => {
  const counts = [0, ABORT_LIMIT - 1, ABORT_LIMIT];
  for (const alice of counts)
    for (const bob of counts) {
      test(`from abort counts of ${alice} and ${bob}`, () => {
        const before: Record<string, number> = { alice, bob };
        let endings = 0;
        const visit = (pairing: Pairing, counted: readonly string[]) => {
          assert.ok(pairing.draws.length <= 3, 'more than three positions');
          // One redraw marked for each position after the first, and never a count for a redraw.
          assert.equal(pairing.players.filter(player => player.redrawUsed).length, pairing.draws.length - 1);
          assert.ok(counted.length <= (pairing.state === 'aborted' ? 1 : 0), 'counted before the end');
          if (ended(pairing)) {
            endings++;
            return;
          }
          let accepted = 0;
          for (const { event, now } of everyStep(pairing)) {
            const result = transition(pairing, event, at(now, before));
            if (!result.ok) continue;
            accepted++;
            const charged = result.effects.flatMap(effect =>
              effect.type === 'countAbort' ? [effect.userId] : [],
            );
            for (const userId of charged) {
              // A player at the limit is only ever charged by letting their timer run out.
              if (event.type === 'abort') assert.ok((before[userId] ?? 0) < ABORT_LIMIT);
            }
            if (result.pairing.draws.length > pairing.draws.length) assert.deepEqual(charged, []);
            visit(result.pairing, [...counted, ...charged]);
          }
          assert.ok(accepted > 0, `stuck in ${pairing.state}`);
        };
        // Every accepted event moves the pairing on, so this returning at all shows that every pairing ends.
        visit(revealed, []);
        assert.ok(endings > 0);
      });
    }
});

describe('a position with Black to move', () => {
  const blackToMove = startPairing({ ...NEW, draw: { ...FIRST, turn: 'black' } }, at(0)).pairing;

  test('gives Black, here Bob, the first timer, and White the second', () => {
    assert.equal(refusal(blackToMove, move('alice')), 'notAllowed');
    assert.deepEqual(
      apply(blackToMove, timeout, at(30_000)).effects,
      countedAbort('bob', blackToMove.draws[0]),
    );
    const moved = apply(blackToMove, move('bob'), at(5000)).pairing;
    assert.equal(moved.firstMoveDeadline, 35_000);
    // Bob has moved, so only Alice may abort or be timed out.
    assert.equal(refusal(moved, abort('bob')), 'notAllowed');
    assert.equal(apply(moved, abort('alice')).pairing.state, 'revealed');
    assert.deepEqual(apply(moved, move('alice')).effects, [{ type: 'startClocks' }]);
  });
});

test('a game that could not be made ends the pairing without charging anyone (P3-17)', () => {
  const result = apply(revealed, { type: 'gameFailed' });
  assert.equal(result.pairing.state, 'aborted');
  assert.deepEqual(result.effects, [{ type: 'returnToLobby', userIds: BOTH }]);
  assert.equal(refusal(result.pairing, { type: 'gameFailed' }), 'notAllowed');
});
