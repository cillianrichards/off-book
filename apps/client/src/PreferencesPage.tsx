// A player's game preferences (P2-23, P2-25), as lila's "Game behaviour" settings word them: whether a
// threefold repetition is claimed for them automatically, and whether takebacks may be proposed in their
// games. Saved as soon as one is changed.

import { useEffect, useState } from 'react';

import type { AutoThreefold, Preferences, TakebackPreference } from '@off-book/protocol';

import { type Account, getJson, postJson } from './api.ts';

const THREEFOLD: readonly [AutoThreefold, string][] = [
  ['never', 'Never'],
  ['always', 'Always'],
  ['time', 'When time remaining < 30 seconds'],
];

const TAKEBACK: readonly [TakebackPreference, string][] = [
  ['never', 'Never'],
  ['always', 'Always'],
  ['casual', 'In casual games only'],
];

export function PreferencesPage({ account }: { readonly account: Account | undefined }) {
  const [preferences, setPreferences] = useState<Preferences | undefined>(undefined);
  const [saved, setSaved] = useState<'saved' | 'failed' | undefined>(undefined);
  const signedIn = account?.user !== null && account !== undefined;

  useEffect(() => {
    if (!signedIn) return;
    void getJson<Preferences>('/api/preferences').then(answer => {
      if (answer.status === 200 && answer.body !== undefined) setPreferences(answer.body);
    });
  }, [signedIn]);

  if (account === undefined) return <p className="muted">Loading…</p>;
  if (!signedIn) return <p>Sign in to set your preferences.</p>;
  if (preferences === undefined) return <p className="muted">Loading…</p>;

  const change = (next: Preferences) => {
    setPreferences(next);
    setSaved(undefined);
    void postJson<Preferences>('/api/preferences', next, 'PUT').then(answer =>
      setSaved(answer.status === 200 ? 'saved' : 'failed'),
    );
  };

  return (
    <section className="preferences">
      <h1>Preferences</h1>
      <h2>Game behaviour</h2>
      <fieldset>
        <legend>Claim draw on threefold repetition automatically</legend>
        {THREEFOLD.map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name="autoThreefold"
              value={value}
              checked={preferences.autoThreefold === value}
              onChange={() => change({ ...preferences, autoThreefold: value })}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Takebacks (with opponent approval)</legend>
        {TAKEBACK.map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name="takeback"
              value={value}
              checked={preferences.takeback === value}
              onChange={() => change({ ...preferences, takeback: value })}
            />
            {label}
          </label>
        ))}
        <p className="muted">Until rated games arrive, every game is casual.</p>
      </fieldset>
      {saved === 'saved' && <p className="muted">Saved.</p>}
      {saved === 'failed' && <p className="error">Could not save: try again.</p>}
    </section>
  );
}
