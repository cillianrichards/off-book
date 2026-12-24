// Challenge links through the server's addresses (P2-13), from making a link to the game it starts.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import type { ChallengeView, GameView, RevealView } from '@off-book/protocol';

import { Bus } from '../bus.ts';
import type { Catalogue, PoolBand } from '../catalogue/index.ts';
import { challengePairings } from '../challenge-pairings.ts';
import { revealRoutes } from '../reveal.ts';
import { type GameEvent, GameService } from '../game/index.ts';
import { silentLog } from '../log.ts';
import { connectPairings, pairingGames, PairingService } from '../pairing/index.ts';
import { publicUrlFromEnvironment } from '../run.ts';
import { type RunningServer, startServer } from '../server.ts';
import { FakeTime } from '../testing/fake-time.ts';
import { MemoryChallengeStore } from '../testing/memory-challenges.ts';
import { MemoryPairingStore } from '../testing/memory-pairings.ts';
import { MemoryGameStore } from '../testing/memory-store.ts';
import { testAuthenticate } from '../testing/test-auth.ts';
import { challengeRoutes } from './http.ts';
import { CHALLENGE_MS, Challenges, PRESENT_MS } from './service.ts';

const PUBLIC = 'http://localhost:5173';
// After 1.d4 d5 2.c4 e6 3.Nc3 Nf6 4.Bg5 Nbd7 5.e3 c6 6.Nf3: Black to move.
const BLACK_TO_MOVE = 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N1PN2/PP3PPP/R2QKB1R b KQkq - 1 6';
const TEN = { initialSeconds: 600, incrementSeconds: 0 };

