// The application shell (P2-14): a header saying who is signed in, and the page the address asks for.

import { useEffect, useState } from 'react';

import { type Account, getJson, postJson, signInUrl } from './api.ts';
import { HomePage } from './HomePage.tsx';
import { AnalysisPage } from './analysis/AnalysisPage.tsx';
import { IdPage } from './IdPage.tsx';
import { PreferencesPage } from './PreferencesPage.tsx';
import { PrivacyPage } from './PrivacyPage.tsx';
import type { Route } from './route.ts';
import { SignUpPage } from './SignUpPage.tsx';

const SIGNED_OUT: Account = { user: null, signUpPending: false, devSignIn: false };

export function App({ route }: { readonly route: Route }) {
  const [account, setAccount] = useState<Account | undefined>(undefined);
  useEffect(() => {
    void getJson<Account>('/api/account').then(answer => setAccount(answer.body ?? SIGNED_OUT));
  }, []);

  return (
    <div className="shell">
      <header className="shell-header">
        <a className="brand" href="/">
          Off Book
        </a>
        {account !== undefined && <AccountMenu account={account} />}
      </header>
      <main className="shell-main">
        <Page route={route} account={account} />
      </main>
      <footer className="shell-footer">
        <a href="/privacy">Privacy</a>
      </footer>
    </div>
  );
}

function AccountMenu({ account }: { readonly account: Account }) {
  // Halfway through a first sign-in: signing in again would only start it over.
  if (account.user === null && account.signUpPending) return null;
  if (account.user === null) {
    return (
      <a className="header-action" href={signInUrl(location.pathname)}>
        Sign in
      </a>
    );
  }
  return (
    <div className="header-account">
      <span className="header-handle">{account.user.handle}</span>
      <a href="/preferences">Preferences</a>
      <button
        type="button"
        className="link-button"
        onClick={() => void postJson('/api/sign-out').then(() => location.assign('/'))}>
        Sign out
      </button>
    </div>
  );
}

function Page({ route, account }: { readonly route: Route; readonly account: Account | undefined }) {
  if (route.page === 'home') return <HomePage account={account} />;
  if (route.page === 'signUp') return <SignUpPage account={account} />;
  if (route.page === 'privacy') return <PrivacyPage />;
  if (route.page === 'preferences') return <PreferencesPage account={account} />;
  if (route.page === 'game') return <IdPage id={route.id} account={account} />;
  if (route.page === 'analysis') return <AnalysisPage id={route.id} account={account} />;
  return (
    <section>
      <h1>Not found</h1>
      <p>
        Nothing lives at this address. <a href="/">Go home</a>.
      </p>
    </section>
  );
}
