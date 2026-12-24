// The game service and the pairing service working together (P3-17), with memory stores and fake time.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';

import type { PositionView } from '@off-book/protocol';
import { STANDARD_FEN } from '@off-book/rules';

import { Bus } from '../bus.ts';
import { type GameEvent, GameService } from '../game/index.ts';
import { silentLog } from '../log.ts';
import { FakeSocket } from '../testing/fake-socket.ts';
import { FakeTime } from '../testing/fake-time.ts';
import { MemoryPairingStore } from '../testing/memory-pairings.ts';
import { MemoryGameStore } from '../testing/memory-store.ts';
import { connectPairings } from './connect.ts';
import { pairingGames } from './games.ts';
import { FIRST_MOVE_MS, PairingService } from './service.ts';
import type { Draw } from './store.ts';

const FIRST: Draw = { positionId: '1', whiteId: 'alice', turn: 'white' };
const SECOND: Draw = { positionId: '2', whiteId: 'bob', turn: 'white' };
const NEW = {
  id: 'pairing1',
  players: [
    { userId: 'alice', band: 'balanced' },
    { userId: 'bob', band: 'balanced' },
  ],
  clock: { initialSeconds: 600, incrementSeconds: 0 },
  draw: FIRST,
} as const;

interface Stores {
  readonly time: FakeTime;
  readonly games: MemoryGameStore;
  readonly pairings: MemoryPairingStore;
  readonly counted: Map<string, number>;
}

const stores = (): Stores => ({
  time: new FakeTime(),
  games: new MemoryGameStore(),
  pairings: new MemoryPairingStore(),
  counted: new Map(),
});

/** A server over the stores; a second one over the same stores is a restart. */
function server({ time, games: gameStore, pairings: store, counted }: Stores, broken = false) {
  const bus = new Bus<GameEvent>(silentLog);
  const games: GameService = new GameService({
    time,
    log: silentLog,
    store: gameStore,
    bus,
    pairedAbort: async ({ pairingId, positionId }, userId) => {
      const refusal = await pairings.abort(pairingId, positionId, userId);
      return refusal === undefined ? undefined : refusal === 'abortLimit' ? 'abortLimit' : 'notAllowed';
    },
  });
  const position = async (id: string): Promise<PositionView> => {
    if (broken) throw new Error('the catalogue is away');
    return {
      id,
      poolVersion: 1,
      fen: STANDARD_FEN,
      evalCp: 0,
      search: { nodes: 1, multipv: 1, hashMb: 16, threads: 1 },
      engine: { bench: 1, network: 'nn' },
    };
  };
  const pairings: PairingService = new PairingService({
    time,
    log: silentLog,
    store,
    counts: {
      consecutiveAborts: async () => counted,
      countAbort: async id => void counted.set(id, (counted.get(id) ?? 0) + 1),
      resetAborts: async ids => ids.forEach(id => counted.delete(id)),
    },
    games: pairingGames(games, position),
    redraw: async () => SECOND,
  });
  connectPairings(bus, pairings, silentLog);

  const quiet = async () => {
    for (let i = 0; i < 5; i += 1) {
      await settle();
      await games.settled();
    }
  };
  /** The id of the pairing's game at a position. */
  const gameAt = async (positionId: string) => {
    const paired = await gameStore.loadPaired('pairing1');
    const record = paired.find(game => game.pool?.positionId === positionId);
    assert.ok(record, `a game at position ${positionId}`);
    return record;
  };
  const join = async (positionId: string, userId: string) => {
    const joined = await games.join((await gameAt(positionId)).id, userId);
    assert.ok(joined.ok);
    const socket = new FakeSocket();
    const connection = joined.attach(socket);
    socket.take();
    const say = async (message: unknown) => {
      connection.receive(JSON.stringify(message));
      await quiet();
    };
    return { socket, say };
  };
  return {
    games,
    pairings,
    gameAt,
    join,
    quiet,
    advance: async (ms: number) => {
      time.advance(ms);
      await quiet();
    },
    state: async () => (await store.load('pairing1'))?.state,
  };
}

const move = (ply: number, uci: string) => ({ t: 'move', ply, uci });

