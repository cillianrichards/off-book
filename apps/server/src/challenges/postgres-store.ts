// Challenge links in PostgreSQL's `challenge` table (P2-13). The schema belongs to the migrations.

import type { Pool } from 'pg';

import type { ChallengeColour } from '@off-book/protocol';

import type { Challenge, ChallengeStore } from './store.ts';

interface ChallengeRow {
  id: string;
  creator_id: string;
  initial_fen: string;
  initial_seconds: number;
  increment_seconds: number;
  colour: ChallengeColour;
  status: Challenge['status'];
  accepted_by: string | null;
  created_at: Date;
  expires_at: Date;
}

const UNIQUE_VIOLATION = '23505';

export class PostgresChallengeStore implements ChallengeStore {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async insert(challenge: Challenge): Promise<'inserted' | 'duplicateId'> {
    try {
      await this.#pool.query(
        `insert into challenge (id, creator_id, initial_fen, initial_seconds, increment_seconds, colour, status,
           accepted_by, created_at, expires_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          challenge.id,
          challenge.creatorId,
          challenge.initialFen,
          challenge.clock.initialSeconds,
          challenge.clock.incrementSeconds,
          challenge.colour,
          challenge.status,
          challenge.acceptedBy,
          new Date(challenge.createdAt),
          new Date(challenge.expiresAt),
        ],
      );
      return 'inserted';
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) return 'duplicateId';
      throw error;
    }
  }

  async load(id: string): Promise<Challenge | undefined> {
    const { rows } = await this.#pool.query<ChallengeRow>('select * from challenge where id = $1', [id]);
    const row = rows[0];
    return row === undefined
      ? undefined
      : {
          id: row.id,
          creatorId: row.creator_id,
          initialFen: row.initial_fen,
          clock: { initialSeconds: row.initial_seconds, incrementSeconds: row.increment_seconds },
          colour: row.colour,
          status: row.status,
          acceptedBy: row.accepted_by,
          createdAt: row.created_at.getTime(),
          expiresAt: row.expires_at.getTime(),
        };
  }

  async accept(id: string, userId: string, now: number): Promise<boolean> {
    // One statement, so two players accepting at once cannot both win.
    const { rowCount } = await this.#pool.query(
      `update challenge set status = 'accepted', accepted_by = $2
       where id = $1 and status = 'open' and expires_at > $3 and creator_id <> $2`,
      [id, userId, new Date(now)],
    );
    return rowCount === 1;
  }

  async cancel(id: string, creatorId: string): Promise<boolean> {
    const { rowCount } = await this.#pool.query(
      `update challenge set status = 'cancelled' where id = $1 and creator_id = $2 and status = 'open'`,
      [id, creatorId],
    );
    return rowCount === 1;
  }
}
