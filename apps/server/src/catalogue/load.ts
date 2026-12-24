// Writes a checked pool into PostgreSQL (P3-04): the version and all its positions in one transaction, so a
// database never holds part of a pool. Versions are immutable, so one already there is left alone.

import type { Pool } from 'pg';

import type { PublishedPool } from './pool-file.ts';

export type Loaded = 'loaded' | 'alreadyPresent';

const BATCH = 5000;
const UNIQUE_VIOLATION = '23505';

/** Whether a version is already in the database, so that it need not be downloaded again. */
export async function hasPool(db: Pool, version: number): Promise<boolean> {
  const { rowCount } = await db.query('select 1 from pool_version where version = $1', [version]);
  return rowCount === 1;
}

export async function loadPool(db: Pool, { manifest, positions }: PublishedPool): Promise<Loaded> {
  const client = await db.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into pool_version (version, engine_build_hash, engine_bench, engine_network,
         search_settings, filter_settings, file_sha256, published_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        manifest.version,
        manifest.engine.buildHash,
        manifest.engine.bench,
        manifest.engine.network,
        JSON.stringify(manifest.search),
        JSON.stringify(manifest.filters),
        manifest.sha256,
        manifest.publishedAt,
      ],
    );
    for (let start = 0; start < positions.length; start += BATCH) {
      await client.query(
        `insert into position
           (pool_version, fen, ply, eval_cp, shallow_eval_cp, best_move_gap_cp, rarity_score)
         select $1, fen, ply, eval_cp, shallow_eval_cp, best_move_gap_cp, rarity_score
         from jsonb_to_recordset($2::jsonb) as row(fen text, ply smallint, eval_cp integer,
           shallow_eval_cp integer, best_move_gap_cp integer, rarity_score double precision)`,
        [manifest.version, JSON.stringify(positions.slice(start, start + BATCH))],
      );
    }
    await client.query('commit');
    return 'loaded';
  } catch (error) {
    await client.query('rollback');
    const { code, constraint } = error as { code?: string; constraint?: string };
    if (code === UNIQUE_VIOLATION && constraint === 'pool_version_pkey') return 'alreadyPresent';
    throw error;
  } finally {
    client.release();
  }
}
