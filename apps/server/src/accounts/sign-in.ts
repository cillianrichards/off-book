// Signing in with Lichess (P2-02): OAuth 2 with PKCE, as Lichess asks of a public client, then Off Book's own
// session. The Lichess token is used once, to read the account id and email, and then revoked (D-09, D-17).
//
// A first sign-in makes no account straight away: the player chooses a handle first (decided 16 December
// 2026), so the Lichess account waits in a short-lived sign-up until they have.
//
// The OAuth `state` is also set as a cookie and must match on the way back, so nobody can finish a sign-in
// in another person's browser. Attempts in flight live in memory: a restart in the middle of one only means
// signing in again.

import { createHash, randomBytes, randomInt } from 'node:crypto';

import type { Log } from '../log.ts';
import type { Time } from '../time.ts';
import { checkHandle, type HandleCheck } from './handle.ts';
import type { LichessApi } from './lichess.ts';
import type { AccountStore, User } from './store.ts';

/** How long a session lasts. */
export const SESSION_MS = 365 * 24 * 60 * 60 * 1000;
/** How long a first sign-in may wait for a handle, and an OAuth attempt for Lichess's answer. */
export const SIGN_UP_MS = 30 * 60 * 1000;
const ATTEMPT_MS = 10 * 60 * 1000;

export interface SignInOptions {
  readonly store: AccountStore;
  readonly lichess: LichessApi;
  /** The site's own address, which Lichess sends the player back to. */
  readonly publicUrl: string;
  readonly time: Time;
  readonly log: Log;
  readonly newUserId: () => string;
}

export type Callback =
  | { readonly kind: 'signedIn'; readonly session: string; readonly returnTo: string }
  | { readonly kind: 'chooseHandle'; readonly signUp: string; readonly returnTo: string }
  | { readonly kind: 'failed'; readonly reason: 'cancelled' | 'expired' | 'mismatch' | 'lichess' };

export type Completed =
  | { readonly ok: true; readonly session: string; readonly user: User }
  | {
      readonly ok: false;
      readonly reason: 'expired' | 'taken' | Exclude<HandleCheck, { ok: true }>['reason'];
    };

interface Attempt {
  readonly verifier: string;
  readonly returnTo: string;
  readonly expiresAt: number;
}

export class SignIn {
  readonly #options: SignInOptions;
  readonly #attempts = new Map<string, Attempt>();

  constructor(options: SignInOptions) {
    this.#options = options;
  }

