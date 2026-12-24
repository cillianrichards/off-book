// The accounts store in memory, for tests; it keeps the same contract as PostgreSQL's
// (testing/accounts-contract.ts).

import { DEFAULT_PREFERENCES, type Preferences } from '@off-book/protocol';

import type { AccountStore, Created, NewUser, Provider, SignUp, User } from '../accounts/index.ts';

export class MemoryAccountStore implements AccountStore {
  readonly #users = new Map<string, User>();
  readonly #identities = new Map<string, string>();
  readonly #sessions = new Map<string, { userId: string; expiresAt: number }>();
  readonly #signUps = new Map<string, SignUp>();
  readonly #preferences = new Map<string, Preferences>();
  readonly #aborts = new Map<string, number>();

  async consecutiveAborts(userIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    return new Map(userIds.filter(id => this.#users.has(id)).map(id => [id, this.#aborts.get(id) ?? 0]));
  }

  async countAbort(userId: string): Promise<void> {
    this.#aborts.set(userId, (this.#aborts.get(userId) ?? 0) + 1);
  }

  async resetAborts(userIds: readonly string[]): Promise<void> {
    for (const id of userIds) this.#aborts.delete(id);
  }

  async userById(id: string): Promise<User | undefined> {
    return this.#users.get(id);
  }

  async userByHandle(handle: string): Promise<User | undefined> {
    return [...this.#users.values()].find(user => user.handle.toLowerCase() === handle.toLowerCase());
  }

  async userByIdentity(provider: Provider, accountId: string): Promise<User | undefined> {
    const id = this.#identities.get(`${provider}:${accountId}`);
    return id === undefined ? undefined : this.#users.get(id);
  }

  async createUser(input: NewUser): Promise<Created> {
    if (this.#users.has(input.id)) return 'duplicateId';
    if ((await this.userByHandle(input.handle)) !== undefined) return 'handleTaken';
    const key =
      input.identity === undefined ? undefined : `${input.identity.provider}:${input.identity.accountId}`;
    if (key !== undefined && this.#identities.has(key)) return 'identityTaken';
    this.#users.set(input.id, {
      id: input.id,
      handle: input.handle,
      email: input.email,
      status: 'active',
      createdAt: input.createdAt,
    });
    if (key !== undefined) this.#identities.set(key, input.id);
    return 'created';
  }

  async setEmail(userId: string, email: string | null): Promise<void> {
    const user = this.#users.get(userId);
    if (user !== undefined) this.#users.set(userId, { ...user, email });
  }

  async preferences(userId: string): Promise<Preferences> {
    return this.#preferences.get(userId) ?? DEFAULT_PREFERENCES;
  }

  async setPreferences(userId: string, preferences: Preferences): Promise<void> {
    this.#preferences.set(userId, preferences);
  }

  /** Closes an account, as moderation will (P5); its sessions stop working. */
  close(userId: string): void {
    const user = this.#users.get(userId);
    if (user !== undefined) this.#users.set(userId, { ...user, status: 'closed' });
  }

  async createSession(session: {
    tokenSha256: string;
    userId: string;
    createdAt: number;
    expiresAt: number;
  }): Promise<void> {
    this.#sessions.set(session.tokenSha256, { userId: session.userId, expiresAt: session.expiresAt });
  }

  async sessionUser(tokenSha256: string, now: number): Promise<string | undefined> {
    const session = this.#sessions.get(tokenSha256);
    if (session === undefined || session.expiresAt <= now) return undefined;
    return this.#users.get(session.userId)?.status === 'active' ? session.userId : undefined;
  }

  async deleteSession(tokenSha256: string): Promise<void> {
    this.#sessions.delete(tokenSha256);
  }

  async createSignUp(tokenSha256: string, signUp: SignUp): Promise<void> {
    this.#signUps.set(tokenSha256, signUp);
  }

  async signUp(tokenSha256: string, now: number): Promise<SignUp | undefined> {
    const signUp = this.#signUps.get(tokenSha256);
    return signUp !== undefined && signUp.expiresAt > now ? signUp : undefined;
  }

  async deleteSignUp(tokenSha256: string): Promise<void> {
    this.#signUps.delete(tokenSha256);
  }
}