describe('challenge links', () => {
  let server: RunningServer;
  let base: string;
  let time: FakeTime;
  let games: GameService;
  let coin = 0;
  let loaded = true;
  let lastPosition = 0;
  const draws: PoolBand[] = [];

  before(async () => {
    time = new FakeTime(Date.UTC(2026, 11, 16, 12));
    const bus = new Bus<GameEvent>(silentLog);
    games = new GameService({ time, log: silentLog, store: new MemoryGameStore(), bus });
    const catalogue: Catalogue = {
      async draw(band) {
        if (!loaded) return undefined;
        draws.push(band);
        lastPosition += 1;
        return { id: String(lastPosition), evalCp: band === 'balanced' ? 10 : -150, turn: 'black' };
      },
    };
    const store = new MemoryPairingStore();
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
        fen: BLACK_TO_MOVE,
        evalCp: 0,
        search: { nodes: 1, multipv: 1, hashMb: 16, threads: 1 },
        engine: { bench: 1, network: 'nn' },
      })),
      redraw: async () => undefined,
    });
    connectPairings(bus, pairings, silentLog);
    const challenges = new Challenges({
      store: new MemoryChallengeStore(),
      pairings: challengePairings({ pairings, store, games, catalogue, random: () => coin }),
      time,
      log: silentLog,
      handleOf: async id => ({ alice: 'Alice', bob: 'Bob' })[id],
    });
    server = await startServer({
      port: 0,
      host: '127.0.0.1',
      games,
      authenticate: testAuthenticate,
      log: silentLog,
      routes: [
        challengeRoutes(challenges, testAuthenticate, PUBLIC),
        revealRoutes({
          games,
          pairings,
          consecutiveAborts: async () => new Map([['bob', 3]]),
          authenticate: testAuthenticate,
          time,
        }),
      ],
    });
    base = `http://127.0.0.1:${server.port}`;
  });

  after(async () => {
    await games.shutdown();
    await server.close();
  });

  const post = (path: string, user: string | undefined, body: unknown = {}) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: PUBLIC,
        ...(user === undefined ? {} : { 'x-test-user': user }),
      },
      body: JSON.stringify(body),
    });
  const make = async (body: unknown, user = 'alice') => {
    const response = await post('/api/challenges', user, body);
    assert.equal(response.status, 201, await response.clone().text());
    return ((await response.json()) as { id: string }).id;
  };
  const view = async (id: string) =>
    (await (await fetch(`${base}/api/challenges/${id}`)).json()) as ChallengeView;

  const game = async (id: string) => (await (await fetch(`${base}/api/games/${id}`)).json()) as GameView;
  const seen = async (path: string, user: string) => {
    const response = await post(path, user);
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as ChallengeView;
  };
  const arrive = (id: string, user: string) => seen(`/api/challenges/${id}/arrive`, user);
  /** Bob accepts Alice's challenge and both are on its page; the game's id. */
  const meet = async (id: string) => {
    await seen(`/api/challenges/${id}/accept`, 'bob');
    await arrive(id, 'bob');
    const { gameId } = await arrive(id, 'alice');
    assert.ok(gameId);
    return gameId;
  };

  test('makes a link with a preset and the creator’s band, and no position yet', async () => {
    const id = await make({ clock: { initialSeconds: 300, incrementSeconds: 3 }, band: 'worse' });
    assert.match(id, /^[0-9A-Za-z]{8}$/);
    assert.deepEqual(await view(id), {
      id,
      creator: { id: 'alice', handle: 'Alice' },
      clock: { initialSeconds: 300, incrementSeconds: 3 },
      band: 'worse',
      status: 'open',
      expiresAt: time.now() + CHALLENGE_MS,
    });
  });

  test('refuses a time control that is not a preset, a strange band, and an empty pool', async () => {
    const refused = async (body: unknown, error: string) => {
      const response = await post('/api/challenges', 'alice', body);
      assert.equal(response.status, 400);
      assert.equal(((await response.json()) as { error: string }).error, error);
    };
    await refused({ clock: { initialSeconds: 420, incrementSeconds: 0 }, band: 'balanced' }, 'clock');
    await refused({ clock: TEN, band: 'winning' }, 'band');
    loaded = false;
    await refused({ clock: TEN, band: 'balanced' }, 'pool');
    loaded = true;
  });

  test('needs a signed-in player to make or accept, and a request from this site', async () => {
    assert.equal((await post('/api/challenges', undefined, { clock: TEN, band: 'balanced' })).status, 401);
    const id = await make({ clock: TEN, band: 'balanced' });
    assert.equal((await post(`/api/challenges/${id}/accept`, undefined)).status, 401);
    const forged = await fetch(`${base}/api/challenges/${id}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', 'x-test-user': 'bob' },
      body: '{}',
    });
    assert.equal(forged.status, 403);
    assert.equal((await view(id)).status, 'open');
  });

  test('once both are there a position is drawn and its game starts, at an address of its own', async () => {
    const id = await make({ clock: { initialSeconds: 300, incrementSeconds: 3 }, band: 'balanced' });
    assert.equal((await post(`/api/challenges/${id}/accept`, 'alice')).status, 409, 'not your own');
    coin = 0;
    const gameId = await meet(id);
    assert.notEqual(gameId, id);
    const started = await game(gameId);
    assert.deepEqual(started.players, { white: 'alice', black: 'bob' });
    assert.equal(started.initialFen, BLACK_TO_MOVE);
    assert.equal(started.pool?.positionId, String(lastPosition));
    assert.deepEqual(started.pool?.bands, { white: 'balanced', black: 'balanced' });
    assert.deepEqual([started.clock.initialSeconds, started.clock.incrementSeconds], [300, 3]);
    assert.equal(draws.at(-1), 'balanced');
    assert.equal((await view(id)).status, 'accepted');
    assert.equal((await view(id)).gameId, gameId);
    assert.equal((await post(`/api/challenges/${id}/accept`, 'carol')).status, 409, 'taken');
  });

  test('an accepted challenge waits for both players, drawing and timing nothing until then', async () => {
    const id = await make({ clock: TEN, band: 'balanced' });
    // Alice's page being open before anyone accepts does not count.
    await arrive(id, 'alice');
    const drawn = draws.length;
    const accepted = await seen(`/api/challenges/${id}/accept`, 'bob');
    assert.equal(accepted.status, 'accepted');
    assert.deepEqual(accepted.acceptor, { id: 'bob', handle: 'Bob' });
    assert.equal((await arrive(id, 'bob')).gameId, undefined);
    assert.equal((await arrive(id, 'carol')).gameId, undefined, 'a stranger does not count');
    // Bob gives up waiting before Alice comes, so they still have not met.
    time.advance(PRESENT_MS + 1);
    assert.equal((await arrive(id, 'alice')).gameId, undefined);
    assert.equal(draws.length, drawn);
    const { gameId } = await arrive(id, 'bob');
    assert.ok(gameId);
    const reveal = await fetch(`${base}/api/games/${gameId}/pairing`, { headers: { 'x-test-user': 'bob' } });
    assert.equal(((await reveal.json()) as RevealView).firstMove?.msLeft, 30_000);
  });

  test('both arriving at once start one game', async () => {
    const id = await make({ clock: TEN, band: 'balanced' });
    await seen(`/api/challenges/${id}/accept`, 'bob');
    const drawn = draws.length;
    await Promise.all(['alice', 'bob', 'alice', 'bob'].map(user => arrive(id, user)));
    assert.equal(draws.length, drawn + 1);
    assert.equal((await view(id)).gameId, (await arrive(id, 'bob')).gameId);
  });

  test('either player may withdraw while waiting, but not once the game has started', async () => {
    for (const user of ['alice', 'bob']) {
      const id = await make({ clock: TEN, band: 'balanced' });
      await seen(`/api/challenges/${id}/accept`, 'bob');
      assert.equal((await post(`/api/challenges/${id}/cancel`, 'carol')).status, 409);
      assert.equal((await post(`/api/challenges/${id}/cancel`, user)).status, 200);
      assert.equal((await view(id)).status, 'cancelled');
    }
    const started = await make({ clock: TEN, band: 'balanced' });
    await meet(started);
    assert.equal((await post(`/api/challenges/${started}/cancel`, 'alice')).status, 409);
  });

  test('players who do not meet by the challenge’s end do not play it', async () => {
    const id = await make({ clock: TEN, band: 'balanced' });
    await seen(`/api/challenges/${id}/accept`, 'bob');
    time.advance(CHALLENGE_MS);
    await arrive(id, 'bob');
    const late = await arrive(id, 'alice');
    assert.deepEqual([late.status, late.gameId], ['expired', undefined]);
  });

  test('in Balanced, colour is a fair coin', async () => {
    coin = 0.9;
    const gameId = await meet(await make({ clock: TEN, band: 'balanced' }));
    assert.deepEqual((await game(gameId)).players, { white: 'bob', black: 'alice' });
    coin = 0;
  });

  test('Better takes the better side and whoever accepts takes Worse', async () => {
    // The fake pool's unbalanced positions are 150 centipawns in Black's favour.
    for (const [band, players] of [
      ['better', { white: 'bob', black: 'alice' }],
      ['worse', { white: 'alice', black: 'bob' }],
    ] as const) {
      const gameId = await meet(await make({ clock: TEN, band }));
      const started = await game(gameId);
      assert.equal(draws.at(-1), 'unbalanced');
      assert.deepEqual(started.players, players, band);
      assert.deepEqual(started.pool?.bands, { white: 'worse', black: 'better' });
    }
  });

  test('gives each player of the game, and nobody else, what the reveal needs (P3-14)', async () => {
    const gameId = await meet(await make({ clock: TEN, band: 'balanced' }));
    const reveal = (user?: string) =>
      fetch(`${base}/api/games/${gameId}/pairing`, {
        headers: user === undefined ? {} : { 'x-test-user': user },
      });
    assert.equal((await reveal()).status, 404);
    assert.equal((await reveal('carol')).status, 404);
    // The position is Black to move; Bob is Black, and has used up his aborts but not his redraw.
    assert.deepEqual(await (await reveal('bob')).json(), {
      gameId,
      firstMove: { colour: 'black', msLeft: 30_000 },
      redrawAvailable: true,
      abortsLeft: 0,
    });
  });

  test('a cancelled or lapsed challenge cannot be accepted', async () => {
    const cancelled = await make({ clock: TEN, band: 'balanced' });
    assert.equal((await post(`/api/challenges/${cancelled}/cancel`, 'bob')).status, 409, 'only its creator');
    assert.equal((await post(`/api/challenges/${cancelled}/cancel`, 'alice')).status, 200);
    assert.equal((await view(cancelled)).status, 'cancelled');
    assert.equal((await post(`/api/challenges/${cancelled}/accept`, 'bob')).status, 409);

    const lapsed = await make({ clock: TEN, band: 'balanced' });
    time.advance(CHALLENGE_MS);
    assert.equal((await view(lapsed)).status, 'expired');
    assert.equal((await post(`/api/challenges/${lapsed}/accept`, 'bob')).status, 409);
  });

  test('answers 404 for a challenge that does not exist', async () => {
    assert.equal((await fetch(`${base}/api/challenges/ZZZZZZZZ`)).status, 404);
    assert.equal((await fetch(`${base}/api/challenges/nonsense!`)).status, 404);
  });
});

describe('the site’s public address', () => {
  test('is the setting, else the Container App’s own, else this machine', () => {
    assert.equal(
      publicUrlFromEnvironment(8080, { OFF_BOOK_PUBLIC_URL: 'http://localhost:5173/' }),
      'http://localhost:5173',
    );
    assert.equal(
      publicUrlFromEnvironment(8080, {
        CONTAINER_APP_NAME: 'ca-offbook-staging',
        CONTAINER_APP_ENV_DNS_SUFFIX: 'happy-hill.uksouth.azurecontainerapps.io',
      }),
      'https://ca-offbook-staging.happy-hill.uksouth.azurecontainerapps.io',
    );
    assert.equal(publicUrlFromEnvironment(8080, {}), 'http://localhost:8080');
  });
});
