// `pnpm db:load-pool 1` (P3-04): loads a published pool into the database named by DATABASE_URL, from its
// GitHub release, or from a directory holding the release's two files with `--from`.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import pg from 'pg';

import { loadPool, readPool, type ReadFile, RELEASES } from './catalogue/index.ts';

const [versionText = '', flag, directory] = process.argv.slice(2);
const version = Number(versionText);
const url = process.env.DATABASE_URL;

if (
  !/^[1-9]\d*$/.test(versionText) ||
  (flag !== undefined && (flag !== '--from' || directory === undefined))
) {
  console.error('Usage: load-pool VERSION [--from DIRECTORY]');
  process.exit(2);
}
if (url === undefined || url === '') {
  console.error('Set DATABASE_URL, as .env.example shows.');
  process.exit(1);
}

const fromRelease: ReadFile = async name => {
  const response = await fetch(`${RELEASES}/pool-v${version}/${name}`);
  if (!response.ok) throw new Error(`Cannot download ${name}: HTTP ${response.status}.`);
  return new Uint8Array(await response.arrayBuffer());
};

const db = new pg.Pool({ connectionString: url });
try {
  const pool = await readPool(
    version,
    directory === undefined ? fromRelease : name => readFile(join(directory, name)),
  );
  const loaded = await loadPool(db, pool);
  console.log(
    loaded === 'loaded'
      ? `Loaded pool v${version}: ${pool.positions.length} positions.`
      : `Pool v${version} is already in the database; it was left as it is.`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await db.end();
}
