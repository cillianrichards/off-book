// The privacy notice (X-05), as UK GDPR's right to be informed asks: who is responsible, what is collected
// and why, on what lawful basis, for how long, who else sees it, and the player's rights, with the right to
// object set apart. Off Book has no minimum age, so it opens with a short version a young player can follow.
//
// Keep it true: when a feature starts collecting something new (chat, P5-14; device signals, P5-10), this
// page changes first, with a new date. A server test checks that every cookie the server sets is named here.

export const PRIVACY_UPDATED = '17 December 2026';
const CONTACT = 'cillianrichards@gmail.com';

export function PrivacyPage() {
  return (
    <article className="prose">
      <h1>Privacy notice</h1>
      <p className="muted">Last updated {PRIVACY_UPDATED}.</p>

      <section className="summary" aria-labelledby="short">
        <h2 id="short">The short version</h2>
        <ul>
          <li>You sign in with your Lichess account. We never see your Lichess password.</li>
          <li>
            We keep your Lichess account number, your email address if Lichess has one, the name you choose
            here, and your games.
          </li>
          <li>
            Other players see your chosen name and the games you play. Nobody else gets your information, and
            we never sell it.
          </li>
          <li>There are no adverts, no trackers and no cookies except the ones that keep you signed in.</li>
          <li>
            You can ask to see your information or to delete your account at any time by emailing{' '}
            <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. If you are young, a parent or carer can do this for
            you.
          </li>
        </ul>
      </section>

      <h2>Who is responsible</h2>
      <p>
        Off Book is run by Cillian Richards, an individual in the United Kingdom, who decides how your
        information is used. In data protection law that makes him the controller. Contact:{' '}
        <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
      </p>

      <h2>What we collect, why, and for how long</h2>

      <h3>Your Lichess account number</h3>
      <p>
        When you sign in, Lichess tells us your account's id. We keep it to recognise you next time, because
        that is the service you asked for (the lawful basis is <em>contract</em>). We keep it until your
        account is deleted. We do not keep the key Lichess gives us to read it: we throw it away straight
        after signing you in.
      </p>

      <h3>Your email address</h3>
      <p>
        If your Lichess account has an email address, Lichess tells us that too, and we update it every time
        you sign in. We keep it so you can get back into your account if signing in with Lichess ever stops
        working, and to contact you about your account. We never use it for marketing. The lawful basis is our{' '}
        <em>legitimate interests</em>: keeping your account and games reachable without relying on one other
        website. We keep it until your account is deleted.
      </p>

      <h3>Your handle</h3>
      <p>
        You choose the name other players see. It need not be your Lichess username, so it does not reveal
        your Lichess account. The lawful basis is <em>contract</em>. It is kept until your account is deleted.
      </p>

      <h3>Your games and challenges</h3>
      <p>
        We keep every game you play: the starting position, the moves, the clock times, the result and who
        played. Anyone with a game's link can see it and download it. A challenge link you make stays open for
        24 hours, and we keep a record of it. The lawful basis is <em>contract</em>. We keep games
        indefinitely, because your opponents' game histories and, later, ratings depend on them. If you delete
        your account, your games stay but your name is removed from them.
      </p>

      <h3>Your preferences</h3>
      <p>
        If you change your game preferences, such as whether a threefold repetition is claimed for you
        automatically, we keep your choices to apply them in your games. The lawful basis is <em>contract</em>
        . They are kept until your account is deleted.
      </p>

      <h3>Cookies</h3>
      <p>
        We use only cookies that the site needs in order to work, so we do not ask for consent to them. None
        of them tracks you.
      </p>
      <ul>
        <li>
          <code>off_book_session</code>: keeps you signed in, for up to a year or until you sign out.
        </li>
        <li>
          <code>off_book_oauth_state</code>: makes sure a sign-in that comes back from Lichess is the one you
          started, for up to 10 minutes.
        </li>
        <li>
          <code>off_book_sign_up</code>: remembers a first sign-in while you choose your handle, for up to 30
          minutes.
        </li>
      </ul>
      <p>
        Nothing else is stored on your device, apart from the files your browser keeps to show the site
        quickly, such as the chess engine the analysis board runs on your device. Your browser decides how
        long to keep them, and you can clear them at any time.
      </p>

      <h3>Records of how the site is running</h3>
      <p>
        The server records events such as games starting and ending, and errors, naming accounts and games by
        their ids. It does not record your IP address. These records are kept for 30 days, to keep the site
        working and secure; the lawful basis is our <em>legitimate interests</em> in doing so.
      </p>

      <h3>Not collected yet</h3>
      <p>
        Planned features will need more: in-game chat will keep messages, and fair-play checks may use
        information about your device. Neither exists yet. This notice will be updated, with a new date,
        before either starts.
      </p>

      <h2>Who else sees it</h2>
      <ul>
        <li>
          <strong>Other players</strong> see your handle and your games.
        </li>
        <li>
          <strong>Microsoft</strong> hosts the site and its database in the United Kingdom (Azure, UK South),
          on our behalf and under our instructions. Like any host, it handles the network traffic that reaches
          the site, including IP addresses.
        </li>
        <li>
          <strong>Lichess</strong> is where you sign in. It is a separate organisation with its own{' '}
          <a href="https://lichess.org/privacy" rel="noreferrer">
            privacy policy
          </a>
          . We tell it nothing about you beyond the sign-in itself.
        </li>
      </ul>
      <p>
        We share your information with nobody else, and never sell it. It is stored in the United Kingdom.
      </p>

      <h2>Do you have to give it?</h2>
      <p>
        You need a Lichess account to sign in, and we need its id to give you an account here. Your email is
        optional: if your Lichess account has none, everything still works, but we would have no other way to
        help you back into your account.
      </p>

      <h2>Decisions made automatically</h2>
      <p>No decision with legal or similarly significant effects on you is made by a computer alone.</p>

      <h2>Your rights</h2>
      <p>You can ask us, free of charge:</p>
      <ul>
        <li>
          for a copy of the information we hold about you (access), including in a form you can take elsewhere
          (portability);
        </li>
        <li>to correct anything that is wrong (rectification);</li>
        <li>to delete your account and information (erasure);</li>
        <li>to stop using your information for a while (restriction).</li>
      </ul>
      <p>
        Email <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. We will answer within one month. We may ask you to
        sign in, or to write from the email address on your account, to check it is really you.
      </p>

      <section className="callout" aria-labelledby="object">
        <h2 id="object">Your right to object</h2>
        <p>
          Where we rely on our legitimate interests, which is for your email address and the site's running
          records, you have the right to object. Email <a href={`mailto:${CONTACT}`}>{CONTACT}</a> and we will
          stop, unless we have compelling reasons to carry on that outweigh yours.
        </p>
      </section>

      <h2>Children</h2>
      <p>
        Off Book has no minimum age, as Lichess has none. That is why this notice starts with a short version.
        We show no adverts and build no profile of anyone. A parent or carer can contact us on a child's
        behalf about anything here.
      </p>

      <h2>Complaints</h2>
      <p>
        If you are unhappy with how we use your information, please tell us first. You can also complain to
        the Information Commissioner's Office, the UK's data protection regulator:{' '}
        <a href="https://ico.org.uk/make-a-complaint/">ico.org.uk/make-a-complaint</a>, or 0303 123 1113.
      </p>

      <h2>Changes</h2>
      <p>
        If this notice changes, the date at the top changes too. Any important change will be announced on the
        site before it takes effect.
      </p>
    </article>
  );
}
