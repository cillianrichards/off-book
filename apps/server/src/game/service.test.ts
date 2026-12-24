import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { Preferences } from '@off-book/protocol';
import { STANDARD_FEN } from '@off-book/rules';

import { Bus } from '../bus.ts';
import { silentLog } from '../log.ts';
import { FakeSocket } from '../testing/fake-socket.ts';
import { FakeTime } from '../testing/fake-time.ts';
import { MemoryGameStore } from '../testing/memory-store.ts';
import { type GameEvent, GameService, type ServerMessage } from './index.ts';

// Time stands still in these tests, so neither clock moves.
const FULL_CLOCKS = { white: 60_000, black: 60_000, running: false };

interface Table {
  readonly service: GameService;
  readonly store: MemoryGameStore;
  /** Every event published, in order. */
  readonly events: GameEvent[];
  readonly time: FakeTime;
  readonly id: string;
  readonly white: FakeSocket;
  readonly black: FakeSocket;
  /** Sends a message as a player, and waits for the service to finish any save it starts. */
  readonly whiteSays: (message: unknown) => Promise<void>;
  readonly blackSays: (message: unknown) => Promise<void>;
  /** Closes a player's socket, as a dropped connection does. */
  readonly leaves: (colour: 'white' | 'black') => void;
  /** Connects a player again on a new socket, returning it. */
  readonly returns: (colour: 'white' | 'black') => Promise<FakeSocket>;
}

/** A game with both players connected and their opening state messages already taken. */
type Says = (message: unknown) => Promise<void>;

async function table(
  initialFen = STANDARD_FEN,
  store = new MemoryGameStore(),
  preferencesOf?: (userId: string) => Promise<Preferences>,
): Promise<Table> {
  const time = new FakeTime();
  const bus = new Bus<GameEvent>(silentLog);
  const events: GameEvent[] = [];
  for (const type of ['game.started', 'game.finished', 'game.aborted'] as const) {
    bus.subscribe(type, event => events.push(event));
  }
  const service = new GameService({
    time,
    log: silentLog,
    store,
    bus,
    ...(preferencesOf === undefined ? {} : { preferencesOf }),
  });
  const created = await service.create({
    white: 'alice',
    black: 'bob',
    initialFen,
    clock: { initialSeconds: 600, incrementSeconds: 0 },
  });
  assert.ok(created.ok);
  const sockets = { white: new FakeSocket(), black: new FakeSocket() };
  const says = async (user: string, socket: FakeSocket) => {
    const joined = await service.join(created.id, user);
    assert.ok(joined.ok);
    const connection = joined.attach(socket);
    connections.set(socket, connection);
    return async (message: unknown) => {
      connection.receive(JSON.stringify(message));
      await service.settled();
    };
  };
  const connections = new Map<FakeSocket, { closed(): void }>();
  const whiteSays = await says('alice', sockets.white);
  const blackSays = await says('bob', sockets.black);
  sockets.white.take();
  sockets.black.take();
  const leaves = (colour: 'white' | 'black') => connections.get(sockets[colour])?.closed();
  const returns = async (colour: 'white' | 'black') => {
    const socket = new FakeSocket();
    await says(colour === 'white' ? 'alice' : 'bob', socket);
    return socket;
  };
  return { service, store, events, time, id: created.id, ...sockets, whiteSays, blackSays, leaves, returns };
}

