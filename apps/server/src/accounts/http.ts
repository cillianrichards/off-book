// The accounts module's addresses (P2-02):
//   GET  /auth/lichess?returnTo=/x   off to Lichess to sign in
//   GET  /auth/lichess/callback      back from Lichess: signed in, or on to choosing a handle
//   GET  /api/account                who is signed in, if anyone
//   POST /api/sign-up {handle}       a first sign-in's chosen handle
//   POST /api/sign-out
//   POST /auth/dev {handle}          the development sign-in, only on a local stack that enables it (P2-20)
//   GET  /api/users/:id              a player's handle, as others see it

import type { IncomingMessage } from 'node:http';

import {
  clearCookie,
  cookie,
  fromOwnPages,
  json,
  readJson,
  redirect,
  type Routes,
  setCookie,
} from '../http.ts';
import type { AutoThreefold, Preferences, TakebackPreference } from '@off-book/protocol';

import type { Authenticate } from '../server.ts';
import { checkHandle } from './handle.ts';
import { safeReturn, SESSION_MS, SIGN_UP_MS, type SignIn } from './sign-in.ts';
import type { AccountStore } from './store.ts';

export const SESSION_COOKIE = 'off_book_session';
const STATE_COOKIE = 'off_book_oauth_state';
const SIGN_UP_COOKIE = 'off_book_sign_up';
/** How long the OAuth state cookie lives, in seconds. */
const STATE_SECONDS = 600;

/** Every cookie the server sets, and for how long, which the privacy notice must list (X-05). */
export const COOKIES: readonly { readonly name: string; readonly seconds: number }[] = [
  { name: SESSION_COOKIE, seconds: SESSION_MS / 1000 },
  { name: STATE_COOKIE, seconds: STATE_SECONDS },
  { name: SIGN_UP_COOKIE, seconds: SIGN_UP_MS / 1000 },
];

export interface AccountRoutesOptions {
  readonly signIn: SignIn;
  readonly store: AccountStore;
  readonly publicUrl: string;
  readonly lichessUrl?: string;
  /** Whether the development sign-in is on: only ever on a local stack (see devSignInAllowed). */
  readonly devSignIn?: boolean;
  readonly newUserId: () => string;
  readonly now: () => number;
}

/** The development sign-in is refused anywhere but a local stack, whatever the setting says. */
export function devSignInAllowed(setting: string | undefined, publicUrl: string): boolean {
  const { hostname } = new URL(publicUrl);
  return setting === '1' && (hostname === 'localhost' || hostname === '127.0.0.1');
}

