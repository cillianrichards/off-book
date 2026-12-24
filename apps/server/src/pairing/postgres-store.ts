// The pairing module's tables in PostgreSQL (P3-06). The schema belongs to the migrations.

import type { Colour } from '@off-book/rules';
import type { Pool, PoolClient } from 'pg';

import type { Band, Pairing, PairingState, PairingStore } from './store.ts';

interface Row {
  id: string;
  first_id: string;
  second_id: string;
  first_band: Band;
  second_band: Band;
  clock_initial_seconds: number;
  clock_increment_seconds: number;
  first_redraw_used: boolean;
  second_redraw_used: boolean;
  state: PairingState;
  first_move_deadline: Date | null;
  created_at: Date;
  position_ids: string[];
  white_ids: string[];
  turns: Colour[];
}

const UNIQUE_VIOLATION = '23505';

const SELECT = `select pairing.*,
    array_agg(position_id::text order by number) as position_ids,
    array_agg(white_id order by number) as white_ids,
    array_agg(turn order by number) as turns
  from pairing join pairing_draw on pairing_id = pairing.id`;

const pairing = (row: Row): Pairing => ({
  id: row.id,
  players: [
    { userId: row.first_id, band: row.first_band, redrawUsed: row.first_redraw_used },
    { userId: row.second_id, band: row.second_band, redrawUsed: row.second_redraw_used },
  ],
  clock: { initialSeconds: row.clock_initial_seconds, incrementSeconds: row.clock_increment_seconds },
  state: row.state,
  draws: row.position_ids.map((positionId, index) => ({
    positionId,
    whiteId: row.white_ids[index]!,
    turn: row.turns[index]!,
  })),
  firstMoveDeadline: row.first_move_deadline?.getTime() ?? null,
  createdAt: row.created_at.getTime(),
});

const deadline = (at: number | null) => (at === null ? null : new Date(at));

// Draws already saved are left as they are; a different position under a saved number is ignored, never
// written over.
async function saveDraws(client: PoolClient, { id, draws }: Pairing): Promise<void> {
  for (const [index, draw] of draws.entries()) {
    await client.query(
      `insert into pairing_draw (pairing_id, number, position_id, white_id, turn) values ($1, $2, $3, $4, $5)
       on conflict (pairing_id, number) do nothing`,
      [id, index + 1, draw.positionId, draw.whiteId, draw.turn],
    );
  }
}

export class PostgresPairingStore implements PairingStore {
  readonly #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async #transaction(work: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await this.#pool.connect();
    try {
      await client.query('begin');
      await work(client);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  async insert(record: Pairing): Promise<'inserted' | 'duplicateId'> {
    const [first, second] = record.players;
    try {
      await this.#transaction(async client => {
        await client.query(
          `insert into pairing (id, first_id, second_id, first_band, second_band, clock_initial_seconds,
             clock_increment_seconds, first_redraw_used, second_redraw_used, state, first_move_deadline,
             created_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            record.id,
            first.userId,
            second.userId,
            first.band,
            second.band,
            record.clock.initialSeconds,
            record.clock.incrementSeconds,
            first.redrawUsed,
            second.redrawUsed,
            record.state,
            deadline(record.firstMoveDeadline),
            new Date(record.createdAt),
          ],
        );
        await saveDraws(client, record);
      });
      return 'inserted';
    } catch (error) {
      const { code, constraint } = error as { code?: string; constraint?: string };
      if (code === UNIQUE_VIOLATION && constraint === 'pairing_pkey') return 'duplicateId';
      throw error;
    }
  }

  async update(record: Pairing): Promise<void> {
    const [first, second] = record.players;
    await this.#transaction(async client => {
      await client.query(
        `update pairing set first_redraw_used = $2, second_redraw_used = $3, state = $4,
           first_move_deadline = $5 where id = $1`,
        [record.id, first.redrawUsed, second.redrawUsed, record.state, deadline(record.firstMoveDeadline)],
      );
      await saveDraws(client, record);
    });
  }

  async load(id: string): Promise<Pairing | undefined> {
    const { rows } = await this.#pool.query<Row>(`${SELECT} where pairing.id = $1 group by pairing.id`, [id]);
    return rows[0] === undefined ? undefined : pairing(rows[0]);
  }

  async recentPositions(userId: string, limit: number): Promise<string[]> {
    const { rows } = await this.#pool.query<{ position_id: string }>(
      `select position_id::text from pairing_draw join pairing on pairing.id = pairing_id
       where first_id = $1 or second_id = $1
       order by created_at desc, pairing.id, number desc limit $2`,
      [userId, limit],
    );
    return rows.map(row => row.position_id);
  }

  async loadLive(): Promise<Pairing[]> {
    const { rows } = await this.#pool.query<Row>(
      `${SELECT} where state not in ('finished', 'aborted') group by pairing.id order by created_at`,
    );
    return rows.map(pairing);
  }
}
