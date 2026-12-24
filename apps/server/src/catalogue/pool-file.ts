// A published pool (P3-04): the two files on its GitHub release, checked before anything reaches a database.
// The manifest holds the SHA-256 of the positions file; see pipeline/src/off_book_pipeline/publish.py.

import { createHash } from 'node:crypto';

export const RELEASES = 'https://github.com/cillianrichards/off-book/releases/download';

export interface Manifest {
  readonly version: number;
  readonly publishedAt: string;
  readonly engine: { readonly buildHash: string; readonly bench: number; readonly network: string };
  readonly search: object;
  readonly filters: object;
  readonly positions: number;
  readonly sha256: string;
}

export interface PoolPosition {
  readonly fen: string;
  readonly ply: number;
  readonly eval_cp: number;
  readonly shallow_eval_cp: number;
  readonly best_move_gap_cp: number | null;
  readonly rarity_score: number;
}

export interface PublishedPool {
  readonly manifest: Manifest;
  readonly positions: readonly PoolPosition[];
}

/** Reads one of a release's files by name. */
export type ReadFile = (name: string) => Promise<Uint8Array>;

export class PoolRefused extends Error {}

/** Reads a version's files from its GitHub release, the pool's record. */
export const fromRelease =
  (version: number, get: typeof fetch = fetch): ReadFile =>
  async name => {
    const response = await get(`${RELEASES}/pool-v${version}/${name}`);
    if (!response.ok) throw new Error(`Cannot download ${name}: HTTP ${response.status}.`);
    return new Uint8Array(await response.arrayBuffer());
  };

const object = (value: unknown, what: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new PoolRefused(`${what} is not an object.`);
  return value as Record<string, unknown>;
};

const text = (value: unknown, what: string): string => {
  if (typeof value !== 'string' || value === '') throw new PoolRefused(`${what} is not a string.`);
  return value;
};

const integer = (value: unknown, what: string): number => {
  if (!Number.isSafeInteger(value)) throw new PoolRefused(`${what} is not a whole number.`);
  return value as number;
};

function parseManifest(data: Uint8Array, version: number): Manifest {
  const manifest = object(JSON.parse(new TextDecoder().decode(data)), 'The manifest');
  if (manifest['format'] !== 1) throw new PoolRefused('The manifest is in a format this loader cannot read.');
  if (manifest['version'] !== version)
    throw new PoolRefused(`The manifest is for version ${String(manifest['version'])}, not ${version}.`);
  const engine = object(manifest['engine'], "The manifest's engine");
  return {
    version,
    publishedAt: text(manifest['published_at'], 'published_at'),
    engine: {
      buildHash: text(engine['engine_build_hash'], 'engine_build_hash'),
      bench: integer(engine['engine_bench'], 'engine_bench'),
      network: text(engine['engine_network'], 'engine_network'),
    },
    search: object(manifest['search'], "The manifest's search settings"),
    filters: object(manifest['filters'], "The manifest's filter settings"),
    positions: integer(manifest['positions'], 'positions'),
    sha256: text(manifest['sha256'], 'sha256'),
  };
}

function parsePosition(line: string, number: number): PoolPosition {
  const at = (field: string) => `${field} on line ${number}`;
  const row = object(JSON.parse(line), `Line ${number}`);
  const rarity = row['rarity_score'];
  if (typeof rarity !== 'number') throw new PoolRefused(`${at('rarity_score')} is not a number.`);
  return {
    fen: text(row['fen'], at('fen')),
    ply: integer(row['ply'], at('ply')),
    eval_cp: integer(row['eval_cp'], at('eval_cp')),
    shallow_eval_cp: integer(row['shallow_eval_cp'], at('shallow_eval_cp')),
    best_move_gap_cp:
      row['best_move_gap_cp'] === null ? null : integer(row['best_move_gap_cp'], at('best_move_gap_cp')),
    rarity_score: rarity,
  };
}

/** Reads pool `version` and refuses it unless the positions match the manifest's checksum and count. */
export async function readPool(version: number, read: ReadFile): Promise<PublishedPool> {
  const manifest = parseManifest(await read(`pool-v${version}.manifest.json`), version);
  const data = await read(`pool-v${version}.jsonl`);
  const sha256 = createHash('sha256').update(data).digest('hex');
  if (sha256 !== manifest.sha256)
    throw new PoolRefused(`pool-v${version}.jsonl does not match the manifest's checksum.`);
  const lines = new TextDecoder()
    .decode(data)
    .split('\n')
    .filter(line => line !== '');
  if (lines.length !== manifest.positions)
    throw new PoolRefused(`The manifest says ${manifest.positions} positions; the file has ${lines.length}.`);
  return { manifest, positions: lines.map((line, index) => parsePosition(line, index + 1)) };
}
