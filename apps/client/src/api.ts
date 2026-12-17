// The server's JSON API, from the page's own origin. Changes go as JSON, which the server requires of
// anything that changes something (P2-02).

export interface Answer<T> {
  readonly status: number;
  readonly body: T | undefined;
}

async function answer<T>(response: Response): Promise<Answer<T>> {
  let body: T | undefined;
  try {
    body = (await response.json()) as T;
  } catch {
    body = undefined;
  }
  return { status: response.status, body };
}

export async function getJson<T>(path: string): Promise<Answer<T>> {
  return answer<T>(await fetch(path, { headers: { Accept: 'application/json' } }));
}

export async function postJson<T>(
  path: string,
  body: unknown = {},
  method: 'POST' | 'PUT' = 'POST',
): Promise<Answer<T>> {
  return answer<T>(
    await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

/** Who is signed in, as GET /api/account says. */
export interface Account {
  readonly user: { readonly id: string; readonly handle: string } | null;
  readonly signUpPending: boolean;
  readonly devSignIn: boolean;
}

/** The sign-in address that comes back to `returnTo`. */
export const signInUrl = (returnTo: string): string =>
  `/auth/lichess?returnTo=${encodeURIComponent(returnTo)}`;
