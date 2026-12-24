// What the accounts module keeps (P2-02): users, the Lichess accounts linked to them, sessions, and first
// sign-ins waiting for a handle. PostgreSQL in the live server, memory in tests; both keep one contract
// (testing/accounts-contract.ts).

import type { Preferences } from '@off-book/protocol';

export type Provider = 'lichess';

export interface User {
  readonly id: string;
  readonly handle: string;
  readonly email: string | null;
  readonly status: 'active' | 'closed';
  readonly createdAt: number;
}

export interface NewUser {
  readonly id: string;
  readonly handle: string;
  readonly email: string | null;
  readonly createdAt: number;
  /** The account it signs in with; none for a development user (P2-20). */
  readonly identity?: { readonly provider: Provider; readonly accountId: string };
}

export interface SignUp {
  readonly provider: Provider;
  readonly accountId: string;
  readonly email: string | null;
  readonly expiresAt: number;
}

export type Created = 'created' | 'handleTaken' | 'identityTaken' | 'duplicateId';

export interface AccountStore {
  userById(id: string): Promise<User | undefined>;
  userByHandle(handle: string): Promise<User | undefined>;
  userByIdentity(provider: Provider, accountId: string): Promise<User | undefined>;
  /** Makes the user and links its identity together, or neither. */
  createUser(user: NewUser): Promise<Created>;
  setEmail(userId: string, email: string | null): Promise<void>;
  /** A player's game preferences, or lila's defaults if they have never set any (P2-23, P2-25). */
  preferences(userId: string): Promise<Preferences>;
  setPreferences(userId: string, preferences: Preferences, now: number): Promise<void>;

  /** Each player's consecutive aborts (P3-09), by user id. */
  consecutiveAborts(userIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  countAbort(userId: string): Promise<void>;
  resetAborts(userIds: readonly string[]): Promise<void>;

  createSession(session: {
    tokenSha256: string;
    userId: string;
    createdAt: number;
    expiresAt: number;
  }): Promise<void>;
  /** The user a session belongs to, if it exists and has not expired. */
  sessionUser(tokenSha256: string, now: number): Promise<string | undefined>;
  deleteSession(tokenSha256: string): Promise<void>;

  createSignUp(tokenSha256: string, signUp: SignUp): Promise<void>;
  signUp(tokenSha256: string, now: number): Promise<SignUp | undefined>;
  deleteSignUp(tokenSha256: string): Promise<void>;
}
