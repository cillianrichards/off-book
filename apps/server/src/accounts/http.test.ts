// Signing in with Lichess through the server's own addresses (P2-02), against a fake Lichess that checks the
// PKCE challenge as the real one does.

import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { after, before, describe, test } from 'node:test';

import { Bus } from '../bus.ts';
import { GameService } from '../game/index.ts';
import { silentLog } from '../log.ts';
import { type RunningServer, startServer } from '../server.ts';
import { FakeLichess } from '../testing/fake-lichess.ts';
import { MemoryAccountStore } from '../testing/memory-accounts.ts';
import { MemoryGameStore } from '../testing/memory-store.ts';
import { realTime } from '../time.ts';
import { accountRoutes, devSignInAllowed, sessionAuthenticate } from './http.ts';
import { SignIn } from './sign-in.ts';

const PUBLIC = 'http://localhost:5173';
let serial = 0;

describe('signing in with Lichess', () => {
  let server: RunningServer;
  let base: string;
  let lichess: FakeLichess;
  let store: MemoryAccountStore;
  let signIn: SignIn;

  before(async () => {
    lichess = new FakeLichess();
    store = new MemoryAccountStore();
    const newUserId = () => `user${(serial += 1)}`;
    signIn = new SignIn({ store, lichess, publicUrl: PUBLIC, time: realTime, log: silentLog, newUserId });
    const games = new GameService({
      time: realTime,
      log: silentLog,
      store: new MemoryGameStore(),
      bus: new Bus(silentLog),
    });
    server = await startServer({
      port: 0,
      host: '127.0.0.1',
      games,
      authenticate: sessionAuthenticate(signIn),
      log: silentLog,
      routes: [accountRoutes({ signIn, store, publicUrl: PUBLIC, newUserId, now: () => Date.now() })],
    });
    base = `http://127.0.0.1:${server.port}`;
  });

  after(async () => {
    await server.close();
  });

  /** Cookies set by a response, by name. */
  const cookiesOf = (response: Response) =>
    Object.fromEntries(
      response.headers.getSetCookie().map(line => {
        const [pair = ''] = line.split(';');
        const [name = '', ...value] = pair.split('=');
        return [name, decodeURIComponent(value.join('='))];
      }),
    );
  const get = (path: string, cookie = '') =>
    fetch(`${base}${path}`, { redirect: 'manual', headers: { cookie } });
  const post = (path: string, body: unknown, cookie = '', headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/json', origin: PUBLIC, cookie, ...headers },
      body: JSON.stringify(body),
    });

  /** Goes to Lichess, approves as `account`, and comes back: the callback's response. */
  async function viaLichess(account: { id: string; email?: string | null }, returnTo = '/') {
    const started = await get(`/auth/lichess?returnTo=${encodeURIComponent(returnTo)}`);
    assert.equal(started.status, 302);
    const location = started.headers.get('location') ?? '';
    const { code, state } = lichess.approve(location, account);
    const stateCookie = cookiesOf(started).off_book_oauth_state;
    return get(`/auth/lichess/callback?code=${code}&state=${state}`, `off_book_oauth_state=${stateCookie}`);
  }

  test('sends the player to Lichess with PKCE and the email scope', async () => {
    const response = await get('/auth/lichess?returnTo=/abcd1234');
    const url = new URL(response.headers.get('location') ?? '');
    assert.equal(url.origin + url.pathname, 'https://lichess.org/oauth');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('client_id'), 'localhost:5173');
    assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:5173/auth/lichess/callback');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.match(url.searchParams.get('code_challenge') ?? '', /^[A-Za-z0-9_-]{43}$/);
    assert.equal(url.searchParams.get('scope'), 'email:read');
    const cookie = response.headers.getSetCookie()[0] ?? '';
    assert.match(cookie, /^off_book_oauth_state=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600$/);
    assert.equal(cookiesOf(response).off_book_oauth_state, url.searchParams.get('state'));
  });

  test('a first sign-in chooses a handle, then is signed in, and the Lichess token is revoked', async () => {
    const back = await viaLichess({ id: 'firstcomer', email: 'first@example.org' }, '/abcd1234');
    assert.equal(back.status, 302);
    assert.equal(back.headers.get('location'), '/sign-up?returnTo=%2Fabcd1234');
    assert.equal(lichess.revoked.length > 0, true, 'Off Book keeps no Lichess token');
    const signUp = `off_book_sign_up=${cookiesOf(back).off_book_sign_up}`;

    assert.deepEqual(await (await get('/api/account', signUp)).json(), {
      user: null,
      signUpPending: true,
      devSignIn: false,
    });
    assert.equal((await post('/api/sign-up', { handle: 'Admin' }, signUp)).status, 400);
    assert.deepEqual(await (await post('/api/sign-up', { handle: '9lives' }, signUp)).json(), {
      error: 'start',
    });

    const done = await post('/api/sign-up', { handle: 'FirstComer' }, signUp);
    assert.equal(done.status, 200);
    const session = `off_book_session=${cookiesOf(done).off_book_session}`;
    assert.match(
      done.headers.getSetCookie().join('\n'),
      /off_book_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=31536000/,
    );
    const account = (await (await get('/api/account', session)).json()) as {
      user: { id: string; handle: string };
    };
    assert.equal(account.user.handle, 'FirstComer');
    assert.equal((await store.userById(account.user.id))?.email, 'first@example.org');

    // The sign-up is used up.
    assert.equal((await post('/api/sign-up', { handle: 'Another' }, signUp)).status, 410);
  });

  test('a signed-in player reads and sets their game preferences (P2-23, P2-25)', async () => {
    const first = await viaLichess({ id: 'chooser' });
    const signUp = `off_book_sign_up=${cookiesOf(first).off_book_sign_up}`;
    const signedUp = await post('/api/sign-up', { handle: 'Chooser' }, signUp);
    const session = `off_book_session=${cookiesOf(signedUp).off_book_session}`;
    assert.equal((await get('/api/preferences')).status, 401);
    assert.deepEqual(await (await get('/api/preferences', session)).json(), {
      autoThreefold: 'always',
      takeback: 'always',
    });
    const put = (body: unknown, origin = PUBLIC) =>
      fetch(`${base}/api/preferences`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', origin, cookie: session },
        body: JSON.stringify(body),
      });
    assert.equal((await put({ autoThreefold: 'time', takeback: 'casual' })).status, 200);
    assert.deepEqual(await (await get('/api/preferences', session)).json(), {
      autoThreefold: 'time',
      takeback: 'casual',
    });
    assert.equal((await put({ autoThreefold: 'sometimes', takeback: 'casual' })).status, 400);
    assert.equal(
      (await put({ autoThreefold: 'never', takeback: 'never' }, 'https://evil.example')).status,
      403,
    );
    assert.equal(
      ((await (await get('/api/preferences', session)).json()) as { autoThreefold: string }).autoThreefold,
      'time',
    );
  });

  test('a returning player is signed in straight away, with their email refreshed', async () => {
    const first = await viaLichess({ id: 'returner', email: 'old@example.org' });
    const signUp = `off_book_sign_up=${cookiesOf(first).off_book_sign_up}`;
    const user = (
      (await (await post('/api/sign-up', { handle: 'Returner' }, signUp)).json()) as { user: { id: string } }
    ).user;

    const again = await viaLichess({ id: 'returner', email: null }, '/xyzw9876');
    assert.equal(again.headers.get('location'), '/xyzw9876');
    const session = cookiesOf(again).off_book_session;
    assert.ok(session);
    assert.equal(await signIn.userOf(session), user.id);
    assert.equal((await store.userById(user.id))?.email, null, 'the account no longer has one on Lichess');
  });

  test('refuses a handle someone has, in any case', async () => {
    const first = await viaLichess({ id: 'taker' });
    await post(
      '/api/sign-up',
      { handle: 'Popular' },
      `off_book_sign_up=${cookiesOf(first).off_book_sign_up}`,
    );
    const second = await viaLichess({ id: 'latecomer' });
    const response = await post(
      '/api/sign-up',
      { handle: 'POPULAR' },
      `off_book_sign_up=${cookiesOf(second).off_book_sign_up}`,
    );
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'taken' });
  });

  test('a sign-in fails safely when cancelled, forged or refused', async () => {
    const started = await get('/auth/lichess');
    const { code, state } = lichess.approve(started.headers.get('location') ?? '', { id: 'victim' });
    // Finished in a browser that never started it: the state cookie is missing.
    const forged = await get(`/auth/lichess/callback?code=${code}&state=${state}`);
    assert.equal(forged.headers.get('location'), '/?signIn=mismatch');
    // The same state cannot be used twice.
    const replay = await get(
      `/auth/lichess/callback?code=${code}&state=${state}`,
      `off_book_oauth_state=${state}`,
    );
    assert.equal(replay.headers.get('location'), '/?signIn=expired');

    const cancelled = await get('/auth/lichess');
    const cancelledState = cookiesOf(cancelled).off_book_oauth_state;
    const denied = await get(
      `/auth/lichess/callback?error=access_denied&state=${cancelledState}`,
      `off_book_oauth_state=${cancelledState}`,
    );
    assert.equal(denied.headers.get('location'), '/?signIn=cancelled');

    lichess.failNext = true;
    const down = await viaLichess({ id: 'unlucky' });
    assert.equal(down.headers.get('location'), '/?signIn=lichess');
  });

  test('returns only to a page on this site', async () => {
    for (const returnTo of ['//evil.example', 'https://evil.example', '/\\evil.example', 'nowhere']) {
      const back = await viaLichess({ id: `wanderer${returnTo.length}` }, returnTo);
      assert.equal(back.headers.get('location'), '/sign-up?returnTo=%2F', returnTo);
    }
  });

  test('changes nothing for a request from another site, or not sent as JSON', async () => {
    const first = await viaLichess({ id: 'guarded' });
    const signUp = `off_book_sign_up=${cookiesOf(first).off_book_sign_up}`;
    assert.equal(
      (await post('/api/sign-up', { handle: 'Guarded' }, signUp, { origin: 'https://evil.example' })).status,
      403,
    );
    assert.equal(
      (await post('/api/sign-up', { handle: 'Guarded' }, signUp, { 'content-type': 'text/plain' })).status,
      403,
    );
    assert.equal(
      (await post('/api/sign-up', { handle: 'Guarded' }, signUp)).status,
      200,
      'still waiting, untouched',
    );
  });

  test('signing out ends the session, and a closed account’s sessions stop working', async () => {
    const first = await viaLichess({ id: 'leaver' });
    const done = await post(
      '/api/sign-up',
      { handle: 'Leaver' },
      `off_book_sign_up=${cookiesOf(first).off_book_sign_up}`,
    );
    const session = cookiesOf(done).off_book_session ?? '';
    assert.ok(await signIn.userOf(session));
    const out = await post('/api/sign-out', {}, `off_book_session=${session}`);
    assert.match(out.headers.getSetCookie()[0] ?? '', /^off_book_session=; .*Max-Age=0/);
    assert.equal(await signIn.userOf(session), undefined);

    const other = await viaLichess({ id: 'closer' });
    const made = await post(
      '/api/sign-up',
      { handle: 'Closer' },
      `off_book_sign_up=${cookiesOf(other).off_book_sign_up}`,
    );
    const closer = cookiesOf(made).off_book_session ?? '';
    const userId = (await signIn.userOf(closer)) ?? '';
    store.close(userId);
    assert.equal(await signIn.userOf(closer), undefined);
  });

  test('the WebSocket knows a player by their session cookie', async () => {
    const first = await viaLichess({ id: 'socketeer' });
    const done = await post(
      '/api/sign-up',
      { handle: 'Socketeer' },
      `off_book_sign_up=${cookiesOf(first).off_book_sign_up}`,
    );
    const session = cookiesOf(done).off_book_session ?? '';
    const authenticate = sessionAuthenticate(signIn);
    const request = (cookie: string) => ({ headers: { cookie } }) as unknown as IncomingMessage;
    assert.equal(
      await authenticate(request(`theme=dark; off_book_session=${session}`)),
      await signIn.userOf(session),
    );
    assert.equal(await authenticate(request('off_book_session=forged')), undefined);
    assert.equal(await authenticate(request('')), undefined);
  });

  test('has no development sign-in unless enabled', async () => {
    // Nothing answers there: the server refuses a POST to an address it does not know.
    assert.equal((await post('/auth/dev', { handle: 'tester' })).status, 405);
  });
});

