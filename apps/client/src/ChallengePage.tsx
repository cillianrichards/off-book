// A challenge link (P2-13). Its creator shares it and waits; anyone else may accept it once signed in. When
// it is accepted the page reloads, and the same address shows the game.

import { useEffect, useMemo, useState } from 'react';

import type { ChallengeView } from '@off-book/protocol';
import type { Colour } from '@off-book/rules';

import { type Account, getJson, postJson, signInUrl } from './api.ts';
import { Board } from './game/Board.tsx';
import { acceptorColour, clockLabel, colourLabel } from './labels.ts';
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
        if (answer.body.status === 'accepted') location.reload();
        else setChallenge(answer.body);
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [yours, challenge.id, challenge.status]);

  const viewerColour = yours ? challenge.colour : acceptorColour(challenge.colour);
  const orientation: Colour = viewerColour === 'black' ? 'black' : 'white';
  const preview = useMemo(
    () => ({ fen: challenge.initialFen, orientation, viewOnly: true, coordinates: true }),
    [challenge.initialFen, orientation],
  );
  const link = `${location.origin}/${challenge.id}`;

  const accept = async () => {
    setProblem(undefined);
    const answer = await postJson(`/api/challenges/${challenge.id}/accept`);
    if (answer.status === 200) {
      location.reload();
      return;
    }
    setProblem('Someone else took this challenge, or it was withdrawn.');
    const fresh = await getJson<ChallengeView>(`/api/challenges/${challenge.id}`);
    if (fresh.body !== undefined) setChallenge(fresh.body);
  };

  return (
    <div className="challenge">
      <div className="challenge-board">
        <Board config={preview} onMove={() => {}} />
      </div>
      <section className="stack challenge-side">
        <h1>{yours ? 'Your challenge' : `${challenge.creator.handle} challenges you`}</h1>
        <p>
          {clockLabel(challenge.clock)}, unrated. {yours ? 'You play' : 'You would play'}{' '}
          {colourLabel(viewerColour)}, from the position shown.
        </p>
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
