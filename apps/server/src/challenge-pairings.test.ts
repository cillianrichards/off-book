// Rematches (P3-15) through the game and pairing services together, with memory stores.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';

import type { Band } from '@off-book/protocol';
import { STANDARD_FEN } from '@off-book/rules';

import { Bus } from './bus.ts';
import type { Catalogue } from './catalogue/index.ts';
import { type ChallengePairingsOptions, challengePairings, pairAgain } from './challenge-pairings.ts';
import { type GameEvent, GameService } from './game/index.ts';
import { silentLog } from './log.ts';
import { connectPairings, pairingGames, PairingService } from './pairing/index.ts';
import { FakeSocket } from './testing/fake-socket.ts';
import { FakeTime } from './testing/fake-time.ts';
import { MemoryPairingStore } from './testing/memory-pairings.ts';
import { MemoryGameStore } from './testing/memory-store.ts';

/** Alice and Bob in a game from the pool, both connected, with both first moves made. */
async function table(band: Band = 'balanced') {
  const time = new FakeTime();
  const bus = new Bus<GameEvent>(silentLog);
  const gameStore = new MemoryGameStore();
  const store = new MemoryPairingStore();
  const pool = {
    left: 9,
    drawn: [] as string[],
    excluded: [] as (readonly string[])[],
    bands: [] as string[],
  };
  const catalogue: Catalogue = {
    async draw(drawnBand, excludedIds) {
      if (pool.left === 0) return undefined;
      pool.left -= 1;
      const id = String(pool.drawn.length + 1);
      pool.drawn.push(id);
      pool.excluded.push(excludedIds);
      pool.bands.push(drawnBand);
      return { id, evalCp: 150, turn: 'white' };
    },
  };
  const games: GameService = new GameService({
    time,
    log: silentLog,
    store: gameStore,
    bus,
    rematch: (game, bands) => pairAgain(game, bands, pairUp),
  });
  const pairings = new PairingService({
    time,
    log: silentLog,
    store,
    counts: {
      consecutiveAborts: async () => new Map(),
      countAbort: async () => {},
      resetAborts: async () => {},
    },
    games: pairingGames(games, async id => ({
      id,
      poolVersion: 1,
      fen: STANDARD_FEN,
      evalCp: 150,
      search: { nodes: 1, multipv: 1, hashMb: 16, threads: 1 },
      engine: { bench: 1, network: 'nn' },
    })),
    redraw: async () => undefined,
  });
  connectPairings(bus, pairings, silentLog);
  const options: ChallengePairingsOptions = { pairings, store, games, catalogue, random: () => 0 };
  const pairUp = challengePairings(options);

  const clock = { initialSeconds: 300, incrementSeconds: 3 };
  assert.ok(await pairUp.open({ id: 'pairing1', creator: { userId: 'alice', band }, taker: 'bob', clock }));
  const id = await pairUp.gameOf('pairing1');
  assert.ok(id);
  const quiet = async () => {
    for (let i = 0; i < 5; i += 1) {
      await settle();
      await games.settled();
    }
  };
  const player = async (userId: string) => {
    const joined = await games.join(id, userId);
    assert.ok(joined.ok);
    const socket = new FakeSocket();
    const connection = joined.attach(socket);
    return {
      say: async (message: unknown) => {
        connection.receive(JSON.stringify(message));
        await quiet();
      },
      leave: () => connection.closed(),
      /** What this player has heard of rematches since last asked. */
      heard: () => {
        const rematches = socket.of('rematch');
        socket.take();
        return rematches;
      },
      refused: () => socket.of('rejected').map(message => message.reason),
    };
  };
  const record = await games.record(id);
  const alice = await player('alice');
  const bob = await player('bob');
  const [white, black] = record?.players.white === 'alice' ? [alice, bob] : [bob, alice];
  await white.say({ t: 'move', ply: 0, uci: 'e2e4' });
  await black.say({ t: 'move', ply: 1, uci: 'e7e5' });
  return { games, store, pool, id, alice, bob, player };
}

const yes = (band: Band) => ({ t: 'rematch', yes: true, band });
const YES = yes('balanced');
const NO = { t: 'rematch', yes: false };

