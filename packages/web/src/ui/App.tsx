import { useMemo, useState } from 'react';
import { DEMO_ACCOUNT, DEMO_USERS, createFakeServer } from '../api.fake.ts';
import { unwrapContentKey } from '../ss1/unwrap.ts';
import { AssessorDemo } from '../ss2/AssessorDemo.tsx';
import { createBrowserAssessor } from '../ss2/browserAssessor.ts';
import { E2EDemo } from '../ss3/E2EDemo.tsx';
import { RendererDemo } from '../ss3/RendererDemo.tsx';
import { Compose } from './Compose.tsx';
import { Inbox } from './Inbox.tsx';
import { sealComposition } from './seal.ts';
import { SetupCheck } from './SetupCheck.tsx';
import { Viewer } from './Viewer.tsx';

/**
 * The app shell (WBS 5.4 and 14.1, BLUEPRINT.md Stage 6): a top bar and the screen being shown:
 * the inbox, compose, or the protected viewer. Login joins when SS1's device key store lands.
 * `?setup` still opens the Stage 0 setup check; `?demo=ss2`, `?demo=ss3` and `?demo=e2e` open the
 * team's subsystem demos.
 */

// Read once at load; these pages are chosen by URL, not by in-app navigation.
const params = new URLSearchParams(location.search);

// nova: every screen talks to the in-memory server and its stand-in device keys — Login, SS1's
// keystore and the real client replace them (Stage 8). One server for the whole tab, so switching the
// demo account shows what the other account sent and received.
const demo = createFakeServer();

type Screen = { name: 'inbox' } | { name: 'compose' } | { name: 'viewer'; packageId: string };

export function App() {
  if (params.get('demo') === 'ss2') return <AssessorDemo />;
  if (params.get('demo') === 'ss3') return <RendererDemo />;
  if (params.get('demo') === 'e2e') return <E2EDemo />;
  if (params.has('setup')) return <SetupCheck />;
  return <Shell />;
}

/** Top bar plus whichever screen is open. */
function Shell() {
  const [account, setAccount] = useState(DEMO_ACCOUNT);
  const [screen, setScreen] = useState<Screen>({ name: 'inbox' });
  // A one-line confirmation of the last send, shown on the inbox until the next one.
  const [lastSent, setLastSent] = useState<string | null>(null);
  // The demo account's client; a new one when the demo account changes.
  const api = useMemo(() => demo.as(account), [account]);
  // This account's stand-in device unwraps its own copy of a content key, as SS1's keystore will.
  const unwrap = useMemo(() => async (wrapped: string) => unwrapContentKey(wrapped, await demo.privateKey(account)), [account]);

  /** Switching the demo account closes whatever is open, like signing out and in. */
  function switchAccount(next: string): void {
    setAccount(next);
    setLastSent(null);
    setScreen({ name: 'inbox' });
  }

  return (
    <>
      <header className="topbar">
        <strong>Guarded View</strong>
        <nav>
          <button type="button" className="secondary" aria-pressed={screen.name === 'inbox'} onClick={() => setScreen({ name: 'inbox' })}>Inbox</button>
          <button type="button" aria-pressed={screen.name === 'compose'} onClick={() => setScreen({ name: 'compose' })}>New</button>
        </nav>
      </header>

      {/* Said on screen so nobody mistakes the demo data for real accounts. */}
      <p className="banner">
        Demo build: signed in as{' '}
        <select aria-label="Demo account" value={account} onChange={(e) => switchAccount(e.target.value)}>
          {DEMO_USERS.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>{' '}
        with stand-in accounts and device keys. Nothing leaves this tab.
      </p>

      {screen.name === 'inbox' && (
        <Inbox
          api={api}
          self={account}
          lastSent={lastSent}
          onOpen={(packageId) => setScreen({ name: 'viewer', packageId })}
          onCompose={() => setScreen({ name: 'compose' })}
        />
      )}
      {screen.name === 'compose' && (
        <Compose
          api={api}
          self={account}
          onDone={() => setScreen({ name: 'inbox' })}
          onSend={async (result) => {
            // WBS 10.4 seals on this device; the ApiClient only ever receives the sealed package.
            await api.send(await sealComposition(result, account));
            setLastSent(`Sent “${result.title}” to ${result.recipients.join(', ')}.`);
          }}
        />
      )}
      {screen.name === 'viewer' && (
        <Viewer
          // A new viewer (and a fresh SS3 session) for every package and account.
          key={`${account}/${screen.packageId}`}
          api={api}
          packageId={screen.packageId}
          self={account}
          unwrap={unwrap}
          startAssessor={createBrowserAssessor}
          onClose={() => setScreen({ name: 'inbox' })}
        />
      )}
    </>
  );
}
