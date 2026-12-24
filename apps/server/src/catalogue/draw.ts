// The draw from the catalogue (P3-11): a random position of one band from the newest pool.

import type { Colour } from '@off-book/rules';
import type { Pool } from 'pg';

/** `unbalanced` is the one set of positions both Better and Worse are played from. */
export type PoolBand = 'balanced' | 'unbalanced';

/** The smallest eval, in centipawns either way, of a Better or Worse position (decided 24 November 2026). */
export const UNBALANCED_FROM_CP = 75;

export interface CataloguePosition {
  readonly id: string;
  /** From White's point of view. */
  readonly evalCp: number;
  /** The side to move. */
  readonly turn: Colour;
}

export interface Catalogue {
  /**
   * A position of the band, each equally likely, leaving out the positions with `excludedIds` in whichever
   * pool version they were drawn from. Undefined if none is left.
   */
  draw(band: PoolBand, excludedIds: readonly string[]): Promise<CataloguePosition | undefined>;
}

export class PostgresCatalogue implements Catalogue {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async draw(band: PoolBand, excludedIds: readonly string[]): Promise<CataloguePosition | undefined> {
    // By FEN, since a new pool version gives the same position a new id.
    const { rows } = await this.#pool.query<{ id: string; eval_cp: number; turn: 'w' | 'b' }>(
      `select id::text, eval_cp, split_part(fen, ' ', 2) as turn from position
       where pool_version = (select max(version) from pool_version)
         and (abs(eval_cp) >= $1) = $2
         and fen not in (select fen from position where id = any($3::bigint[]))
       order by random() limit 1`,
      [UNBALANCED_FROM_CP, band === 'unbalanced', excludedIds],
    );
    const [row] = rows;
    return row === undefined
      ? undefined
      : { id: row.id, evalCp: row.eval_cp, turn: row.turn === 'b' ? 'black' : 'white' };
  }
}