describe('moves (P2-06)', () => {
  test('a move is sent to both players', async () => {
    const { white, black, whiteSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    const expected = {
      t: 'move',
      ply: 0,
      san: 'e4',
      uci: 'e2e4',
      fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      clock: FULL_CLOCKS,
    };
    assert.deepEqual(white.take(), [expected]);
    assert.deepEqual(black.take(), [expected]);
  });

  test('an illegal or out-of-turn move is refused to its sender only', async () => {
    const { white, black, whiteSays, blackSays } = await table();
    await blackSays({ t: 'move', ply: 0, uci: 'e7e5' });
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e5' });
    assert.deepEqual(black.take(), [{ t: 'rejected', reason: 'notYourTurn', ply: 0 }]);
    assert.deepEqual(white.take(), [{ t: 'rejected', reason: 'illegal', ply: 0 }]);
  });

  test('a resent move is acknowledged without being played again', async () => {
    const { white, black, whiteSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    white.take();
    black.take();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    assert.deepEqual(white.take(), [{ t: 'ack', ply: 0 }]);
    assert.deepEqual(black.take(), []);
  });

  test('a stale move is refused with the current ply', async () => {
    const { white, whiteSays } = await table();
    await whiteSays({ t: 'move', ply: 2, uci: 'e2e4' });
    assert.deepEqual(white.take(), [{ t: 'rejected', reason: 'stale', ply: 0 }]);
  });

  test('checkmate ends the game for both players', async () => {
    const { service, id, white, black, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'f2f3' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    await whiteSays({ t: 'move', ply: 2, uci: 'g2g4' });
    await blackSays({ t: 'move', ply: 3, uci: 'd8h4' });
    const end = { t: 'end', status: 'finished', result: '0-1', termination: 'checkmate', clock: FULL_CLOCKS };
    assert.deepEqual(white.of('end'), [end]);
    assert.deepEqual(black.of('end'), [end]);
    assert.equal((await service.view(id))?.status, 'finished');
    white.take();
    await whiteSays({ t: 'move', ply: 4, uci: 'e1f2' });
    assert.deepEqual(white.take(), [{ t: 'rejected', reason: 'gameOver', ply: 4 }]);
  });
});

describe('abort', () => {
  test('a player who has not moved may abort, ending the game for both', async () => {
    const { white, black, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    white.take();
    black.take();
    await whiteSays({ t: 'abort' });
    assert.deepEqual(white.take(), [{ t: 'rejected', reason: 'notAllowed', ply: 1 }]);
    await blackSays({ t: 'abort' });
    const end = { t: 'end', status: 'aborted', termination: 'aborted', clock: FULL_CLOCKS };
    assert.deepEqual(white.take(), [end]);
    assert.deepEqual(black.take(), [end]);
  });
});

describe('resign', () => {
  test('ends the game for both once each side has moved; before that it is refused', async () => {
    const { white, black, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'resign' });
    assert.deepEqual(white.take(), [{ t: 'rejected', reason: 'notAllowed', ply: 0 }]);
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    white.take();
    black.take();
    await blackSays({ t: 'resign' });
    const [end] = white.of('end');
    assert.equal(end?.t === 'end' ? `${end.result} ${end.termination}` : '', '1-0 resign');
    assert.deepEqual(black.of('end'), [end]);
  });
});

describe('draw offers', () => {
  test('both players hear of an offer, its lapse when answered with a move, and an agreement', async () => {
    const { white, black, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    white.take();
    black.take();
    await whiteSays({ t: 'draw', yes: true });
    assert.deepEqual(white.take(), [{ t: 'offers', draw: 'white', lastDrawOffer: { white: 2 } }]);
    assert.deepEqual(black.take(), [{ t: 'offers', draw: 'white', lastDrawOffer: { white: 2 } }]);
    await whiteSays({ t: 'move', ply: 2, uci: 'g1f3' });
    assert.deepEqual(black.of('offers'), [], 'the offerer’s own move keeps it');
    white.take();
    await blackSays({ t: 'move', ply: 3, uci: 'b8c6' });
    assert.deepEqual(
      white.take().map(message => message.t),
      ['move', 'offers'],
      'the move first, then the lapse',
    );
    assert.deepEqual(white.of('offers'), []);
    black.take();
    await blackSays({ t: 'draw', yes: true });
    await whiteSays({ t: 'draw', yes: true });
    const [end] = black.of('end');
    assert.equal(end?.t === 'end' ? `${end.result} ${end.termination}` : '', '1/2-1/2 agreement');
  });

  test('a declined offer is withdrawn for both; declining nothing is refused', async () => {
    const { white, black, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    await blackSays({ t: 'draw', yes: false });
    assert.deepEqual(black.of('rejected'), [{ t: 'rejected', reason: 'notAllowed', ply: 2 }]);
    await whiteSays({ t: 'draw', yes: true });
    white.take();
    black.take();
    await blackSays({ t: 'draw', yes: false });
    assert.deepEqual(white.take(), [{ t: 'offers', lastDrawOffer: { white: 2 } }]);
    assert.deepEqual(black.take(), [{ t: 'offers', lastDrawOffer: { white: 2 } }]);
  });
});

describe('more time (P2-24)', () => {
  test('both players hear of 15 seconds given, and the flag waits for them', async () => {
    const { time, white, black, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    white.take();
    black.take();
    await blackSays({ t: 'moretime' });
    const given = {
      t: 'moretime',
      colour: 'white',
      seconds: 15,
      clock: { white: 61_500, black: 60_000, running: true },
    };
    assert.deepEqual(white.take(), [given]);
    assert.deepEqual(black.take(), [given]);
    // White's ten minutes and the 15 seconds given: no flag at ten minutes and a second.
    time.advance(601_000);
    await blackSays({ t: 'ping' });
    assert.deepEqual(white.of('end'), []);
    time.advance(16_000);
    await blackSays({ t: 'ping' });
    assert.equal(white.of('end')[0]?.termination, 'flag');
  });
});

describe('takebacks (P2-25)', () => {
  test('a proposal is told to both, and an accepted one sends both players the game again', async () => {
    const { white, black, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    await whiteSays({ t: 'move', ply: 2, uci: 'g1f3' });
    white.take();
    black.take();
    await whiteSays({ t: 'takeback', yes: true });
    assert.deepEqual(black.take(), [{ t: 'offers', takeback: 'white' }]);
    white.take();
    await blackSays({ t: 'takeback', yes: true });
    const [state] = white.of('state');
    assert.deepEqual(state?.t === 'state' ? state.game.moves : [], ['e4', 'e5']);
    assert.equal(state?.t === 'state' ? state.you : '', 'white');
    assert.equal(black.of('state')[0]?.you, 'black');
    // White plays on from the position taken back to.
    await whiteSays({ t: 'move', ply: 2, uci: 'b1c3' });
    assert.equal(black.of('move').at(-1)?.san, 'Nc3');
  });

  test('a player whose preferences refuse takebacks rules them out of the game, as lila', async () => {
    const preferencesOf = async (user: string): Promise<Preferences> => ({
      autoThreefold: 'always',
      takeback: user === 'bob' ? 'never' : 'always',
    });
    const store = new MemoryGameStore();
    const t = await table(STANDARD_FEN, store, preferencesOf);
    const fresh = await t.returns('white');
    const [state] = fresh.of('state');
    assert.equal(state?.t === 'state' ? state.game.takebacks : undefined, false);
    await t.whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await t.blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    t.white.take();
    await t.whiteSays({ t: 'takeback', yes: true });
    assert.deepEqual(t.white.take(), [{ t: 'rejected', reason: 'notAllowed', ply: 2 }]);
  });

  test('a proposal declined is withdrawn for both', async () => {
    const { white, black, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    await blackSays({ t: 'takeback', yes: true });
    white.take();
    black.take();
    await whiteSays({ t: 'takeback', yes: false });
    assert.deepEqual(white.take(), [{ t: 'offers' }]);
    assert.deepEqual(black.take(), [{ t: 'offers' }]);
  });
});

describe('threefold repetition (P2-23)', () => {
  const shuffle = async (says: { whiteSays: Says; blackSays: Says }, from: number) => {
    const moves = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
    for (const [index, uci] of moves.entries()) {
      await (index % 2 === 0 ? says.whiteSays : says.blackSays)({ t: 'move', ply: from + index, uci });
    }
  };

  test('is claimed at once by lila’s default preference', async () => {
    const t = await table();
    await shuffle(t, 0);
    await shuffle(t, 4);
    const [end] = t.white.of('end');
    assert.equal(end?.t === 'end' ? `${end.result} ${end.termination}` : '', '1/2-1/2 threefoldRepetition');
    assert.equal(t.black.of('move').at(-1)?.threefold, true, 'the move that repeated it is told first');
  });

  test('with automatic claims off, either player may claim it, until a move leaves the position', async () => {
    const never = async (): Promise<Preferences> => ({ autoThreefold: 'never', takeback: 'always' });
    const t = await table(STANDARD_FEN, new MemoryGameStore(), never);
    await t.whiteSays({ t: 'threefold' });
    assert.deepEqual(t.white.of('rejected'), [{ t: 'rejected', reason: 'notAllowed', ply: 0 }]);
    await shuffle(t, 0);
    await shuffle(t, 4);
    assert.deepEqual(t.white.of('end'), []);
    assert.equal(t.white.of('move').at(-1)?.threefold, true);
    await t.blackSays({ t: 'threefold' });
    const [end] = t.white.of('end');
    assert.equal(end?.t === 'end' ? end.termination : '', 'threefoldRepetition');
  });
});

describe('join', () => {
  test('refuses an unknown game and a stranger', async () => {
    const { service, id } = await table();
    assert.deepEqual(await service.join('ZZZZZZZZ', 'alice'), { ok: false, error: 'notFound' });
    assert.deepEqual(await service.join(id, 'carol'), { ok: false, error: 'notAPlayer' });
  });

  test('refuses to create an invalid game', async () => {
    const service = new GameService({
      time: new FakeTime(),
      log: silentLog,
      store: new MemoryGameStore(),
      bus: new Bus(silentLog),
    });
    const created = await service.create({
      white: 'a',
      black: 'b',
      initialFen: 'nonsense',
      clock: { initialSeconds: 600, incrementSeconds: 0 },
    });
    assert.equal(created.ok, false);
  });
});

describe('flags found by the server (P2-07)', () => {
  test('ends the game when the side to move runs out, grace included', async () => {
    const { service, time, white, black, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    white.take();
    black.take();
    time.advance(601_999);
    assert.deepEqual(white.take(), []);
    time.advance(1);
    await service.settled();
    const end = {
      t: 'end',
      status: 'finished',
      result: '0-1',
      termination: 'flag',
      clock: { white: 0, black: 60_000, running: false },
    };
    assert.deepEqual(white.take(), [end]);
    assert.deepEqual(black.take(), [end]);
    assert.equal(time.pending, 0);
  });

  test('a move in time moves the check on to the other side', async () => {
    const { service, time, white, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    time.advance(300_000);
    await whiteSays({ t: 'move', ply: 2, uci: 'g1f3' });
    white.take();
    time.advance(601_999);
    assert.deepEqual(white.of('end'), []);
    time.advance(1);
    await service.settled();
    assert.equal(white.of('end')[0]?.result, '1-0');
  });

  test('no check is left waiting once a game ends some other way', async () => {
    const { time, whiteSays, blackSays } = await table();
    for (const [ply, uci] of ['f2f3', 'e7e5', 'g2g4', 'd8h4'].entries()) {
      await (ply % 2 === 0 ? whiteSays : blackSays)({ t: 'move', ply, uci });
    }
    assert.equal(time.pending, 0);
  });
});

describe('saving (P2-08)', () => {
  test('a new game is saved at once', async () => {
    const { store, id } = await table();
    assert.equal(store.saved(id)?.status, 'started');
    assert.deepEqual(store.saved(id)?.moves, []);
  });

  test('each side’s first move is saved at once, later moves within 30 seconds of the first unsaved one', async () => {
    const { service, store, time, id, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await service.settled();
    assert.deepEqual(store.saved(id)?.moves, ['e4']);
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    await service.settled();
    assert.deepEqual(store.saved(id)?.moves, ['e4', 'e5']);

    await whiteSays({ t: 'move', ply: 2, uci: 'g1f3' });
    time.advance(20_000);
    await blackSays({ t: 'move', ply: 3, uci: 'b8c6' });
    time.advance(9_999);
    await service.settled();
    assert.deepEqual(store.saved(id)?.moves, ['e4', 'e5'], 'nothing saved before the delay');
    time.advance(1);
    await service.settled();
    assert.deepEqual(
      store.saved(id)?.moves,
      ['e4', 'e5', 'Nf3', 'Nc6'],
      'a later move does not put the save off',
    );
  });

  test('the end of a game is saved at once', async () => {
    const { service, store, id, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'f2f3' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    await whiteSays({ t: 'move', ply: 2, uci: 'g2g4' });
    await blackSays({ t: 'move', ply: 3, uci: 'd8h4' });
    await service.settled();
    const saved = store.saved(id);
    assert.equal(saved?.status, 'finished');
    assert.equal(saved?.result, '0-1');
    assert.equal(saved?.termination, 'checkmate');
    assert.equal(saved?.moves.length, 4);
  });

  test('a failed save is retried', async () => {
    const { service, store, time, id, whiteSays } = await table();
    store.failing = true;
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await service.settled();
    assert.deepEqual(store.saved(id)?.moves, []);
    store.failing = false;
    time.advance(30_000);
    await service.settled();
    assert.deepEqual(store.saved(id)?.moves, ['e4']);
  });
});

describe('restarting (P2-08)', () => {
  /** A game four plies in, White to move with the clock running since 25 seconds in. */
  async function underway() {
    const setup = await table();
    const { time, whiteSays, blackSays } = setup;
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await blackSays({ t: 'move', ply: 1, uci: 'c7c5' });
    time.advance(10_000);
    await whiteSays({ t: 'move', ply: 2, uci: 'g1f3' });
    time.advance(15_000);
    await blackSays({ t: 'move', ply: 3, uci: 'd7d6' });
    await setup.service.settled();
    return setup;
  }

  const restarted = async (store: MemoryGameStore, time: FakeTime) => {
    const service = new GameService({ time, log: silentLog, store, bus: new Bus(silentLog) });
    await service.resume();
    return service;
  };

  const stateFor = async (service: GameService, id: string, user = 'alice') => {
    const joined = await service.join(id, user);
    assert.ok(joined.ok);
    const socket = new FakeSocket();
    joined.attach(socket);
    const [state] = socket.of('state');
    assert.ok(state);
    return { state, socket };
  };

  test('after a crash, a game resumes from its last save, losing the moves still waiting', async () => {
    const { service, store, time, id } = await underway();
    service.halt();
    const after = await restarted(store, time);
    const { state } = await stateFor(after, id);
    assert.deepEqual(state.game.moves, ['e4', 'c5']);
    assert.equal(state.game.turn, 'white');
  });

  test('after a crash, the time the server was down still runs on the clock', async () => {
    const { service, store, time, id } = await underway();
    time.advance(30_000);
    await service.settled();
    service.halt();
    time.advance(60_000);
    const after = await restarted(store, time);
    const { state } = await stateFor(after, id);
    // White's clock started 25 seconds in with 59,000 cs left; 90 seconds have passed since.
    assert.equal(state.game.clock.white, 59_000 - 9_000);
    assert.equal(state.game.clock.running, true);
  });

  test('a clean shutdown saves every game, giving the side to move 20 seconds and the other 10', async () => {
    const { service, store, time, id, white, whiteSays } = await underway();
    await service.shutdown();
    const saved = store.saved(id);
    assert.deepEqual(saved?.moves, ['e4', 'c5', 'Nf3', 'd6']);
    assert.deepEqual(saved?.remaining, { white: 59_000 + 2000, black: 58_500 + 1000 });
    assert.notEqual(saved?.clockRunningSince, null, 'the clock is saved running, so time away counts');

    white.take();
    await whiteSays({ t: 'move', ply: 4, uci: 'd2d4' });
    assert.deepEqual(white.take(), [{ t: 'rejected', reason: 'restarting' }]);

    time.advance(5_000);
    const after = await restarted(store, time);
    const { state } = await stateFor(after, id);
    assert.equal(state.game.clock.white, 61_000 - 500);
    assert.equal(state.game.clock.black, 59_500);
  });

  test('a game whose clock ran out while the server was down is aborted just after the restart', async () => {
    const { service, store, time, id } = await underway();
    await service.shutdown();
    time.advance(700_000);
    await restarted(store, time);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(store.saved(id)?.status, 'aborted');
  });

  test('once the server has been up two minutes, running out of time is a loss again', async () => {
    const { service, store, time, id } = await underway();
    await service.shutdown();
    time.advance(100_000);
    const after = await restarted(store, time);
    // White had 610 seconds with the allowance; 100 have gone, so the flag falls 510 seconds after restart.
    time.advance(510_000 + 2_000);
    await after.settled();
    assert.equal(store.saved(id)?.termination, 'flag');
    assert.equal(store.saved(id)?.result, '0-1');
  });

  test('a finished game can still be joined after it has left memory', async () => {
    const { service, store, id, whiteSays } = await table();
    await whiteSays({ t: 'abort' });
    await service.settled();
    const after = await restarted(store, new FakeTime());
    const { state } = await stateFor(after, id, 'bob');
    assert.equal(state.game.status, 'aborted');
    assert.equal((await after.view(id))?.status, 'aborted');
    assert.equal(await after.view('ZZZZZZZZ'), undefined);
  });
});

describe('reconnecting (P2-09)', () => {
  test('a client that asks is sent the whole game again', async () => {
    const { white, whiteSays, blackSays } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    white.take();
    await whiteSays({ t: 'resync' });
    const [state] = white.take();
    assert.equal(state?.t, 'state');
    assert.deepEqual(state?.t === 'state' && state.game.moves, ['e4', 'e5']);
    assert.equal(state?.t === 'state' && state.you, 'white');
  });
});

describe('abandonment (P2-10)', () => {
  // At 10+0, rapid, a player is gone after two minutes away.
  const GONE_MS = 120_000;

  async function underway() {
    const setup = await table();
    await setup.whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await setup.blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    await setup.whiteSays({ t: 'move', ply: 2, uci: 'g1f3' });
    setup.white.take();
    setup.black.take();
    return setup;
  }

  test('a player is told when their opponent leaves, from when they may claim, and when they return', async () => {
    const { time, white, leaves, returns } = await underway();
    leaves('black');
    assert.deepEqual(white.take(), [{ t: 'opponent', connected: false, claimableAt: time.now() + GONE_MS }]);
    const back = await returns('black');
    assert.deepEqual(white.take(), [{ t: 'opponent', connected: true }]);
    const [state] = back.of('state');
    assert.deepEqual(state?.opponent, { connected: true });
  });

  test('the disconnected player’s clock keeps running', async () => {
    const { service, id, time, leaves } = await underway();
    leaves('black');
    time.advance(90_000);
    assert.equal((await service.view(id))?.clock.black, 60_000 - 9_000);
  });

  test('after the grace period the opponent may claim the win', async () => {
    const { service, store, id, time, white, whiteSays, leaves } = await underway();
    leaves('black');
    white.take();
    time.advance(GONE_MS - 1);
    await whiteSays({ t: 'claim', outcome: 'win' });
    assert.deepEqual(white.take(), [{ t: 'rejected', reason: 'notClaimable', ply: 3 }]);
    time.advance(1);
    await whiteSays({ t: 'claim', outcome: 'win' });
    const [end] = white.of('end');
    assert.deepEqual(end && { status: end.status, result: end.result, termination: end.termination }, {
      status: 'finished',
      result: '1-0',
      termination: 'abandonment',
    });
    await service.settled();
    assert.equal(store.saved(id)?.termination, 'abandonment');
  });

  test('or a draw', async () => {
    const { time, white, whiteSays, leaves } = await underway();
    leaves('black');
    time.advance(GONE_MS);
    await whiteSays({ t: 'claim', outcome: 'draw' });
    assert.equal(white.of('end')[0]?.result, '1/2-1/2');
  });

  test('only on the gone player’s turn', async () => {
    const { time, black, blackSays, leaves } = await underway();
    leaves('white');
    black.take();
    time.advance(GONE_MS);
    await blackSays({ t: 'claim', outcome: 'win' });
    assert.deepEqual(black.take(), [{ t: 'rejected', reason: 'notClaimable', ply: 3 }]);
  });

  test('not while the opponent is connected', async () => {
    const { time, white, whiteSays } = await underway();
    time.advance(GONE_MS * 2);
    await whiteSays({ t: 'claim', outcome: 'win' });
    assert.deepEqual(white.of('rejected'), [{ t: 'rejected', reason: 'notClaimable', ply: 3 }]);
  });

  test('and not before both sides have moved', async () => {
    const { time, white, whiteSays, leaves } = await table();
    await whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    leaves('black');
    white.take();
    time.advance(GONE_MS);
    await whiteSays({ t: 'claim', outcome: 'win' });
    assert.deepEqual(white.take(), [{ t: 'rejected', reason: 'notClaimable', ply: 1 }]);
  });
});

describe('game events (P2-11)', () => {
  /** A service whose listener notes, for each event, what the store held when the event arrived. */
  async function watched() {
    const store = new MemoryGameStore();
    const time = new FakeTime();
    const bus = new Bus<GameEvent>(silentLog);
    const heard: { type: string; savedStatus: string | undefined }[] = [];
    for (const type of ['game.started', 'game.finished', 'game.aborted'] as const) {
      bus.subscribe(type, event => heard.push({ type, savedStatus: store.saved(event.gameId)?.status }));
    }
    const service = new GameService({ time, log: silentLog, store, bus });
    const created = await service.create({
      white: 'alice',
      black: 'bob',
      initialFen: STANDARD_FEN,
      clock: { initialSeconds: 600, incrementSeconds: 0 },
    });
    assert.ok(created.ok);
    const seat = async (user: string) => {
      const joined = await service.join(created.id, user);
      assert.ok(joined.ok);
      const connection = joined.attach(new FakeSocket());
      return (message: unknown) => connection.receive(JSON.stringify(message));
    };
    return {
      service,
      store,
      time,
      heard,
      id: created.id,
      white: await seat('alice'),
      black: await seat('bob'),
    };
  }

  test('a new game is announced once it is saved', async () => {
    const { heard } = await watched();
    assert.deepEqual(heard, [{ type: 'game.started', savedStatus: 'started' }]);
  });

  test('a finished game is announced once its result is saved, with what rating will need', async () => {
    const { events, service, whiteSays, blackSays, id } = await table();
    for (const [ply, uci] of ['f2f3', 'e7e5', 'g2g4', 'd8h4'].entries()) {
      await (ply % 2 === 0 ? whiteSays : blackSays)({ t: 'move', ply, uci });
    }
    await service.settled();
    const finished = events[1];
    assert.equal(finished?.type, 'game.finished');
    assert.deepEqual(finished?.type === 'game.finished' && finished, {
      type: 'game.finished',
      gameId: id,
      players: { white: 'alice', black: 'bob' },
      result: '0-1',
      termination: 'checkmate',
      moveCount: 4,
      clock: {
        remaining: { white: 60_000, black: 60_000 },
        history: { white: [60_000, 60_000], black: [60_000, 60_000] },
      },
      positionId: null,
      at: finished.at,
    });
  });

  test('the listener finds the result already saved', async () => {
    const { service, heard, white } = await watched();
    white({ t: 'abort' });
    await service.settled();
    assert.deepEqual(heard[1], { type: 'game.aborted', savedStatus: 'aborted' });
  });

  test('if the save fails, the announcement waits for the retry that succeeds', async () => {
    const { service, store, time, heard, white } = await watched();
    store.failing = true;
    white({ t: 'abort' });
    await service.settled();
    assert.equal(heard.length, 1);
    store.failing = false;
    time.advance(30_000);
    await service.settled();
    assert.deepEqual(heard[1], { type: 'game.aborted', savedStatus: 'aborted' });
    time.advance(30_000);
    await service.settled();
    assert.equal(heard.length, 2, 'announced once');
  });

  test('a crash before the result is saved loses the announcement, as on Lichess', async () => {
    const { service, store, time, heard, white } = await watched();
    store.failing = true;
    white({ t: 'abort' });
    await service.settled();
    service.halt();
    store.failing = false;
    time.advance(60_000);
    await service.settled();
    assert.equal(heard.length, 1);
  });
});

describe('telling the players (P2-08)', () => {
  test('a first move or an ending reaches the players only once it is saved', async () => {
    const store = new MemoryGameStore();
    const time = new FakeTime();
    const service = new GameService({ time, log: silentLog, store, bus: new Bus(silentLog) });
    const created = await service.create({
      white: 'alice',
      black: 'bob',
      initialFen: STANDARD_FEN,
      clock: { initialSeconds: 600, incrementSeconds: 0 },
    });
    assert.ok(created.ok);
    // What the store held each time White's socket was told of a move or an ending.
    const seen: string[] = [];
    class Recording extends FakeSocket {
      override send(message: ServerMessage): void {
        super.send(message);
        const saved = store.saved(created.ok ? created.id : '');
        if (message.t === 'move') seen.push(`move ${message.ply}: ${saved?.moves.length} saved`);
        if (message.t === 'end') seen.push(`end: saved ${saved?.status}`);
      }
    }
    const say = async (user: string, socket: FakeSocket) => {
      const joined = await service.join(created.id, user);
      assert.ok(joined.ok);
      const connection = joined.attach(socket);
      return (message: unknown) => connection.receive(JSON.stringify(message));
    };
    const white = await say('alice', new Recording());
    const black = await say('bob', new FakeSocket());
    white({ t: 'move', ply: 0, uci: 'e2e4' });
    black({ t: 'move', ply: 1, uci: 'e7e5' });
    await service.settled();
    white({ t: 'move', ply: 2, uci: 'g1f3' });
    time.advance(602_000);
    await service.settled();
    assert.deepEqual(seen, [
      'move 0: 1 saved',
      'move 1: 2 saved',
      'move 2: 2 saved', // later moves are sent at once and saved within 30 seconds
      'end: saved finished',
    ]);
  });
});

describe('waiting for the live games (P2-26)', () => {
  /** A saved game three plies in, and a service that must wait for `resume` before touching it. */
  async function waitingService() {
    const setup = await table();
    await setup.whiteSays({ t: 'move', ply: 0, uci: 'e2e4' });
    await setup.blackSays({ t: 'move', ply: 1, uci: 'e7e5' });
    await setup.whiteSays({ t: 'move', ply: 2, uci: 'g1f3' });
    await setup.service.shutdown();
    const service = new GameService({
      time: setup.time,
      log: silentLog,
      store: setup.store,
      bus: new Bus(silentLog),
      waitForResume: true,
    });
    return { service, id: setup.id, store: setup.store };
  }

  /** Whether a promise has settled after the event loop has had a turn. */
  const settledSoon = async (promise: Promise<unknown>) => {
    let settled = false;
    void promise.then(() => (settled = true));
    await new Promise(resolve => setImmediate(resolve));
    return settled;
  };

  test('holds views, exports, joins and new games until the games are loaded', async () => {
    const { service, id } = await waitingService();
    assert.equal(service.ready, false);
    const view = service.view(id);
    const record = service.record(id);
    const joined = service.join(id, 'alice');
    const created = service.create({
      white: 'carol',
      black: 'dave',
      initialFen: STANDARD_FEN,
      clock: { initialSeconds: 600, incrementSeconds: 0 },
    });
    for (const pending of [view, record, joined, created]) assert.equal(await settledSoon(pending), false);

    assert.equal(await service.resume(), 1);
    assert.equal(service.ready, true);
    assert.equal((await view)?.ply, 3);
    assert.equal((await record)?.moves.length, 3);
    assert.ok((await joined).ok);
    assert.ok((await created).ok);
  });

  test('loads no game for anyone who asked before it stopped without loading', async () => {
    const { service, id } = await waitingService();
    const view = service.view(id);
    const joined = service.join(id, 'alice');
    await service.shutdown();
    assert.equal(await view, undefined);
    assert.deepEqual(await joined, { ok: false, error: 'unavailable' });
    await assert.rejects(
      service.create({
        white: 'carol',
        black: 'dave',
        initialFen: STANDARD_FEN,
        clock: { initialSeconds: 600, incrementSeconds: 0 },
      }),
      /stopped before loading/,
    );
  });

  test('answers at once when not asked to wait', async () => {
    const setup = await table();
    assert.equal(setup.service.ready, true);
    assert.ok(await settledSoon(setup.service.view(setup.id)));
  });
});

describe('a game from the pool (P3-13)', () => {
  test('records its position and pairing, shows the position, and names it when finished', async () => {
    const time = new FakeTime();
    const bus = new Bus<GameEvent>(silentLog);
    const finished: (string | null)[] = [];
    bus.subscribe('game.finished', event => finished.push(event.positionId));
    const store = new MemoryGameStore();
    const service = new GameService({ time, log: silentLog, store, bus });
    const pool = {
      positionId: '42',
      version: 1,
      bands: { white: 'balanced', black: 'balanced' },
      pairingId: 'pairing1',
    } as const;
    const created = await service.create({
      white: 'alice',
      black: 'bob',
      initialFen: STANDARD_FEN,
      clock: { initialSeconds: 600, incrementSeconds: 0 },
      pool,
    });
    assert.ok(created.ok);
    assert.deepEqual(store.saved(created.id)?.pool, pool);
    // The pairing stays with the server.
    assert.deepEqual((await service.view(created.id))?.pool, {
      positionId: '42',
      version: 1,
      bands: pool.bands,
    });

    const sockets = { alice: new FakeSocket(), bob: new FakeSocket() };
    const say = new Map<string, (message: unknown) => Promise<void>>();
    for (const [user, socket] of Object.entries(sockets)) {
      const joined = await service.join(created.id, user);
      assert.ok(joined.ok);
      const connection = joined.attach(socket);
      say.set(user, async message => {
        connection.receive(JSON.stringify(message));
        await service.settled();
      });
    }
    await say.get('alice')?.({ t: 'move', ply: 0, uci: 'e2e4' });
    await say.get('bob')?.({ t: 'move', ply: 1, uci: 'e7e5' });
    await say.get('bob')?.({ t: 'resign' });
    assert.deepEqual(finished, ['42']);
  });
});
