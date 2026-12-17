// `pnpm engine`: puts the analysis board's engine and networks under `public/engine/` (P2-19). Run once
// after installing, and by the image's build; it fails if any network cannot be had, since the board
// would then fail for players.

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { copyBuilds, fetchNetworks } from './engine-files.ts';

const client = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const publicDir = path.join(client, 'public');
const packageDir = path.dirname(
  createRequire(import.meta.url).resolve('@lichess-org/stockfish-web/package.json'),
);

await copyBuilds(packageDir, publicDir);
const problems = await fetchNetworks(publicDir, async url => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
});
for (const { network, problem } of problems) console.error(`Could not get ${network}: ${problem}`);
if (problems.length > 0) process.exit(1);
console.log('Engine builds and networks are in place under public/engine/.');
