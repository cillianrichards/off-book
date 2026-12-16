// The four Lichess endpoints sign-in uses (P2-02): exchange the authorisation code, read the account and
// its email, then revoke the token, since Off Book keeps none (D-09, D-17). Lichess's address is a setting
// so tests can stand in for it.

export interface LichessAccount {
  /** Lichess's lower-case user id: what `Identity` records. */
  readonly id: string;
}

export interface LichessApi {
  token(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    clientId: string;
  }): Promise<string>;
  account(token: string): Promise<LichessAccount>;
  email(token: string): Promise<string | null>;
  revoke(token: string): Promise<void>;
}

export class HttpLichessApi implements LichessApi {
  readonly #base: string;

  constructor(base = 'https://lichess.org') {
    this.#base = base.replace(/\/+$/, '');
  }

  async token(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    clientId: string;
  }): Promise<string> {
    const response = await fetch(`${this.#base}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        code_verifier: input.codeVerifier,
        redirect_uri: input.redirectUri,
        client_id: input.clientId,
      }),
    });
    if (!response.ok) throw new Error(`Lichess refused the authorisation code: ${response.status}`);
    const body = (await response.json()) as { access_token?: unknown };
    if (typeof body.access_token !== 'string') throw new Error('Lichess sent no access token');
    return body.access_token;
  }

  async account(token: string): Promise<LichessAccount> {
    const response = await fetch(`${this.#base}/api/account`, { headers: bearer(token) });
    if (!response.ok) throw new Error(`Lichess refused the account request: ${response.status}`);
    const body = (await response.json()) as { id?: unknown };
    if (typeof body.id !== 'string' || body.id === '') throw new Error('Lichess sent no account id');
    return { id: body.id };
  }

  async email(token: string): Promise<string | null> {
    const response = await fetch(`${this.#base}/api/account/email`, { headers: bearer(token) });
    if (!response.ok) throw new Error(`Lichess refused the email request: ${response.status}`);
    const body = (await response.json()) as { email?: unknown };
    return typeof body.email === 'string' && body.email !== '' ? body.email : null;
  }

  async revoke(token: string): Promise<void> {
    await fetch(`${this.#base}/api/token`, { method: 'DELETE', headers: bearer(token) });
  }
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
