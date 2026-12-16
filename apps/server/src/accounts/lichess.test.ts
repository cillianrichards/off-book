// The Lichess client's requests, checked against a stand-in Lichess on a local port.

import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

import { HttpLichessApi } from './lichess.ts';

let server: Server;
let api: HttpLichessApi;
const seen: { method: string; path: string; authorization?: string; body: string }[] = [];

const bodyOf = async (request: IncomingMessage) => {
  let text = '';
  for await (const chunk of request) text += String(chunk);
  return text;
};

// What the stand-in answers at each address.
function answer(method: string | undefined, url: string | undefined): string {
  if (url === '/api/token' && method === 'POST') return '{"access_token":"lio_abc","token_type":"Bearer"}';
  if (url === '/api/account') return '{"id":"thibault","username":"thibault"}';
  if (url === '/api/account/email') return '{"email":"t@example.org"}';
  return '';
}

before(async () => {
  server = createServer((request, response) => {
    void bodyOf(request).then(body => {
      seen.push({
        method: request.method ?? '',
        path: request.url ?? '',
        authorization: request.headers.authorization,
        body,
      });
      response.setHeader('Content-Type', 'application/json');
      response.end(answer(request.method, request.url));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  api = new HttpLichessApi(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
});

after(() => {
  server.close();
});

test('exchanges the code with the PKCE verifier, as a form', async () => {
  const token = await api.token({
    code: 'liu_code',
    codeVerifier: 'verifier',
    redirectUri: 'http://localhost:5173/auth/lichess/callback',
    clientId: 'localhost:5173',
  });
  assert.equal(token, 'lio_abc');
  const request = seen.at(-1);
  assert.equal(request?.method, 'POST');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(request?.body)), {
    grant_type: 'authorization_code',
    code: 'liu_code',
    code_verifier: 'verifier',
    redirect_uri: 'http://localhost:5173/auth/lichess/callback',
    client_id: 'localhost:5173',
  });
});

test('reads the account id and email with the token, then revokes it', async () => {
  assert.deepEqual(await api.account('lio_abc'), { id: 'thibault' });
  assert.equal(await api.email('lio_abc'), 't@example.org');
  await api.revoke('lio_abc');
  assert.deepEqual(
    seen.slice(-3).map(request => [request.method, request.path, request.authorization]),
    [
      ['GET', '/api/account', 'Bearer lio_abc'],
      ['GET', '/api/account/email', 'Bearer lio_abc'],
      ['DELETE', '/api/token', 'Bearer lio_abc'],
    ],
  );
});
