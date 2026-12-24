// The home page: sign in, or make a challenge link to play a friend (P2-13).

import { useState } from 'react';

import { type Band, type ClockSettings, TIME_CONTROL_PRESETS } from '@off-book/protocol';

import { type Account, postJson, signInUrl } from './api.ts';
import { bandDescription, clockLabel, signInProblem } from './labels.ts';
import { PrivacyNote } from './PrivacyNote.tsx';

export function HomePage({ account }: { readonly account: Account | undefined }) {
  if (account === undefined) return <p className="muted">Loading…</p>;
  const problem = signInProblem(new URLSearchParams(location.search).get('signIn'));
  if (account.user === null) {
    return (
      <section className="stack">
        <h1>Off Book</h1>
        <p>Chess from positions off the book.</p>
        {problem !== undefined && <p className="problem">{problem}</p>}
        <a className="button primary" href={signInUrl('/')}>
          Sign in with Lichess
        </a>
        <PrivacyNote />
        {account.devSignIn && <DevSignIn />}
      </section>
    );
  }
  return <NewChallenge />;
}

const BANDS: readonly { readonly band: Band; readonly label: string }[] = [
  { band: 'better', label: 'Better' },
  { band: 'balanced', label: 'Balanced' },
  { band: 'worse', label: 'Worse' },
];

function NewChallenge() {
  const [clock, setClock] = useState<ClockSettings>({ initialSeconds: 600, incrementSeconds: 0 });
  const [band, setBand] = useState<Band>('balanced');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setProblem(undefined);
    const answer = await postJson<{ id?: string; message?: string }>('/api/challenges', { clock, band });
    if (answer.status === 201 && answer.body?.id !== undefined) {
      location.assign(`/${answer.body.id}`);
      return;
    }
    setBusy(false);
    setProblem(answer.body?.message ?? 'The challenge could not be made.');
  };

  return (
    <section className="stack">
      <h1>Play a friend</h1>
      <p className="muted">Make a link and send it to them. Whoever opens it first plays you.</p>

      <fieldset className="choices">
        <legend>Time control</legend>
        <div className="preset-grid">
          {TIME_CONTROL_PRESETS.map(preset => {
            const label = clockLabel(preset);
            const chosen =
              preset.initialSeconds === clock.initialSeconds &&
              preset.incrementSeconds === clock.incrementSeconds;
            return (
              <button
                key={label}
                type="button"
                className={chosen ? 'choice chosen' : 'choice'}
                aria-pressed={chosen}
                onClick={() => setClock(preset)}>
                {label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="choices">
        <legend>Your position</legend>
        <div className="colour-row">
          {BANDS.map(option => (
            <button
              key={option.band}
              type="button"
              className={option.band === band ? 'choice chosen' : 'choice'}
              aria-pressed={option.band === band}
              onClick={() => setBand(option.band)}>
              {option.label}
            </button>
          ))}
        </div>
        <p className="muted small">You get {bandDescription(band)}.</p>
      </fieldset>

      {problem !== undefined && <p className="problem">{problem}</p>}
      <button type="button" className="button primary" disabled={busy} onClick={() => void create()}>
        Make a challenge link
      </button>
    </section>
  );
}

/** Signing in as a test user, on a local stack only (P2-20). */
function DevSignIn() {
  const [handle, setHandle] = useState('alice');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  return (
    <form
      className="stack dev-sign-in"
      onSubmit={event => {
        event.preventDefault();
        void postJson('/auth/dev', { handle }).then(answer => {
          if (answer.status === 200) location.reload();
          else setProblem('Not a valid handle.');
        });
      }}>
      <label className="field">
        <span>Development: sign in as a test user</span>
        <input value={handle} onChange={event => setHandle(event.target.value)} />
      </label>
      {problem !== undefined && <p className="problem">{problem}</p>}
      <button type="submit" className="button">
        Sign in as test user
      </button>
    </form>
  );
}
