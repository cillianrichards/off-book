// The accounts module's tables in PostgreSQL (P2-02). The schema belongs to the migrations.

import type { Pool } from 'pg';

import {
  type AutoThreefold,
  DEFAULT_PREFERENCES,
  type Preferences,
  type TakebackPreference,
} from '@off-book/protocol';

import type { AccountStore, Created, NewUser, Provider, SignUp, User } from './store.ts';

interface UserRow {
  id: string;
  handle: string;
  email: string | null;
  status: 'active' | 'closed';
  created_at: Date;
}

const UNIQUE_VIOLATION = '23505';
const USER_COLUMNS = 'users.id, users.handle, users.email, users.status, users.created_at';

const user = (row: UserRow): User => ({
  id: row.id,
  handle: row.handle,
  email: row.email,
  status: row.status,
  createdAt: row.created_at.getTime(),
});

export class PostgresAccountStore implements AccountStore {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async userById(id: string): Promise<User | undefined> {
    const { rows } = await this.#pool.query<UserRow>(`select ${USER_COLUMNS} from users where id = $1`, [id]);
    return rows[0] === undefined ? undefined : user(rows[0]);
  }

  async userByHandle(handle: string): Promise<User | undefined> {
    const { rows } = await this.#pool.query<UserRow>(
      `select ${USER_COLUMNS} from users where lower(handle) = lower($1)`,
      [handle],
    );
    return rows[0] === undefined ? undefined : user(rows[0]);
  }

  async userByIdentity(provider: Provider, accountId: string): Promise<User | undefined> {
    const { rows } = await this.#pool.query<UserRow>(
      `select ${USER_COLUMNS} from identity join users on users.id = identity.user_id
       where identity.provider = $1 and identity.provider_account_id = $2`,
      [provider, accountId],
    );
    return rows[0] === undefined ? undefined : user(rows[0]);
  }

  async createUser(input: NewUser): Promise<Created> {
    const client = await this.#pool.connect();
    try {
      await client.query('begin');
      await client.query('insert into users (id, handle, email, created_at) values ($1, $2, $3, $4)', [
        input.id,
        input.handle,
        input.email,
        new Date(input.createdAt),
      ]);
      if (input.identity !== undefined) {
        await client.query(
          'insert into identity (provider, provider_account_id, user_id, linked_at) values ($1, $2, $3, $4)',
          [input.identity.provider, input.identity.accountId, input.id, new Date(input.createdAt)],
        );
      }
      await client.query('commit');
      return 'created';
    } catch (error) {
      await client.query('rollback');
      const { code, constraint } = error as { code?: string; constraint?: string };
      if (code !== UNIQUE_VIOLATION) throw error;
      if (constraint === 'users_handle_lower') return 'handleTaken';
      if (constraint === 'identity_pkey') return 'identityTaken';
      return 'duplicateId';
    } finally {
      client.release();
    }
  }

  async setEmail(userId: string, email: string | null): Promise<void> {
    await this.#pool.query('update users set email = $2 where id = $1', [userId, email]);
  }

  async preferences(userId: string): Promise<Preferences> {
    const { rows } = await this.#pool.query<{ auto_threefold: AutoThreefold; takeback: TakebackPreference }>(
      'select auto_threefold, takeback from preference where user_id = $1',
      [userId],
    );
    const [row] = rows;
    return row === undefined
      ? DEFAULT_PREFERENCES
      : { autoThreefold: row.auto_threefold, takeback: row.takeback };
  }

  async setPreferences(userId: string, preferences: Preferences, now: number): Promise<void> {
    await this.#pool.query(
      `insert into preference (user_id, auto_threefold, takeback, updated_at) values ($1, $2, $3, $4)
       on conflict (user_id) do update set auto_threefold = $2, takeback = $3, updated_at = $4`,
      [userId, preferences.autoThreefold, preferences.takeback, new Date(now)],
    );
  }

  async consecutiveAborts(userIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const { rows } = await this.#pool.query<{ id: string; consecutive_aborts: number }>(
      'select id, consecutive_aborts from users where id = any($1)',
      [userIds],
    );
    return new Map(rows.map(row => [row.id, row.consecutive_aborts]));
  }

  async countAbort(userId: string): Promise<void> {
    await this.#pool.query('update users set consecutive_aborts = consecutive_aborts + 1 where id = $1', [
      userId,
    ]);
  }

  async resetAborts(userIds: readonly string[]): Promise<void> {
    await this.#pool.query('update users set consecutive_aborts = 0 where id = any($1)', [userIds]);
  }

  async createSession(session: {
    tokenSha256: string;
    userId: string;
    createdAt: number;
    expiresAt: number;
  }): Promise<void> {
    await this.#pool.query(
      'insert into session (token_sha256, user_id, created_at, expires_at) values ($1, $2, $3, $4)',
      [session.tokenSha256, session.userId, new Date(session.createdAt), new Date(session.expiresAt)],
    );
  }

  async sessionUser(tokenSha256: string, now: number): Promise<string | undefined> {
    const { rows } = await this.#pool.query<{ user_id: string }>(
      `select session.user_id from session join users on users.id = session.user_id
       where session.token_sha256 = $1 and session.expires_at > $2 and users.status = 'active'`,
      [tokenSha256, new Date(now)],
    );
    return rows[0]?.user_id;
  }

  async deleteSession(tokenSha256: string): Promise<void> {
    await this.#pool.query('delete from session where token_sha256 = $1', [tokenSha256]);
  }

  async createSignUp(tokenSha256: string, signUp: SignUp): Promise<void> {
    await this.#pool.query(
      `insert into sign_up (token_sha256, provider, provider_account_id, email, expires_at)
       values ($1, $2, $3, $4, $5)`,
      [tokenSha256, signUp.provider, signUp.accountId, signUp.email, new Date(signUp.expiresAt)],
    );
  }

  async signUp(tokenSha256: string, now: number): Promise<SignUp | undefined> {
    const { rows } = await this.#pool.query<{
      provider: Provider;
      provider_account_id: string;
      email: string | null;
      expires_at: Date;
    }>(
      `select provider, provider_account_id, email, expires_at from sign_up
       where token_sha256 = $1 and expires_at > $2`,
      [tokenSha256, new Date(now)],
    );
    const row = rows[0];
    return row === undefined
      ? undefined
      : {
          provider: row.provider,
          accountId: row.provider_account_id,
          email: row.email,
          expiresAt: row.expires_at.getTime(),
        };
  }

  async deleteSignUp(tokenSha256: string): Promise<void> {
    await this.#pool.query('delete from sign_up where token_sha256 = $1', [tokenSha256]);
  }
}
