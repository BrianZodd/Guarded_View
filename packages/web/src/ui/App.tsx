import { useState } from 'react';
import { DEMO_ACCOUNT, createFakeApi } from '../api.fake.ts';
import { AssessorDemo } from '../ss2/AssessorDemo.tsx';
import { E2EDemo } from '../ss3/E2EDemo.tsx';
import { RendererDemo } from '../ss3/RendererDemo.tsx';
import { Compose } from './Compose.tsx';
import { sealComposition } from './seal.ts';
import { SetupCheck } from './SetupCheck.tsx';

/**
 * The app shell (WBS 5.4, BLUEPRINT.md Stage 6): a top bar and the screen being shown. Inbox and
 * Compose exist today; Login and the protected Viewer join the `Screen` type when their tasks land.
 * `?setup` still opens the Stage 0 setup check; `?demo=ss2`, `?demo=ss3` and `?demo=e2e` open the
 * team's subsystem demos.
 */

// Read once at load; these pages are chosen by URL, not by in-app navigation.
const params = new URLSearchParams(location.search);

// nova: every screen talks to the in-memory fake — Stage 8 replaces it with the real client in api.ts.
// One instance for the whole tab, so a later screen sees what an earlier one did.
const api = createFakeApi();

type Screen = 'inbox' | 'compose';

export function App() {
  if (params.get('demo') === 'ss2') return <AssessorDemo />;
  if (params.get('demo') === 'ss3') return <RendererDemo />;
  if (params.get('demo') === 'e2e') return <E2EDemo />;
  if (params.has('setup')) return <SetupCheck />;
  return <Shell />;
}

/** Top bar plus whichever screen is open. */
function Shell() {
  const [screen, setScreen] = useState<Screen>('inbox');
  // A one-line confirmation of the last send, shown on the inbox until the next one.
  const [lastSent, setLastSent] = useState<string | null>(null);

  return (
    <>
      <header className="topbar">
        <strong>Guarded View</strong>
        <nav>
          <button type="button" className="secondary" aria-pressed={screen === 'inbox'} onClick={() => setScreen('inbox')}>Inbox</button>
          <button type="button" aria-pressed={screen === 'compose'} onClick={() => setScreen('compose')}>New</button>
        </nav>
      </header>

      {/* Said on screen so nobody mistakes the demo data for real accounts. */}
      <p className="banner">Demo build: signed in as “{DEMO_ACCOUNT}” with a stand-in list of people. Nothing leaves this tab.</p>

      {screen === 'inbox'
        ? <Inbox lastSent={lastSent} onCompose={() => setScreen('compose')} />
        : (
          <Compose
            api={api}
            self={DEMO_ACCOUNT}
            onDone={() => setScreen('inbox')}
            onSend={async (result) => {
              // WBS 10.4 seals on this device; the ApiClient only ever receives the sealed package.
              await api.send(await sealComposition(result, DEMO_ACCOUNT));
              setLastSent(`Sent “${result.title}” to ${result.recipients.join(', ')}.`);
            }}
          />
        )}
    </>
  );
}

/** Placeholder until fetch and sync (WBS 11.1) can list real packages. */
function Inbox({ lastSent, onCompose }: { lastSent: string | null; onCompose(): void }) {
  return (
    <main>
      <h1>Inbox</h1>
      {lastSent && <p className="note" role="status">{lastSent}</p>}
      <section className="card">
        <p>Nothing here yet. Received and sent items will appear here once fetch and sync (WBS 11.1) is built.</p>
        <button type="button" onClick={onCompose}>Protect something</button>
      </section>
    </main>
  );
}
