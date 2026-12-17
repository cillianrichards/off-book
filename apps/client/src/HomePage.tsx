// The home page: sign in, or make a challenge link to play a friend (P2-13).

import { useState } from 'react';

import { type ChallengeColour, type ClockSettings, TIME_CONTROL_PRESETS } from '@off-book/protocol';

import { type Account, getJson, postJson, signInUrl } from './api.ts';
import { clockLabel, signInProblem } from './labels.ts';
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
  return <NewChallenge devSignIn={account.devSignIn} />;
}

const COLOURS: readonly { readonly colour: ChallengeColour; readonly label: string }[] = [
  { colour: 'white', label: 'White' },
  { colour: 'random', label: 'Random' },
  { colour: 'black', label: 'Black' },
];

/** A fixture position from the development seed (P2-20), as `GET /api/dev/position` gives one. */
interface SeedPosition {
  readonly name: string;
  readonly fen: string;
  readonly evalCp: number;
}

function NewChallenge({ devSignIn }: { readonly devSignIn: boolean }) {
  const [clock, setClock] = useState<ClockSettings>({ initialSeconds: 600, incrementSeconds: 0 });
  const [colour, setColour] = useState<ChallengeColour>('random');
  const [fen, setFen] = useState('');
  const [seeded, setSeeded] = useState<SeedPosition | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setProblem(undefined);
    const answer = await postJson<{ id?: string; message?: string }>('/api/challenges', {
      clock,
      colour,
      ...(fen.trim() === '' ? {} : { fen: fen.trim() }),
    });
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
        <legend>You play</legend>
        <div className="colour-row">
          {COLOURS.map(option => (
            <button
              key={option.colour}
              type="button"
              className={option.colour === colour ? 'choice chosen' : 'choice'}
              aria-pressed={option.colour === colour}
              onClick={() => setColour(option.colour)}>
              {option.label}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="field">
        <span>Starting position (FEN), or leave empty for the standard one</span>
        <textarea
          rows={2}
          value={fen}
          spellCheck={false}
          onChange={event => {
            setFen(event.target.value);
            setSeeded(undefined);
          }}
        />
      </label>
      {devSignIn && (
        // Local stack only: a position from the development seed, until the pool exists (P2-20).
        <div className="dev-position">
          <button
            type="button"
            className="button"
            onClick={() =>
              void getJson<SeedPosition>('/api/dev/position').then(answer => {
                if (answer.status !== 200 || answer.body === undefined) return;
                setFen(answer.body.fen);
                setSeeded(answer.body);
              })
            }>
            Random position
          </button>
          {seeded !== undefined && (
            <span className="muted">
              {seeded.name}, {seeded.evalCp > 0 ? '+' : ''}
              {(seeded.evalCp / 100).toFixed(1)}
            </span>
          )}
        </div>
      )}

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
