import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

import {
  BUILDS,
  buildsFolder,
  copyBuilds,
  fetchNetworks,
  isNetwork,
  NETWORK_SOURCES,
  networksFolder,
} from './engine-files.ts';

// Stand-in networks: bytes whose SHA-256 the test then uses to name them, as Stockfish names its own.
function fakeNetwork(seed: string): { name: string; bytes: Uint8Array } {
  const bytes = new TextEncoder().encode(`network ${seed}`);
  const hash = createHash('sha256').update(bytes).digest('hex');
  return { name: `nn-${hash.slice(0, 12)}.nnue`, bytes };
}

test('a network is the one its name promises only if its SHA-256 begins with the name’s hash', () => {
  const { name, bytes } = fakeNetwork('a');
  assert.ok(isNetwork(name, bytes));
  assert.equal(isNetwork(name, new TextEncoder().encode('something else')), false);
  assert.equal(isNetwork('network.nnue', bytes), false);
});

test('every build’s network has a source', () => {
  for (const build of BUILDS) assert.ok(NETWORK_SOURCES[build.network]?.startsWith('https://'));
  // The full build evaluates with the pool's network (P1-01).
  assert.equal(BUILDS.find(build => build.name === 'sf_19')?.network, 'nn-1a298aa575a0.nnue');
});

describe('putting the engine in place', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'off-book-engine-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test('copies each build’s script and WebAssembly into a folder named for the package version', async () => {
    const packageDir = path.join(dir, 'package');
    await mkdir(packageDir);
    for (const build of BUILDS) {
      await writeFile(path.join(packageDir, `${build.name}.js`), `// ${build.name}`);
      await writeFile(path.join(packageDir, `${build.name}.wasm`), 'wasm');
    }
    await copyBuilds(packageDir, path.join(dir, 'public'));
    const copied = await readdir(path.join(dir, 'public', buildsFolder));
    assert.deepEqual(copied.sort(), ['sf_19.js', 'sf_19.wasm', 'sf_19_smallnet.js', 'sf_19_smallnet.wasm']);
    assert.match(buildsFolder, /^engine\/stockfish-web-\d+\.\d+\.\d+$/);
  });

  test('downloads each network, checks it, and does not fetch an intact one twice', async () => {
    const publicDir = path.join(dir, 'public');
    const [a, b] = [fakeNetwork('a'), fakeNetwork('b')];
    const sources = { [a.name]: 'https://example.org/a', [b.name]: 'https://example.org/b' };
    const files: Record<string, Uint8Array> = {
      'https://example.org/a': a.bytes,
      'https://example.org/b': b.bytes,
    };
    const asked: string[] = [];
    const download = async (url: string) => {
      asked.push(url);
      const bytes = files[url];
      if (bytes === undefined) throw new Error(`no file at ${url}`);
      return bytes;
    };
    assert.deepEqual(await fetchNetworks(publicDir, download, sources), []);
    const target = path.join(publicDir, networksFolder);
    assert.deepEqual((await readdir(target)).sort(), [a.name, b.name].sort());
    assert.deepEqual(await fetchNetworks(publicDir, download, sources), []);
    assert.equal(asked.length, 2, 'the second run found both in place');

    // A damaged copy is fetched again.
    await writeFile(path.join(target, a.name), 'damaged');
    assert.deepEqual(await fetchNetworks(publicDir, download, sources), []);
    assert.deepEqual(asked.slice(2), ['https://example.org/a']);
    assert.ok(isNetwork(a.name, await readFile(path.join(target, a.name))));
  });

  test('refuses a download that is not the network, leaving nothing behind', async () => {
    const publicDir = path.join(dir, 'public');
    const a = fakeNetwork('a');
    const problems = await fetchNetworks(publicDir, async () => new TextEncoder().encode('not it'), {
      [a.name]: 'https://example.org/a',
    });
    assert.deepEqual(problems, [
      { network: a.name, problem: 'https://example.org/a did not give the network its name promises' },
    ]);
    assert.deepEqual(await readdir(path.join(publicDir, networksFolder)), []);
  });

  test('a failed download is reported, not thrown', async () => {
    const a = fakeNetwork('a');
    const problems = await fetchNetworks(
      path.join(dir, 'public'),
      async () => {
        throw new Error('HTTP 403');
      },
      { [a.name]: 'https://example.org/a' },
    );
    assert.deepEqual(problems, [{ network: a.name, problem: 'https://example.org/a: HTTP 403' }]);
  });
});
