// A schema of a test's own, built from the migrations, for tests that must write rows that cannot be deleted,
// such as pool positions. Dropping it leaves the database as it was.

import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import pg from 'pg';

const MIGRATIONS = new URL('../../../../db/migrations/', import.meta.url);

export async function freshSchema(url: string): Promise<{ db: pg.Pool; drop: () => Promise<void> }> {
  const schema = `test_${randomBytes(6).toString('hex')}`;
  const db = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
  await db.query(`create schema ${schema}`);
  for (const name of (await readdir(MIGRATIONS)).filter(file => file.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(name, MIGRATIONS), 'utf8');
    await db.query(sql.split(/^-- migrate:down/m)[0]!);
  }
  return {
    db,
    drop: async () => {
      await db.query(`drop schema ${schema} cascade`);
      await db.end();
    },
  };
}
