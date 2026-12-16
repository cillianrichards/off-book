// Challenge links through the server's addresses (P2-13), from making a link to the game it starts.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import type { ChallengeView, GameView } from '@off-book/protocol';
import { STANDARD_FEN } from '@off-book/rules';

import { Bus } from '../bus.ts';
import { GameService } from '../game/index.ts';
import { silentLog } from '../log.ts';
import { publicUrlFromEnvironment } from '../run.ts';
import { type RunningServer, startServer } from '../server.ts';
import { FakeTime } from '../testing/fake-time.ts';
import { MemoryChallengeStore } from '../testing/memory-challenges.ts';
import { MemoryGameStore } from '../testing/memory-store.ts';
import { testAuthenticate } from '../testing/test-auth.ts';
import { challengeRoutes } from './http.ts';
import { CHALLENGE_MS, Challenges } from './service.ts';

const PUBLIC = 'http://localhost:5173';
// After 1.d4 d5 2.c4 e6 3.Nc3 Nf6 4.Bg5 Nbd7 5.e3 c6 6.Nf3: Black to move.
const BLACK_TO_MOVE = 'r1bqkb1r/pp1n1ppp/2p1pn2/3p2B1/2PP4/2N1PN2/PP3PPP/R2QKB1R b KQkq - 1 6';

describe('challenge links', () => {
  let server: RunningServer;
  let base: string;
  let time: FakeTime;
  let games: GameService;
  let coin = true;

  before(async () => {
    time = new FakeTime(Date.UTC(2026, 11, 16, 12));
    games = new GameService({ time, log: silentLog, store: new MemoryGameStore(), bus: new Bus(silentLog) });
    const challenges = new Challenges({
      store: new MemoryChallengeStore(),
      games,
      time,
      log: silentLog,
      handleOf: async id => ({ alice: 'Alice', bob: 'Bob' })[id],
      coin: () => coin,
    });
    server = await startServer({
      port: 0,
      host: '127.0.0.1',
      games,
      authenticate: testAuthenticate,
      log: silentLog,
      routes: [challengeRoutes(challenges, testAuthenticate, PUBLIC)],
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

  test('makes a link from any FEN Lichess would take, with a preset and a colour', async () => {
    const id = await make({
      fen: BLACK_TO_MOVE,
      clock: { initialSeconds: 300, incrementSeconds: 3 },
      colour: 'black',
    });
    assert.match(id, /^[0-9A-Za-z]{8}$/);
    assert.deepEqual(await view(id), {
      id,
      creator: { id: 'alice', handle: 'Alice' },
      initialFen: BLACK_TO_MOVE,
      clock: { initialSeconds: 300, incrementSeconds: 3 },
      colour: 'black',
      status: 'open',
      expiresAt: time.now() + CHALLENGE_MS,
    });
  });

  test('starts from the standard position when no FEN is given', async () => {
    const id = await make({ clock: { initialSeconds: 600, incrementSeconds: 0 }, colour: 'white' });
    assert.equal((await view(id)).initialFen, STANDARD_FEN);
  });

  test('refuses a bad position, a time control that is not a preset, and a strange colour', async () => {
    const refused = async (body: unknown, error: string) => {
      const response = await post('/api/challenges', 'alice', body);
      assert.equal(response.status, 400);
      assert.equal(((await response.json()) as { error: string }).error, error);
    };
    await refused(
      {
        fen: '8/8/8/8/8/8/8/8 w - - 0 1',
        clock: { initialSeconds: 600, incrementSeconds: 0 },
        colour: 'white',
      },
      'fen',
    );
    await refused({ clock: { initialSeconds: 420, incrementSeconds: 0 }, colour: 'white' }, 'clock');
    await refused({ clock: { initialSeconds: 600, incrementSeconds: 0 }, colour: 'purple' }, 'colour');
  });

  test('needs a signed-in player to make or accept, and a request from this site', async () => {
    assert.equal(
      (
        await post('/api/challenges', undefined, {
          clock: { initialSeconds: 600, incrementSeconds: 0 },
          colour: 'white',
        })
      ).status,
      401,
    );
    const id = await make({ clock: { initialSeconds: 600, incrementSeconds: 0 }, colour: 'white' });
    assert.equal((await post(`/api/challenges/${id}/accept`, undefined)).status, 401);
    const forged = await fetch(`${base}/api/challenges/${id}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', 'x-test-user': 'bob' },
      body: '{}',
    });
    assert.equal(forged.status, 403);
    assert.equal((await view(id)).status, 'open');
  });

  test('accepting starts the game under the challenge’s id, with the creator’s colour', async () => {
    const id = await make({
      fen: BLACK_TO_MOVE,
      clock: { initialSeconds: 300, incrementSeconds: 3 },
      colour: 'black',
    });
    assert.equal((await post(`/api/challenges/${id}/accept`, 'alice')).status, 409, 'not your own');
    const accepted = await post(`/api/challenges/${id}/accept`, 'bob');
    assert.deepEqual(await accepted.json(), { gameId: id });
    const game = (await (await fetch(`${base}/api/games/${id}`)).json()) as GameView;
    assert.deepEqual(game.players, { white: 'bob', black: 'alice' });
    assert.equal(game.initialFen, BLACK_TO_MOVE);
    assert.deepEqual([game.clock.initialSeconds, game.clock.incrementSeconds], [300, 3]);
    assert.equal((await view(id)).status, 'accepted');
    assert.equal((await post(`/api/challenges/${id}/accept`, 'carol')).status, 409, 'taken');
  });

  test('a random colour is settled when the challenge is accepted', async () => {
    coin = false;
    const id = await make({ clock: { initialSeconds: 600, incrementSeconds: 0 }, colour: 'random' });
    await post(`/api/challenges/${id}/accept`, 'bob');
    const game = (await (await fetch(`${base}/api/games/${id}`)).json()) as GameView;
    assert.deepEqual(game.players, { white: 'bob', black: 'alice' });
    coin = true;
  });

  test('a cancelled or lapsed challenge cannot be accepted', async () => {
    const cancelled = await make({ clock: { initialSeconds: 600, incrementSeconds: 0 }, colour: 'white' });
    assert.equal((await post(`/api/challenges/${cancelled}/cancel`, 'bob')).status, 409, 'only its creator');
    assert.equal((await post(`/api/challenges/${cancelled}/cancel`, 'alice')).status, 200);
    assert.equal((await view(cancelled)).status, 'cancelled');
    assert.equal((await post(`/api/challenges/${cancelled}/accept`, 'bob')).status, 409);

    const lapsed = await make({ clock: { initialSeconds: 600, incrementSeconds: 0 }, colour: 'white' });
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
