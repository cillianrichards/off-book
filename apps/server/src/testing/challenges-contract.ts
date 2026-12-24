// What every challenge store must do, run against memory always and PostgreSQL when a test database is given.

import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { test } from 'node:test';

import type { Challenge, ChallengeStore } from '../challenges/index.ts';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const randomId = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

/** `players` are users the store may name: three, made by the caller where the store insists. */
export function challengesContract(
  store: () => ChallengeStore,
  players: readonly [string, string, string],
  made: Set<string>,
): void {
  const [creator, taker, other] = players;
  const sample = (overrides: Partial<Challenge> = {}): Challenge => {
    const id = randomId();
    made.add(id);
    return {
      id,
      creatorId: creator,
      clock: { initialSeconds: 300, incrementSeconds: 3 },
      band: 'balanced',
      status: 'open',
      acceptedBy: null,
      createdAt: Date.UTC(2026, 11, 16, 12),
      expiresAt: Date.UTC(2026, 11, 17, 12),
      ...overrides,
    };
  };
  const during = Date.UTC(2026, 11, 16, 13);

  test('keeps a challenge as made, and refuses a second with its id', async () => {
    const challenge = sample({ band: 'worse' });
    assert.equal(await store().insert(challenge), 'inserted');
    assert.deepEqual(await store().load(challenge.id), challenge);
    assert.equal(await store().insert({ ...challenge }), 'duplicateId');
    assert.equal(await store().load('ZZZZZZZZ'), undefined);
  });

  test('lets one player accept an open challenge, once', async () => {
    const challenge = sample();
    await store().insert(challenge);
    assert.equal(await store().accept(challenge.id, creator, during), false, 'not its own creator');
    assert.equal(await store().accept(challenge.id, taker, during), true);
    assert.equal(await store().accept(challenge.id, other, during), false, 'already taken');
    assert.deepEqual(await store().load(challenge.id), {
      ...challenge,
      status: 'accepted',
      acceptedBy: taker,
    });
  });

  test('two players accepting at once: exactly one gets it', async () => {
    const challenge = sample();
    await store().insert(challenge);
    const results = await Promise.all([
      store().accept(challenge.id, taker, during),
      store().accept(challenge.id, other, during),
    ]);
    assert.equal(results.filter(Boolean).length, 1);
  });

  test('refuses to accept a challenge that has lapsed', async () => {
    const challenge = sample();
    await store().insert(challenge);
    assert.equal(await store().accept(challenge.id, taker, challenge.expiresAt), false);
  });

  test('lets only the creator cancel an open challenge, and a cancelled one cannot be accepted', async () => {
    const challenge = sample();
    await store().insert(challenge);
    assert.equal(await store().cancel(challenge.id, taker), false);
    assert.equal(await store().cancel(challenge.id, creator), true);
    assert.equal((await store().load(challenge.id))?.status, 'cancelled');
    assert.equal(await store().accept(challenge.id, taker, during), false);
    assert.equal(await store().cancel(challenge.id, creator), false, 'already cancelled');
  });

  test('lets either player withdraw an accepted challenge, and nobody else', async () => {
    for (const player of [creator, taker]) {
      const challenge = sample();
      await store().insert(challenge);
      await store().accept(challenge.id, taker, during);
      assert.equal(await store().cancel(challenge.id, other), false);
      assert.equal(await store().cancel(challenge.id, player), true);
      assert.deepEqual(await store().load(challenge.id), { ...challenge, status: 'cancelled' });
    }
  });
}
