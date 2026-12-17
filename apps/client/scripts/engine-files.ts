// The analysis board's engine (P2-19): Lichess's WebAssembly builds of Stockfish 19 and the networks they
// evaluate with, put where the client serves them, under `public/engine/`. None of it is committed
// (CLAUDE.md): the builds come from the `@lichess-org/stockfish-web` package and the networks are
// downloaded, each checked against the SHA-256 its name begins with, as Stockfish names its networks.
//
// The builds go in a folder named for the package's version and the networks are named by their hash, so
// every file under /engine/ can be cached for good.

import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const STOCKFISH_WEB_VERSION = '0.6.1';

export interface Build {
  /** The build's name in stockfish-web, which is also its script's file name without `.js`. */
  readonly name: 'sf_19' | 'sf_19_smallnet';
  /** The network the build evaluates with. */
  readonly network: string;
}

/** Stockfish 19 with the pool's own network, and with sscg13's 1 MB network for everyday analysis. */
export const BUILDS: readonly Build[] = [
  { name: 'sf_19', network: 'nn-1a298aa575a0.nnue' },
  { name: 'sf_19_smallnet', network: 'nn-61e7af4bb97d.nnue' },
];

/** Where each network is published: Stockfish's networks repository, or Stockfish's test server. */
export const NETWORK_SOURCES: Readonly<Record<string, string>> = {
  'nn-1a298aa575a0.nnue':
    'https://media.githubusercontent.com/media/official-stockfish/networks/master/nn-1a298aa575a0.nnue',
  'nn-61e7af4bb97d.nnue': 'https://tests.stockfishchess.org/api/nn/nn-61e7af4bb97d.nnue',
};

/** The builds' folder and the networks' folder under the client's public directory. */
export const buildsFolder = `engine/stockfish-web-${STOCKFISH_WEB_VERSION}`;
export const networksFolder = 'engine/nnue';

/** Whether the bytes are the network the name says: Stockfish names a network by its SHA-256. */
export function isNetwork(name: string, bytes: Uint8Array): boolean {
  const match = /^nn-([0-9a-f]{12})\.nnue$/.exec(name);
  if (match === null) return false;
  return createHash('sha256')
    .update(bytes)
    .digest('hex')
    .startsWith(match[1] ?? '');
}

/** Copies each build's script and WebAssembly from the installed package. */
export async function copyBuilds(packageDir: string, publicDir: string): Promise<void> {
  const target = path.join(publicDir, buildsFolder);
  await mkdir(target, { recursive: true });
  for (const build of BUILDS) {
    for (const file of [`${build.name}.js`, `${build.name}.wasm`]) {
      await copyFile(path.join(packageDir, file), path.join(target, file));
    }
  }
}

/**
 * Makes sure each network is present and intact, downloading any that is not. Returns the networks it
 * could not get, with why; a network already in place is not downloaded again.
 */
export async function fetchNetworks(
  publicDir: string,
  download: (url: string) => Promise<Uint8Array>,
  sources: Readonly<Record<string, string>> = NETWORK_SOURCES,
): Promise<{ readonly network: string; readonly problem: string }[]> {
  const target = path.join(publicDir, networksFolder);
  await mkdir(target, { recursive: true });
  const problems: { network: string; problem: string }[] = [];
  for (const [network, url] of Object.entries(sources)) {
    const file = path.join(target, network);
    const present = await stat(file).catch(() => undefined);
    if (present?.isFile() === true && isNetwork(network, await readFile(file))) continue;
    try {
      const bytes = await download(url);
      if (!isNetwork(network, bytes)) {
        problems.push({ network, problem: `${url} did not give the network its name promises` });
        continue;
      }
      // Written aside and moved into place, so a half-written network is never served.
      await writeFile(`${file}.partial`, bytes);
      await rename(`${file}.partial`, file);
    } catch (error) {
      await rm(`${file}.partial`, { force: true });
      problems.push({
        network,
        problem: `${url}: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  return problems;
}
