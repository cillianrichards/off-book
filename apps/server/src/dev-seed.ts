// The development seed (P2-20): test users to sign in as, and a fixture of starting positions for local
// games before any pool is published. Only ever for a local stack: `pnpm db:seed` refuses any other
// database, and the positions are offered only where the development sign-in is (P2-02).
//
// The fixture is `db/seed/positions.json`, made by `apps/client/scripts/make-fixture.ts` from the opening
// lines in `db/seed/lines.json`, scored as the pool scores positions. Once P3-04 publishes pool v1, the
// seed loads that too, through P3-04's loader.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readStartFen } from '@off-book/rules';

import { json, type Routes } from './http.ts';

export const FIXTURE_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'db',
  'seed',
  'positions.json',
);

/** The test users the seed makes, by handle, as the development sign-in finds them. */
export const TEST_HANDLES = ['Alice', 'Bob', 'Carol', 'Dave'] as const;

export interface FixturePosition {
  readonly name: string;
  readonly moves: string;
  readonly fen: string;
  /** White's eval in centipawns at 100,000 nodes, as the pool records it. */
  readonly evalCp: number;
  readonly band: 'balanced' | 'unbalanced';
}

/** Reads the fixture, refusing a position that would not be a valid starting FEN. */
export async function readFixture(file = FIXTURE_PATH): Promise<FixturePosition[]> {
  const { positions } = JSON.parse(await readFile(file, 'utf8')) as { positions: FixturePosition[] };
  for (const position of positions) {
    const start = readStartFen(position.fen);
    if (!start.ok) throw new Error(`${position.name}: ${start.error}`);
  }
  return positions;
}

/** Whether a database address is a local stack's, the only kind the seed will write to. */
export function isLocalDatabase(url: string): boolean {
  const { hostname } = new URL(url);
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

/** `GET /api/dev/position`: a random fixture position, only where the development sign-in is on. */
export function devPositionRoutes(options: {
  readonly enabled: boolean;
  readonly fixture?: string;
  readonly random?: () => number;
}): Routes {
  let positions: Promise<FixturePosition[]> | undefined;
  return async (request, response, url) => {
    if (url.pathname !== '/api/dev/position' || !options.enabled) return false;
    if (request.method !== 'GET') return false;
    positions ??= readFixture(options.fixture);
    const list = await positions.catch(() => [] as FixturePosition[]);
    if (list.length === 0) {
      json(response, 404, { error: 'No development fixture' });
      return true;
    }
    const index = Math.floor((options.random ?? Math.random)() * list.length);
    json(response, 200, list[Math.min(index, list.length - 1)]);
    return true;
  };
}
