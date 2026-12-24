import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

import { positionRoutes } from './positions.ts';

test('serves a position by its id, and leaves other addresses alone', async () => {
  const position = {
    id: '7',
    poolVersion: 1,
    fen: 'fen',
    evalCp: 12,
    search: { nodes: 100_000, multipv: 3, hashMb: 16, threads: 1 },
    engine: { bench: 1, network: 'nn' },
  };
  const routes = positionRoutes(async id => (id === '7' ? position : undefined));
  const server = createServer((request, response) => {
    void routes(request, response, new URL(request.url ?? '/', 'http://test')).then(answered => {
      if (!answered) response.writeHead(418).end();
    });
  });
  await new Promise<void>(resolve => server.listen(0, resolve));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.deepEqual(await (await fetch(`${at}/api/positions/7`)).json(), position);
    assert.equal((await fetch(`${at}/api/positions/8`)).status, 404);
    assert.equal((await fetch(`${at}/api/positions/7`, { method: 'POST' })).status, 418);
    assert.equal((await fetch(`${at}/api/games/7`)).status, 418);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