  get clientId(): string {
    return new URL(this.#options.publicUrl).host;
  }

  get redirectUri(): string {
    return new URL('/auth/lichess/callback', this.#options.publicUrl).toString();
  }

  /** Where to send the browser to ask Lichess, and the state to keep in a cookie meanwhile. */
  start(returnTo: string, lichessBase = 'https://lichess.org'): { location: string; state: string } {
    const now = this.#options.time.now();
    for (const [state, attempt] of this.#attempts) if (attempt.expiresAt <= now) this.#attempts.delete(state);
    const state = token();
    const verifier = token();
    this.#attempts.set(state, { verifier, returnTo: safeReturn(returnTo), expiresAt: now + ATTEMPT_MS });
    const url = new URL('/oauth', lichessBase);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      scope: 'email:read',
      state,
    }).toString();
    return { location: url.toString(), state };
  }

  /** Lichess's answer: a session for a known player, or a sign-up waiting for a handle. */
  async callback(query: URLSearchParams, stateCookie: string | undefined): Promise<Callback> {
    const state = query.get('state') ?? '';
    const attempt = this.#attempts.get(state);
    this.#attempts.delete(state);
    if (query.get('error') !== null) return { kind: 'failed', reason: 'cancelled' };
    if (attempt === undefined || attempt.expiresAt <= this.#options.time.now())
      return { kind: 'failed', reason: 'expired' };
    if (stateCookie !== state) return { kind: 'failed', reason: 'mismatch' };
    const code = query.get('code');
    if (code === null || code === '') return { kind: 'failed', reason: 'lichess' };

    const { lichess, store, time, log } = this.#options;
    let accountId: string;
    let email: string | null;
    try {
      const accessToken = await lichess.token({
        code,
        codeVerifier: attempt.verifier,
        redirectUri: this.redirectUri,
        clientId: this.clientId,
      });
      try {
        accountId = (await lichess.account(accessToken)).id;
        email = await lichess.email(accessToken);
      } finally {
        await lichess.revoke(accessToken).catch(() => {});
      }
    } catch (error) {
      log.warn('Lichess sign-in failed', { error: error instanceof Error ? error.message : String(error) });
      return { kind: 'failed', reason: 'lichess' };
    }

    const known = await store.userByIdentity('lichess', accountId);
    if (known !== undefined) {
      if (known.status !== 'active') return { kind: 'failed', reason: 'lichess' };
      if (known.email !== email) await store.setEmail(known.id, email);
      return { kind: 'signedIn', session: await this.#newSession(known.id), returnTo: attempt.returnTo };
    }
    const signUp = token();
    await store.createSignUp(sha256(signUp), {
      provider: 'lichess',
      accountId,
      email,
      expiresAt: time.now() + SIGN_UP_MS,
    });
    return { kind: 'chooseHandle', signUp, returnTo: attempt.returnTo };
  }

  /** Whether a sign-up is still waiting for its handle. */
  async pending(signUp: string | undefined): Promise<boolean> {
    return (
      signUp !== undefined &&
      (await this.#options.store.signUp(sha256(signUp), this.#options.time.now())) !== undefined
    );
  }

  /** Makes the account with the chosen handle, and signs its player in. */
  async complete(signUp: string | undefined, handle: string): Promise<Completed> {
    const { store, time, newUserId } = this.#options;
    const waiting = signUp === undefined ? undefined : await store.signUp(sha256(signUp), time.now());
    if (signUp === undefined || waiting === undefined) return { ok: false, reason: 'expired' };
    const checked = checkHandle(handle);
    if (!checked.ok) return { ok: false, reason: checked.reason };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const id = newUserId();
      const created = await store.createUser({
        id,
        handle,
        email: waiting.email,
        createdAt: time.now(),
        identity: { provider: waiting.provider, accountId: waiting.accountId },
      });
      if (created === 'duplicateId') continue;
      if (created === 'handleTaken') return { ok: false, reason: 'taken' };
      await store.deleteSignUp(sha256(signUp));
      // Someone finished the same Lichess account's sign-up in another tab: sign in to that account.
      const user =
        created === 'identityTaken'
          ? await store.userByIdentity(waiting.provider, waiting.accountId)
          : await store.userById(id);
      if (user === undefined) return { ok: false, reason: 'expired' };
      this.#options.log.info('account created', { user: user.id });
      return { ok: true, session: await this.#newSession(user.id), user };
    }
    throw new Error('Could not find an unused user id');
  }

  /** The user a session cookie belongs to. */
  async userOf(session: string | undefined): Promise<string | undefined> {
    if (session === undefined || session === '') return undefined;
    return this.#options.store.sessionUser(sha256(session), this.#options.time.now());
  }

  async signOut(session: string | undefined): Promise<void> {
    if (session !== undefined && session !== '') await this.#options.store.deleteSession(sha256(session));
  }

  /** A session for a user, without Lichess: for the development sign-in only (P2-20). */
  async sessionFor(userId: string): Promise<string> {
    return this.#newSession(userId);
  }

  async #newSession(userId: string): Promise<string> {
    const session = token();
    const now = this.#options.time.now();
    await this.#options.store.createSession({
      tokenSha256: sha256(session),
      userId,
      createdAt: now,
      expiresAt: now + SESSION_MS,
    });
    return session;
  }
}

/** Only a path on this site: never another site, so sign-in cannot be used to send players elsewhere. */
export function safeReturn(returnTo: string): string {
  return /^\/(?![/\\])[^\s]*$/.test(returnTo) ? returnTo : '/';
}

const token = (): string => randomBytes(32).toString('base64url');

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** A new user id: eight random letters and digits, like a game's. */
export function newUserId(): string {
  return Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
}
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