export function accountRoutes(options: AccountRoutesOptions): Routes {
  const { signIn, store, publicUrl } = options;
  const secure = new URL(publicUrl).protocol === 'https:';
  const session = (value: string) => setCookie(SESSION_COOKIE, value, SESSION_MS / 1000, secure);

  return async (request, response, url) => {
    const path = url.pathname;
    const method = request.method ?? 'GET';

    if (path === '/auth/lichess' && method === 'GET') {
      const { location, state } = signIn.start(url.searchParams.get('returnTo') ?? '/', options.lichessUrl);
      redirect(response, location, [setCookie(STATE_COOKIE, state, STATE_SECONDS, secure)]);
      return true;
    }

    if (path === '/auth/lichess/callback' && method === 'GET') {
      const result = await signIn.callback(url.searchParams, cookie(request, STATE_COOKIE));
      const cleared = clearCookie(STATE_COOKIE, secure);
      if (result.kind === 'signedIn') redirect(response, result.returnTo, [cleared, session(result.session)]);
      else if (result.kind === 'chooseHandle')
        redirect(response, `/sign-up?returnTo=${encodeURIComponent(result.returnTo)}`, [
          cleared,
          setCookie(SIGN_UP_COOKIE, result.signUp, SIGN_UP_MS / 1000, secure),
        ]);
      else redirect(response, `/?signIn=${result.reason}`, [cleared]);
      return true;
    }

    if (path === '/api/account' && (method === 'GET' || method === 'HEAD')) {
      const userId = await signIn.userOf(cookie(request, SESSION_COOKIE));
      const user = userId === undefined ? undefined : await store.userById(userId);
      json(response, 200, {
        user: user === undefined ? null : { id: user.id, handle: user.handle },
        signUpPending: user === undefined && (await signIn.pending(cookie(request, SIGN_UP_COOKIE))),
        devSignIn: options.devSignIn === true,
      });
      return true;
    }

    // A player's game preferences (P2-23, P2-25), as lila's "Game behaviour" settings.
    if (path === '/api/preferences' && (method === 'GET' || method === 'PUT')) {
      const userId = await signIn.userOf(cookie(request, SESSION_COOKIE));
      if (userId === undefined) {
        json(response, 401, { error: 'Sign in to set preferences' });
        return true;
      }
      if (method === 'GET') {
        json(response, 200, await store.preferences(userId));
        return true;
      }
      if (!fromOwnPages(request, publicUrl)) return refuse(response);
      const preferences = parsePreferences(await readJson(request));
      if (preferences === undefined) {
        json(response, 400, { error: 'Not a set of preferences' });
        return true;
      }
      await store.setPreferences(userId, preferences, options.now());
      json(response, 200, preferences);
      return true;
    }

    const userPath = /^\/api\/users\/([0-9A-Za-z_-]{1,32})$/.exec(path);
    if (userPath !== null && (method === 'GET' || method === 'HEAD')) {
      const found = await store.userById(userPath[1] ?? '');
      if (found === undefined) json(response, 404, { error: 'No such player' });
      else json(response, 200, { id: found.id, handle: found.handle });
      return true;
    }

    if (path === '/api/sign-up' && method === 'POST') {
      if (!fromOwnPages(request, publicUrl)) return refuse(response);
      const body = (await readJson(request)) as { handle?: unknown } | undefined;
      const handle = typeof body?.handle === 'string' ? body.handle : '';
      const result = await signIn.complete(cookie(request, SIGN_UP_COOKIE), handle);
      if (!result.ok) {
        const status = result.reason === 'expired' ? 410 : result.reason === 'taken' ? 409 : 400;
        json(response, status, { error: result.reason });
        return true;
      }
      json(response, 200, { user: { id: result.user.id, handle: result.user.handle } }, [
        session(result.session),
        clearCookie(SIGN_UP_COOKIE, secure),
      ]);
      return true;
    }

    if (path === '/api/sign-out' && method === 'POST') {
      if (!fromOwnPages(request, publicUrl)) return refuse(response);
      await signIn.signOut(cookie(request, SESSION_COOKIE));
      json(response, 200, {}, [clearCookie(SESSION_COOKIE, secure)]);
      return true;
    }

    if (path === '/auth/dev' && method === 'POST') {
      if (options.devSignIn !== true) return false;
      if (!fromOwnPages(request, publicUrl)) return refuse(response);
      const body = (await readJson(request)) as { handle?: unknown } | undefined;
      const handle = typeof body?.handle === 'string' ? body.handle : '';
      if (!checkHandle(handle).ok) {
        json(response, 400, { error: 'handle' });
        return true;
      }
      let user = await store.userByHandle(handle);
      if (user === undefined) {
        await store.createUser({ id: options.newUserId(), handle, email: null, createdAt: options.now() });
        user = await store.userByHandle(handle);
      }
      if (user === undefined) throw new Error('The development user was not created');
      json(response, 200, { user: { id: user.id, handle: user.handle } }, [
        session(await signIn.sessionFor(user.id)),
      ]);
      return true;
    }

    if (
      path === '/auth/lichess' ||
      path === '/auth/lichess/callback' ||
      path === '/api/account' ||
      path === '/api/sign-up' ||
      path === '/api/sign-out'
    ) {
      json(response, 405, { error: 'Method not allowed' });
      return true;
    }
    return false;
  };
}

/** Who a WebSocket or request belongs to, by its session cookie. */
export function sessionAuthenticate(signIn: SignIn): Authenticate {
  return async (request: IncomingMessage) => signIn.userOf(cookie(request, SESSION_COOKIE));
}

function refuse(response: Parameters<Routes>[1]): true {
  json(response, 403, { error: 'Not from this site' });
  return true;
}

export { safeReturn };

/** A complete set of preferences with lila's choices, or undefined for anything else. */
export function parsePreferences(value: unknown): Preferences | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { autoThreefold, takeback } = value as { autoThreefold?: unknown; takeback?: unknown };
  const threefolds: readonly unknown[] = ['always', 'time', 'never'];
  const takebacks: readonly unknown[] = ['always', 'casual', 'never'];
  if (!threefolds.includes(autoThreefold) || !takebacks.includes(takeback)) return undefined;
  return { autoThreefold: autoThreefold as AutoThreefold, takeback: takeback as TakebackPreference };
}
