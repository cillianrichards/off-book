// A challenge link (P2-13, P3-12). Its creator shares it and waits; anyone else may accept it once signed in.
// No position is shown until then: it is drawn when the challenge is accepted, and both players go to the game.

import { useEffect, useState } from 'react';

import type { ChallengeView } from '@off-book/protocol';

import { type Account, getJson, postJson, signInUrl } from './api.ts';
import { acceptorBand, bandDescription, clockLabel } from './labels.ts';
import { PrivacyNote } from './PrivacyNote.tsx';

const POLL_MS = 2000;

export function ChallengePage({
  challenge: initial,
  account,
}: {
  readonly challenge: ChallengeView;
  readonly account: Account;
}) {
  const [challenge, setChallenge] = useState(initial);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  const yours = account.user !== null && account.user.id === challenge.creator.id;

  // The creator waits for someone to accept; the game then appears at the same address.
  useEffect(() => {
    if (!yours || challenge.status !== 'open') return () => {};
    const timer = setInterval(() => {
      void getJson<ChallengeView>(`/api/challenges/${challenge.id}`).then(answer => {
        if (answer.body === undefined) return;
        if (answer.body.gameId !== undefined) location.assign(`/${answer.body.gameId}`);
        else setChallenge(answer.body);
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [yours, challenge.id, challenge.status]);

  const viewerBand = yours ? challenge.band : acceptorBand(challenge.band);
  const link = `${location.origin}/${challenge.id}`;

  const accept = async () => {
    setProblem(undefined);
    const answer = await postJson<{ gameId?: string }>(`/api/challenges/${challenge.id}/accept`);
    if (answer.status === 200 && answer.body?.gameId !== undefined) {
      location.assign(`/${answer.body.gameId}`);
      return;
    }
    setProblem('Someone else took this challenge, or it was withdrawn.');
    const fresh = await getJson<ChallengeView>(`/api/challenges/${challenge.id}`);
    if (fresh.body !== undefined) setChallenge(fresh.body);
  };

  return (
    <div className="challenge">
      <section className="stack challenge-side">
        <h1>{yours ? 'Your challenge' : `${challenge.creator.handle} challenges you`}</h1>
        <p>
          {clockLabel(challenge.clock)}, unrated. {yours ? 'You get' : 'You would get'}{' '}
          {bandDescription(viewerBand)}.
        </p>
        {challenge.status === 'open' && (
          <p className="muted">
            The position is drawn when the challenge is accepted. Whoever moves first then has 30 seconds.
          </p>
        )}
        <Status challenge={challenge} />
        {challenge.status === 'open' && yours && (
          <>
            <p className="muted">Send this link to a friend. Whoever opens it first and accepts plays you.</p>
            <input className="share-link" readOnly value={link} onFocus={event => event.target.select()} />
            <div className="button-row">
              <button
                type="button"
                className="button primary"
                onClick={() => {
                  if (typeof navigator.share === 'function')
                    void navigator.share({ url: link }).catch(() => {});
                  else void navigator.clipboard.writeText(link).then(() => setCopied(true));
                }}>
                {typeof navigator !== 'undefined' && typeof navigator.share === 'function'
                  ? 'Share link'
                  : copied
                    ? 'Copied'
                    : 'Copy link'}
              </button>
              <button
                type="button"
                className="button"
                onClick={() =>
                  void postJson(`/api/challenges/${challenge.id}/cancel`).then(() =>
                    setChallenge({ ...challenge, status: 'cancelled' }),
                  )
                }>
                Withdraw
              </button>
            </div>
            <p className="muted small">Waiting for someone to accept…</p>
          </>
        )}
        {challenge.status === 'open' && !yours && account.user === null && (
          <>
            <a className="button primary" href={signInUrl(`/${challenge.id}`)}>
              Sign in with Lichess to play
            </a>
            <PrivacyNote />
          </>
        )}
        {challenge.status === 'open' && !yours && account.user !== null && (
          <button type="button" className="button primary" onClick={() => void accept()}>
            Accept and play
          </button>
        )}
        {problem !== undefined && <p className="problem">{problem}</p>}
      </section>
    </div>
  );
}

function Status({ challenge }: { readonly challenge: ChallengeView }) {
  if (challenge.status === 'cancelled') return <p className="problem">This challenge was withdrawn.</p>;
  if (challenge.status === 'expired') return <p className="problem">This challenge has expired.</p>;
  if (challenge.status === 'accepted') return <p className="muted">This challenge has been accepted.</p>;
  return null;
}