describe('the development sign-in (P2-20)', () => {
  test('is allowed only when enabled, and only on a local stack', () => {
    assert.equal(devSignInAllowed('1', 'http://localhost:5173'), true);
    assert.equal(devSignInAllowed('1', 'http://127.0.0.1:8080'), true);
    assert.equal(devSignInAllowed(undefined, 'http://localhost:5173'), false);
    assert.equal(devSignInAllowed('1', 'https://ca-offbook-staging.example.azurecontainerapps.io'), false);
  });

  test('signs in as a test user by handle, making it the first time', async () => {
    const store = new MemoryAccountStore();
    const lichess = new FakeLichess();
    let next = 0;
    const newUserId = () => `dev${(next += 1)}`;
    const signIn = new SignIn({
      store,
      lichess,
      publicUrl: PUBLIC,
      time: realTime,
      log: silentLog,
      newUserId,
    });
    const games = new GameService({
      time: realTime,
      log: silentLog,
      store: new MemoryGameStore(),
      bus: new Bus(silentLog),
    });
    const server = await startServer({
      port: 0,
      host: '127.0.0.1',
      games,
      authenticate: sessionAuthenticate(signIn),
      log: silentLog,
      routes: [
        accountRoutes({
          signIn,
          store,
          publicUrl: PUBLIC,
          devSignIn: true,
          newUserId,
          now: () => Date.now(),
        }),
      ],
    });
    try {
      const signInAs = (handle: string) =>
        fetch(`http://127.0.0.1:${server.port}/auth/dev`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: PUBLIC },
          body: JSON.stringify({ handle }),
        });
      const first = (await (await signInAs('alice')).json()) as { user: { id: string } };
      const again = (await (await signInAs('ALICE')).json()) as { user: { id: string } };
      assert.equal(first.user.id, again.user.id, 'the same test user both times');
      assert.equal((await signInAs('no good')).status, 400);
      const account = await fetch(`http://127.0.0.1:${server.port}/api/account`);
      assert.equal(((await account.json()) as { devSignIn: boolean }).devSignIn, true);
    } finally {
      await server.close();
    }
  });
});