test('an agreed rematch is a fresh pairing: a new position, both redraws, the same bands and clock', async () => {
  const { games, store, pool, id, alice, bob } = await table('better');
  await alice.say({ t: 'resign' });
  await alice.say(yes('better'));
  assert.deepEqual(bob.heard(), [{ t: 'rematch', offer: { by: 'white', band: 'better' } }]);
  await bob.say(yes('worse'));
  const [told] = bob.heard();
  assert.ok(told?.gameId);
  assert.equal(alice.heard().at(-1)?.gameId, told.gameId);

  const next = await games.record(told.gameId);
  assert.notEqual(told.gameId, id);
  assert.equal(next?.status, 'started');
  assert.equal(next.pool?.positionId, '2');
  assert.ok(pool.excluded[1]?.includes('1'), 'the position just played is not drawn again');
  assert.deepEqual(next.players, { white: 'alice', black: 'bob' });
  assert.deepEqual(next.pool.bands, { white: 'better', black: 'worse' });
  assert.deepEqual([next.clock.initialSeconds, next.clock.incrementSeconds], [300, 3]);
  const pairing = await store.load(next.pool.pairingId);
  assert.notEqual(pairing?.id, 'pairing1');
  assert.equal(pairing?.state, 'revealed');
  assert.deepEqual(
    pairing.players.map(player => player.redrawUsed),
    [false, false],
  );
});

test('a rematch may be in another band, which the opponent must agree to by name', async () => {
  const { games, pool, alice, bob } = await table('better');
  await alice.say({ t: 'resign' });
  await alice.say(yes('worse'));
  assert.deepEqual(bob.heard(), [{ t: 'rematch', offer: { by: 'white', band: 'worse' } }]);
  // Bob asks for the side he had, which is not what Alice offered: it replaces her offer.
  await bob.say(yes('worse'));
  assert.deepEqual(alice.heard().at(-1), { t: 'rematch', offer: { by: 'black', band: 'worse' } });
  assert.equal(pool.drawn.length, 1, 'nothing agreed yet');
  await alice.say(yes('better'));
  const kept = alice.heard().at(-1)?.gameId;
  assert.ok(kept);
  assert.deepEqual((await games.record(kept))?.pool?.bands, { white: 'better', black: 'worse' });

  const swapped = await table('better');
  await swapped.alice.say({ t: 'resign' });
  await swapped.alice.say(yes('worse'));
  await swapped.bob.say(yes('better'));
  const gameId = swapped.bob.heard().at(-1)?.gameId;
  assert.ok(gameId);
  // The positions here favour White, so the player who chose Worse now has Black.
  const next = await swapped.games.record(gameId);
  assert.deepEqual(next?.players, { white: 'bob', black: 'alice' });
  assert.deepEqual(next.pool?.bands, { white: 'better', black: 'worse' });
});

test('a rematch can move from Better and Worse to Balanced', async () => {
  const { games, pool, alice, bob } = await table('better');
  await alice.say({ t: 'resign' });
  await alice.say(YES);
  await bob.say(YES);
  const gameId = bob.heard().at(-1)?.gameId;
  assert.ok(gameId);
  assert.deepEqual((await games.record(gameId))?.pool?.bands, { white: 'balanced', black: 'balanced' });
  assert.deepEqual(pool.bands, ['unbalanced', 'balanced']);
});

test('pressing again after a rematch is agreed only leads to the same game', async () => {
  const { pool, alice, bob } = await table();
  await alice.say({ t: 'resign' });
  await alice.say(YES);
  await bob.say(YES);
  const told = bob.heard().at(-1);
  assert.ok(told?.gameId);
  await bob.say(YES);
  await bob.say(NO);
  assert.deepEqual(bob.heard(), [{ t: 'rematch', gameId: told.gameId }]);
  assert.equal(pool.drawn.length, 2);
});

test('an offer ends when declined, withdrawn, or its maker leaves', async () => {
  const { pool, alice, bob } = await table();
  await alice.say({ t: 'resign' });
  for (const end of [() => bob.say(NO), () => alice.say(NO), async () => alice.leave()]) {
    await alice.say(YES);
    bob.heard();
    await end();
    assert.deepEqual(bob.heard(), [{ t: 'rematch' }]);
  }
  await bob.say(YES);
  assert.deepEqual(bob.refused(), ['notAllowed'], 'nobody is there to play');
  assert.equal(pool.drawn.length, 1);
});

test('there is no rematch before the game has finished', async () => {
  const { alice } = await table();
  await alice.say(YES);
  assert.deepEqual(alice.heard(), []);
});

test('a player who reconnects sees the offer standing', async () => {
  const { games, id, alice } = await table();
  await alice.say({ t: 'resign' });
  await alice.say(YES);
  const joined = await games.join(id, 'bob');
  assert.ok(joined.ok);
  const socket = new FakeSocket();
  joined.attach(socket);
  assert.deepEqual(socket.of('state')[0]?.game.rematch, { offer: { by: 'white', band: 'balanced' } });
});

test('if no position is left, the offer ends and nobody is moved', async () => {
  const { pool, alice, bob } = await table();
  await alice.say({ t: 'resign' });
  await alice.say(YES);
  pool.left = 0;
  bob.heard();
  await bob.say(YES);
  assert.deepEqual(bob.refused(), ['notAllowed']);
  assert.deepEqual(alice.heard().at(-1), { t: 'rematch' });
});
