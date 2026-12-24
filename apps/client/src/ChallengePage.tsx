// A challenge link (P2-13, P3-12). Its creator shares it and waits; anyone else may accept it once signed in.
// The page then tells the server each second that its player is here, and once both are, the position is drawn
// and both go to the game. A page in the background does not count, but its title says that it is wanted.

import { useEffect, useState } from 'react';

import type { ChallengeView } from '@off-book/protocol';

import { type Account, getJson, postJson, signInUrl } from './api.ts';
import { acceptorBand, bandDescription, clockLabel } from './labels.ts';
import { PrivacyNote } from './PrivacyNote.tsx';

const OPEN_POLL_MS = 2000;
const MEETING_POLL_MS = 1000;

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

  const accepted = challenge.acceptor !== undefined && account.user?.id === challenge.acceptor.id;
  const meeting = challenge.status === 'accepted' && (yours || accepted);
  const waiting = meeting || (yours && challenge.status === 'open');
  const other = yours ? challenge.acceptor?.handle : challenge.creator.handle;

  useEffect(() => {
    if (!waiting) return () => {};
    const { id } = challenge;
    const poll = async () => {
      const answer =
        meeting && document.visibilityState === 'visible'
          ? await postJson<ChallengeView>(`/api/challenges/${id}/arrive`)
          : await getJson<ChallengeView>(`/api/challenges/${id}`);
      if (answer.status !== 200 || answer.body === undefined) return;
      if (answer.body.gameId !== undefined) location.assign(`/${answer.body.gameId}`);
      else setChallenge(answer.body);
    };
    const now = () => void poll().catch(() => {});
    if (meeting) now();
    const timer = setInterval(now, meeting ? MEETING_POLL_MS : OPEN_POLL_MS);
    document.addEventListener('visibilitychange', now);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', now);
    };
  }, [waiting, meeting, challenge.id]);

  // Seen in the tab bar by a creator who is doing something else.
  useEffect(() => {
    if (!meeting) return () => {};
    const before = document.title;
    document.title = 'Challenge accepted – Off Book';
    return () => {
      document.title = before;
    };
  }, [meeting]);

  const viewerBand = yours ? challenge.band : acceptorBand(challenge.band);
  const link = `${location.origin}/${challenge.id}`;

  const accept = async () => {
    setProblem(undefined);
    const answer = await postJson<ChallengeView>(`/api/challenges/${challenge.id}/accept`);
    if (answer.status === 200 && answer.body !== undefined) {
      setChallenge(answer.body);
      return;
    }
    setProblem('Someone else took this challenge, or it was withdrawn.');
    const fresh = await getJson<ChallengeView>(`/api/challenges/${challenge.id}`);
    if (fresh.body !== undefined) setChallenge(fresh.body);
  };

  const withdraw = async () => {
    await postJson(`/api/challenges/${challenge.id}/cancel`);
    // Whatever the server says now: the game may have started first.
    const fresh = await getJson<ChallengeView>(`/api/challenges/${challenge.id}`);
    if (fresh.body?.gameId !== undefined) location.assign(`/${fresh.body.gameId}`);
    else if (fresh.body !== undefined) setChallenge(fresh.body);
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
            The position is drawn once the challenge is accepted and you are both on this page. Whoever moves
            first then has 30 seconds.
          </p>
        )}
        <Status challenge={challenge} meeting={meeting} />
        {meeting && (
          <>
            <p>
              <strong>Waiting for {other ?? 'your opponent'}.</strong> The game starts as soon as you are both
              on this page.
            </p>
            <div className="button-row">
              <button type="button" className="button" onClick={() => void withdraw()}>
                {yours ? 'Withdraw' : 'Leave'}
              </button>
            </div>
          </>
        )}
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
              <button type="button" className="button" onClick={() => void withdraw()}>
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

function Status({ challenge, meeting }: { readonly challenge: ChallengeView; readonly meeting: boolean }) {
  if (challenge.status === 'cancelled') return <p className="problem">This challenge was withdrawn.</p>;
  if (challenge.status === 'expired') return <p className="problem">This challenge has expired.</p>;
  if (challenge.status === 'failed')
    return <p className="problem">The game could not be started. Please make a new link.</p>;
  if (challenge.status === 'accepted' && !meeting)
    return <p className="muted">This challenge has been accepted.</p>;
  return null;
}
