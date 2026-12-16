// Shown wherever someone is about to sign in or make an account, so they can read the privacy notice first.

export function PrivacyNote() {
  return (
    <p className="muted small">
      Signing in shares your Lichess account id and email address with Off Book.{' '}
      <a href="/privacy">How we use them</a>.
    </p>
  );
}