describe('games and pairings together', () => {
  test('first moves reach the pairing, and the result resets both counters', async () => {
    const kept = stores();
    kept.counted.set('alice', 2);
    const table = server(kept);
    await table.pairings.start(NEW);
    const alice = await table.join('1', 'alice');
    const bob = await table.join('1', 'bob');
    await alice.say(move(0, 'e2e4'));
    assert.equal(await table.state(), 'firstMoved');
    await bob.say(move(1, 'e7e5'));
    assert.equal(await table.state(), 'playing');
    await bob.say({ t: 'resign' });
    assert.equal(await table.state(), 'finished');
    assert.deepEqual([...kept.counted], []);
  });

  test('a first abort redraws; the next is counted', async () => {
    const kept = stores();
    const table = server(kept);
    await table.pairings.start(NEW);
    await (await table.join('1', 'alice')).say({ t: 'abort' });
    assert.equal((await table.gameAt('1')).status, 'aborted');
    assert.equal((await table.gameAt('2')).status, 'started');
    assert.equal(await table.state(), 'revealed');
    assert.deepEqual([...kept.counted], []);

    await (await table.join('2', 'alice')).say({ t: 'abort' });
    assert.equal((await table.gameAt('2')).status, 'aborted');
    assert.equal(await table.state(), 'aborted');
    assert.deepEqual([...kept.counted], [['alice', 1]]);
  });

  test('at the limit the counted abort is refused, and says why', async () => {
    const kept = stores();
    kept.counted.set('alice', 3);
    const table = server(kept);
    await table.pairings.start(NEW);
    await (await table.join('1', 'alice')).say({ t: 'abort' });
    const { say, socket } = await table.join('2', 'alice');
    await say({ t: 'abort' });
    assert.deepEqual(socket.take(), [{ t: 'rejected', reason: 'abortLimit', ply: 0 }]);
    assert.equal((await table.gameAt('2')).status, 'started');
  });

  test('a missed first move ends the game and is counted', async () => {
    const kept = stores();
    const table = server(kept);
    await table.pairings.start(NEW);
    await table.advance(FIRST_MOVE_MS);
    assert.equal((await table.gameAt('1')).status, 'aborted');
    assert.deepEqual([...kept.counted], [['alice', 1]]);
  });

  test('a move made just in time stands, however late the pairing gets to it', async () => {
    const kept = stores();
    const table = server(kept);
    await table.pairings.start(NEW);
    const alice = await table.join('1', 'alice');
    kept.time.advance(FIRST_MOVE_MS - 1);
    const said = alice.say(move(0, 'e2e4'));
    kept.time.advance(1);
    await said;
    assert.equal(await table.state(), 'firstMoved');
    assert.deepEqual([...kept.counted], []);
  });

  test('a first move cannot be taken back in a paired game', async () => {
    const table = server(stores());
    await table.pairings.start(NEW);
    const alice = await table.join('1', 'alice');
    await alice.say(move(0, 'e2e4'));
    alice.socket.take();
    await alice.say({ t: 'takeback', yes: true });
    assert.deepEqual(alice.socket.take(), [{ t: 'rejected', reason: 'notAllowed', ply: 1 }]);
  });

  test('if the game cannot be made, nobody is charged', async () => {
    const kept = stores();
    const table = server(kept, true);
    await table.pairings.start(NEW);
    await table.advance(FIRST_MOVE_MS);
    assert.equal(await table.state(), 'aborted');
    assert.deepEqual([...kept.counted], []);
  });
});

describe('after a restart', () => {
  test('a pairing saved without its game gets one', async () => {
    const kept = stores();
    await kept.pairings.insert({
      id: 'pairing1',
      players: [
        { userId: 'alice', band: 'balanced', redrawUsed: false },
        { userId: 'bob', band: 'balanced', redrawUsed: false },
      ],
      clock: NEW.clock,
      state: 'revealed',
      draws: [FIRST],
      firstMoveDeadline: 1,
      createdAt: 0,
    });
    const table = server(kept);
    await table.pairings.resume();
    assert.equal((await table.gameAt('1')).status, 'started');
    assert.equal(await table.state(), 'revealed');
  });

  test('a pairing behind its finished game catches up', async () => {
    const kept = stores();
    const before = server(kept);
    await before.pairings.start(NEW);
    const playing = await kept.pairings.load('pairing1');
    const alice = await before.join('1', 'alice');
    const bob = await before.join('1', 'bob');
    await alice.say(move(0, 'e2e4'));
    await bob.say(move(1, 'e7e5'));
    await bob.say({ t: 'resign' });
    // As if the crash came before the pairing heard any of it.
    assert.ok(playing);
    await kept.pairings.update(playing);
    kept.counted.set('alice', 1);
    await before.pairings.stop();

    const after = server(kept);
    await after.games.resume();
    await after.pairings.resume();
    assert.equal(await after.state(), 'finished');
    assert.deepEqual([...kept.counted], []);
  });

  test('a game left behind by a redraw or an ended pairing is ended', async () => {
    for (const ended of [false, true]) {
      const kept = stores();
      const before = server(kept);
      await before.pairings.start(NEW);
      const saved = await kept.pairings.load('pairing1');
      assert.ok(saved);
      await before.pairings.stop();
      // Saved, but the server stopped before the first game was aborted.
      await kept.pairings.update(
        ended
          ? { ...saved, state: 'aborted', firstMoveDeadline: null }
          : { ...saved, draws: [FIRST, SECOND] },
      );

      const after = server(kept);
      await after.games.resume();
      await after.pairings.resume();
      await after.quiet();
      assert.equal((await after.gameAt('1')).status, 'aborted');
      if (!ended) assert.equal((await after.gameAt('2')).status, 'started');
      assert.equal(await after.state(), ended ? 'aborted' : 'revealed');
    }
  });
});
