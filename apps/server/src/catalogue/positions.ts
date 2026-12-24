// A published position as anyone may see it (P3-13): the eval ratings use, and how the pool searched it, so
// the analysis board can show that eval and repeat the search.

import type { PositionView } from '@off-book/protocol';
import type { Pool } from 'pg';

import { json, type Routes } from '../http.ts';

export type FindPosition = (id: string) => Promise<PositionView | undefined>;

/** Position ids are the database's own, well within a bigint at this length. */
const POSITION_ID = /^[1-9][0-9]{0,17}$/;

export function findPosition(pool: Pool): FindPosition {
  return async id => {
    if (!POSITION_ID.test(id)) return undefined;
    const { rows } = await pool.query<{
      pool_version: number;
      fen: string;
      eval_cp: number;
      search_settings: { nodes: number; multipv: number; hash_mb: number; threads: number };
      engine_bench: string;
      engine_network: string;
    }>(
      `select pool_version, fen, eval_cp, search_settings, engine_bench, engine_network
       from position join pool_version on version = pool_version where id = $1`,
      [id],
    );
    const [row] = rows;
    if (row === undefined) return undefined;
    const { nodes, multipv, hash_mb: hashMb, threads } = row.search_settings;
    return {
      id,
      poolVersion: row.pool_version,
      fen: row.fen,
      evalCp: row.eval_cp,
      search: { nodes, multipv, hashMb, threads },
      engine: { bench: Number(row.engine_bench), network: row.engine_network },
    };
  };
}

/** `GET /api/positions/:id`. The pool is public (CC0), so anyone may read any of it. */
export function positionRoutes(find: FindPosition): Routes {
  return async (request, response, url) => {
    const id = /^\/api\/positions\/([^/]+)$/.exec(url.pathname)?.[1];
    if (id === undefined || (request.method !== 'GET' && request.method !== 'HEAD')) return false;
    const position = await find(id);
    if (position === undefined) json(response, 404, { error: 'No such position' });
    else json(response, 200, position);
    return true;
  };
}
