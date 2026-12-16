// A first sign-in's last step (P2-02): choosing a handle, which need not be the Lichess username.

import { useState } from 'react';

import { type Account, postJson, signInUrl } from './api.ts';
import { handleProblem } from './labels.ts';
import { PrivacyNote } from './PrivacyNote.tsx';

export function SignUpPage({ account }: { readonly account: Account | undefined }) {
  const [handle, setHandle] = useState('');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  if (account === undefined) return <p className="muted">Loading…</p>;
  const returnTo = new URLSearchParams(location.search).get('returnTo') ?? '/';
  // Only back to a page on this site.
  const back = /^\/(?![/\\])/.test(returnTo) ? returnTo : '/';
  if (account.user !== null) {
    return (
      <p>
        You are signed in as {account.user.handle}. <a href={back}>Carry on</a>.
      </p>
    );
  }
  if (!account.signUpPending) {
    return (
      <p>
        There is no sign-in waiting for a handle. <a href={signInUrl(back)}>Sign in with Lichess</a>.
      </p>
    );
  }

  const choose = async () => {
    setBusy(true);
    setProblem(undefined);
    const answer = await postJson<{ error?: string }>('/api/sign-up', { handle });
    if (answer.status === 200) {
      location.assign(back);
      return;
    }
    setBusy(false);
    setProblem(handleProblem(answer.body?.error ?? ''));
  };

  return (
    <form
      className="stack"
      onSubmit={event => {
        event.preventDefault();
        void choose();
      }}>
      <h1>Choose your handle</h1>
      <p className="muted">
        This is the name other players see. It need not be your Lichess username. There is no way to change it
        yet, so choose with care.
      </p>
      <label className="field">
        <span>Handle</span>
        <input
          value={handle}
          autoComplete="username"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={20}
          onChange={event => setHandle(event.target.value)}
        />
      </label>
      <p className="muted small">2 to 20 letters, digits, _ or -, starting with a letter.</p>
      <PrivacyNote />
      {problem !== undefined && <p className="problem">{problem}</p>}
      <button type="submit" className="button primary" disabled={busy || handle.length < 2}>
        Continue
      </button>
    </form>
  );
}
