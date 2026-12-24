// What every account store must do, run against memory always and PostgreSQL when a test database is given.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

import type { AccountStore } from '../accounts/index.ts';

const unique = () => randomBytes(4).toString('hex');
const hash = () => randomBytes(32).toString('hex');

export function accountsContract(store: () => AccountStore, made: Set<string>): void {
  const newUser = (extra: { identity?: boolean } = {}) => {
    const id = `u${unique()}`;
    made.add(id);
    return {
      id,
      handle: `p${unique()}`,
      email: `${id}@example.org`,
      createdAt: Date.UTC(2026, 11, 16),
      ...(extra.identity === false
        ? {}
        : { identity: { provider: 'lichess' as const, accountId: `l${unique()}` } }),
    };
  };

  test('creates a user with its identity, and finds it by id, handle in any case, and identity', async () => {
    const input = newUser();
    assert.equal(await store().createUser(input), 'created');
    const found = await store().userById(input.id);
    assert.deepEqual(found, {
      id: input.id,
      handle: input.handle,
      email: input.email,
      status: 'active',
      createdAt: input.createdAt,
    });
    assert.deepEqual(await store().userByHandle(input.handle.toUpperCase()), found);
    assert.deepEqual(await store().userByIdentity('lichess', input.identity?.accountId ?? ''), found);
    assert.equal(await store().userByIdentity('lichess', 'nobody-here'), undefined);
  });

  test('refuses a handle taken in any case, an identity already linked, and an id in use', async () => {
    const first = newUser();
    assert.equal(await store().createUser(first), 'created');
    assert.equal(
      await store().createUser({ ...newUser(), handle: first.handle.toUpperCase() }),
      'handleTaken',
    );
    assert.equal(await store().createUser({ ...newUser(), identity: first.identity }), 'identityTaken');
    assert.equal(await store().createUser({ ...newUser(), id: first.id }), 'duplicateId');
    // Nothing half-made by a refusal: the refused identity's handle is still free.
    const retry = newUser();
    assert.equal(await store().createUser(retry), 'created');
  });

  test('makes a user with no identity, for development sign-in', async () => {
    const input = newUser({ identity: false });
    assert.equal(await store().createUser(input), 'created');
    assert.equal((await store().userById(input.id))?.handle, input.handle);
  });

  test('updates an email, or clears it', async () => {
    const input = newUser();
    await store().createUser(input);
    await store().setEmail(input.id, null);
    assert.equal((await store().userById(input.id))?.email, null);
    await store().setEmail(input.id, 'new@example.org');
    assert.equal((await store().userById(input.id))?.email, 'new@example.org');
  });

  test('a player has lila’s default preferences until they set their own', async () => {
    const input = newUser();
    await store().createUser(input);
    assert.deepEqual(await store().preferences(input.id), { autoThreefold: 'always', takeback: 'always' });
    await store().setPreferences(input.id, { autoThreefold: 'time', takeback: 'casual' }, 1);
    assert.deepEqual(await store().preferences(input.id), { autoThreefold: 'time', takeback: 'casual' });
    await store().setPreferences(input.id, { autoThreefold: 'never', takeback: 'never' }, 2);
    assert.deepEqual(await store().preferences(input.id), { autoThreefold: 'never', takeback: 'never' });
  });

  test('counts consecutive aborts until they are reset', async () => {
    const input = newUser();
    await store().createUser(input);
    await store().countAbort(input.id);
    await store().countAbort(input.id);
    assert.deepEqual([...(await store().consecutiveAborts([input.id]))], [[input.id, 2]]);
    await store().resetAborts([input.id]);
    assert.deepEqual([...(await store().consecutiveAborts([input.id]))], [[input.id, 0]]);
  });

  test('a session names its user until it expires or is deleted', async () => {
    const input = newUser();
    await store().createUser(input);
    const token = hash();
    await store().createSession({ tokenSha256: token, userId: input.id, createdAt: 1000, expiresAt: 5000 });
    assert.equal(await store().sessionUser(token, 4999), input.id);
    assert.equal(await store().sessionUser(token, 5000), undefined, 'expired');
    assert.equal(await store().sessionUser(hash(), 1000), undefined, 'unknown');
    await store().deleteSession(token);
    assert.equal(await store().sessionUser(token, 1000), undefined, 'deleted');
  });

  test('a sign-up waits for its handle until it expires or is deleted', async () => {
    const token = hash();
    const signUp = { provider: 'lichess' as const, accountId: `l${unique()}`, email: null, expiresAt: 9000 };
    await store().createSignUp(token, signUp);
    assert.deepEqual(await store().signUp(token, 8999), signUp);
    assert.equal(await store().signUp(token, 9000), undefined);
    await store().deleteSignUp(token);
    assert.equal(await store().signUp(token, 1), undefined);
  });
}
