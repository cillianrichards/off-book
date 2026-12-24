// Games name their players, and since sign-in (P2-02) the database insists those players exist. The
// PostgreSQL tests make them here, with a valid handle derived from the id, and remove them afterwards.

import { createHash } from 'node:crypto';

import type { Pool } from 'pg';

import type { GameRecord, GameStore } from '../game/index.ts';

const handleFor = (id: string) => `t${createHash('sha256').update(id).digest('hex').slice(0, 18)}`;

export async function ensureUsers(pool: Pool, ids: readonly string[], made?: Set<string>): Promise<void> {
  for (const id of ids) {
    const { rowCount } = await pool.query(
      `insert into users (id, handle, created_at) values ($1, $2, now()) on conflict do nothing`,
      [id, handleFor(id)],
    );
    if (rowCount === 1) made?.add(id);
  }
}

/** Deletes test users, and any game they played. */
export async function removeUsers(pool: Pool, ids: Iterable<string>): Promise<void> {
  const list = [...ids];
  await pool.query('delete from game where white_id = any($1) or black_id = any($1)', [list]);
  await pool.query('delete from users where id = any($1)', [list]);
}

/** A game store that makes a game's players before saving it. */
export function withPlayers(store: GameStore, pool: Pool, made: Set<string>): GameStore {
  return {
    insert: async (record: GameRecord) => {
      await ensureUsers(pool, [record.players.white, record.players.black], made);
      return store.insert(record);
    },
    update: record => store.update(record),
    load: id => store.load(id),
    loadStarted: () => store.loadStarted(),
    loadPaired: pairingId => store.loadPaired(pairingId),
  };
}
