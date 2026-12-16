// Words the pages show, kept apart so they can be tested.

import type { ChallengeColour, ClockSettings } from '@off-book/protocol';

/** A time control as Lichess writes it: minutes, then the increment in seconds. */
export function clockLabel(clock: ClockSettings): string {
  const minutes = clock.initialSeconds / 60;
  const shown = minutes === 0.5 ? '½' : minutes === 0.25 ? '¼' : String(minutes);
  return `${shown}+${clock.incrementSeconds}`;
}

/** The colour whoever accepts a challenge will play. */
export function acceptorColour(creatorColour: ChallengeColour): ChallengeColour {
  return creatorColour === 'white' ? 'black' : creatorColour === 'black' ? 'white' : 'random';
}

export function colourLabel(colour: ChallengeColour): string {
  return colour === 'random' ? 'a random colour' : colour === 'white' ? 'White' : 'Black';
}

/** Why a sign-in came back without signing in (the server's `?signIn=` reasons). */
export function signInProblem(reason: string | null): string | undefined {
  switch (reason) {
    case null:
      return undefined;
    case 'cancelled':
      return 'Sign-in was cancelled on Lichess.';
    case 'expired':
      return 'That sign-in took too long. Please try again.';
    case 'mismatch':
      return 'That sign-in was started in another browser. Please try again here.';
    default:
      return 'Lichess could not sign you in just now. Please try again.';
  }
}

/** Why a handle was refused (the server's reasons). */
export function handleProblem(reason: string): string {
  switch (reason) {
    case 'length':
      return 'A handle has 2 to 20 characters.';
    case 'characters':
      return 'Use only letters, digits, _ and -.';
    case 'start':
      return 'Start with a letter.';
    case 'end':
      return 'End with a letter or a digit.';
    case 'reserved':
      return 'That handle is reserved.';
    case 'taken':
      return 'Someone already has that handle.';
    case 'expired':
      return 'This sign-up has expired. Please sign in again.';
    default:
      return 'That handle cannot be used.';
  }
}
