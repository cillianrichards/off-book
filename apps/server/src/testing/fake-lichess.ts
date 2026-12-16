// Lichess as sign-in sees it, for tests: accounts, codes it has handed out, and the tokens it has revoked.

import { createHash } from 'node:crypto';

import type { LichessApi } from '../accounts/index.ts';

export class FakeLichess implements LichessApi {
  /** Codes Lichess has handed out, with the PKCE challenge and account each was issued for. */
  readonly #codes = new Map<string, { challenge: string; accountId: string; email: string | null }>();
  readonly #tokens = new Map<string, { accountId: string; email: string | null }>();
  readonly revoked: string[] = [];
  failNext = false;

  /** As Lichess does when the player approves: a code bound to the request's challenge. */
  approve(
    authorizeUrl: string,
    account: { id: string; email?: string | null },
  ): { code: string; state: string } {
    const url = new URL(authorizeUrl);
    const code = `code-${this.#codes.size + 1}-${account.id}`;
    this.#codes.set(code, {
      challenge: url.searchParams.get('code_challenge') ?? '',
      accountId: account.id,
      email: account.email ?? null,
    });
    return { code, state: url.searchParams.get('state') ?? '' };
  }

  async token(input: { code: string; codeVerifier: string }): Promise<string> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('Lichess is down');
    }
    const issued = this.#codes.get(input.code);
    const challenge = createHash('sha256').update(input.codeVerifier).digest('base64url');
    if (issued === undefined || issued.challenge !== challenge) throw new Error('invalid_grant');
    this.#codes.delete(input.code);
    const token = `token-${input.code}`;
    this.#tokens.set(token, { accountId: issued.accountId, email: issued.email });
    return token;
  }

  async account(token: string): Promise<{ id: string }> {
    const known = this.#tokens.get(token);
    if (known === undefined) throw new Error('No such token');
    return { id: known.accountId };
  }

  async email(token: string): Promise<string | null> {
    const known = this.#tokens.get(token);
    if (known === undefined) throw new Error('No such token');
    return known.email;
  }

  async revoke(token: string): Promise<void> {
    this.#tokens.delete(token);
    this.revoked.push(token);
  }
}
