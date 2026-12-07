import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { PermitResponse } from '@guarded-view/core';
import { DEMO_ACCOUNT, DEMO_USERS, createFakeServer } from '../api.fake.ts';
import { createApiClient } from '../api.http.ts';
import type { ApiClient } from '../api.ts';
import { createDeviceIdentity } from '../ss1/deviceIdentity.ts';
import { disarmGate } from '../ss1/keyGate.ts';
import { createSourceRequests } from '../ss1/sourceRequests.ts';
import { unwrapContentKey } from '../ss1/unwrap.ts';
import { AssessorDemo } from '../ss2/AssessorDemo.tsx';
import { createBrowserAssessor } from '../ss2/browserAssessor.ts';
import { E2EDemo } from '../ss3/E2EDemo.tsx';
import { RendererDemo } from '../ss3/RendererDemo.tsx';
import { Audit } from './Audit.tsx';
import { BrandMark } from './BrandMark.tsx';
import { Compose } from './Compose.tsx';
import { ActivityIcon, BellIcon, InboxIcon, PlusIcon } from './icons.tsx';
import { Inbox } from './Inbox.tsx';
import { restoreRequests } from './pendingRequests.ts';
import { createPushHub } from './pushHub.ts';
import { SenderPrompt } from './SenderPrompt.tsx';
import { sealComposition } from './seal.ts';
import { createSessionKeeper, type SessionKeeper } from './sessionKeeper.ts';
import { SetupCheck } from './SetupCheck.tsx';
import { explainSignInError, SignIn } from './SignIn.tsx';
import { Viewer } from './Viewer.tsx';

/**
 * The app shell (WBS 5.4 and 14.1, BLUEPRINT.md Stage 6 and 8): sign-in against the real server, then
 * a top bar and the screen being shown. One push channel serves every screen. `?setup` opens the
 * Stage 0 setup check; `?demo=ss2`, `?demo=ss3` and `?demo=e2e` open the team's subsystem demos;
 * `?demo=fake` runs the shell on an in-memory server with stand-in keys, under a banner saying so.
 */

// Read once at load; these pages are chosen by URL, not by in-app navigation.
const params = new URLSearchParams(location.search);

export function App() {
  const demo = params.get('demo');
  if (demo === 'ss2') return <AssessorDemo />;
  if (demo === 'ss3') return <RendererDemo />;
  if (demo === 'e2e') return <E2EDemo />;
  if (params.has('setup')) return <SetupCheck />;
  return demo === 'fake' ? <FakeApp /> : <RealApp />;
}

/** A client for the page's own origin (Vite forwards /api and /ws), or why none can be made. */
function makeClient(): { api: ApiClient; keeper: SessionKeeper } | { error: string } {
  try {
    const keeper = createSessionKeeper((onSessionLost) => createApiClient(location.origin, fetch, { onSessionLost }), explainSignInError);
    return { api: keeper.client, keeper };
  } catch {
    return { error: 'Open this page over HTTPS (or on localhost): packages are never sent over plain HTTP.' };
  }
}

type Phase =
  | { kind: 'restoring' }
  | { kind: 'signin'; name: string; notice: string | null }
  | { kind: 'in'; id: string };

/** Signs in with this device's keys, or asks for a name; never falls back to another identity. */
function RealApp() {
  const [client, setClient] = useState(makeClient);
  const device = useMemo(() => createDeviceIdentity(), []);
  const [phase, setPhase] = useState<Phase>({ kind: 'restoring' });
  // StrictMode runs effects twice; one automatic sign-in per attempt.
  const attempt = useRef<Promise<unknown> | null>(null);

  useEffect(() => {
    if (phase.kind !== 'restoring' || !('api' in client)) return;
    let live = true;
    const run = attempt.current ?? device.restore(client.api);
    attempt.current = run;
    run.then(
      (id) => { if (live) setPhase(id === undefined ? { kind: 'signin', name: '', notice: null } : { kind: 'in', id: id as string }); },
      (err: unknown) => {
        if (live) setPhase({ kind: 'signin', name: '', notice: `Signing in automatically did not work. ${explainSignInError(err)}` });
      },
    );
    return () => { live = false; };
  }, [phase.kind, client, device]);

  const keeper = 'keeper' in client ? client.keeper : null;
  // The login is good only while a signed-in shell is showing; a lapse renews it with this device's keys.
  useEffect(() => {
    if (!keeper || phase.kind !== 'in') return;
    const { id } = phase;
    keeper.arm(
      () => device.login(keeper.client, id),
      (reason) => {
        // Concealed first: the gate is disarmed before the sign-in screen replaces the shell.
        disarmGate();
        attempt.current = null;
        setClient(makeClient());
        setPhase({ kind: 'signin', name: id, notice: reason });
      },
    );
    return () => keeper.disarm();
  }, [keeper, phase, device]);
  const renewing = useSyncExternalStore(
    (listener) => keeper?.subscribe(listener) ?? (() => {}),
    () => keeper?.renewing ?? false,
  );

  if ('error' in client) return <main><section className="card"><p className="bad" role="alert">{client.error}</p></section></main>;
  if (phase.kind === 'restoring') return <main className="splash"><BrandMark full /><p className="note" role="status"><span className="spinner" aria-hidden="true" /> Signing in…</p></main>;

  if (phase.kind === 'signin') {
    return (
      <>
        <SignIn api={client.api} device={device} initialName={phase.name} notice={phase.notice} onSignedIn={(id) => setPhase({ kind: 'in', id })} />
        {phase.notice && !phase.notice.startsWith('Signed out') && (
          <main className="signin-after">
            <button type="button" className="secondary" onClick={() => { attempt.current = null; setPhase({ kind: 'restoring' }); }}>
              Try the automatic sign-in again
            </button>
          </main>
        )}
      </>
    );
  }

  const { id } = phase;
  return (
    <Shell
      key={id}
      api={client.api}
      self={id}
      unwrap={(wrapped) => device.unwrap(wrapped)}
      renewing={renewing}
      onSignOut={() => {
        // A new client: the old one, with its session token, is dropped. The device keys stay.
        keeper?.disarm();
        attempt.current = null;
        setClient(makeClient());
        setPhase({ kind: 'signin', name: id, notice: 'Signed out. This device’s keys stay in this browser.' });
      }}
    />
  );
}

/** The opt-in in-memory demo; the banner says what it is so it cannot be mistaken for the real thing. */
function FakeApp() {
  const [server] = useState(() => createFakeServer());
  const [account, setAccount] = useState(DEMO_ACCOUNT);
  const api = useMemo(() => server.as(account), [server, account]);
  const unwrap = useMemo(() => async (wrapped: string) => unwrapContentKey(wrapped, await server.privateKey(account)), [server, account]);
  return (
    <>
      <p className="banner demo" role="note">
        <strong>In-memory demo, not the real app.</strong> Signed in as{' '}
        <select aria-label="Demo account" value={account} onChange={(e) => setAccount(e.target.value)}>
          {DEMO_USERS.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>{' '}
        with stand-in accounts and stand-in keys. Nothing leaves this tab and nothing is kept.
      </p>
      <Shell key={account} api={api} self={account} unwrap={unwrap} />
    </>
  );
}

type Screen = { name: 'inbox' } | { name: 'compose' } | { name: 'viewer'; packageId: string } | { name: 'requests' } | { name: 'audit' };

interface ShellProps {
  api: ApiClient;
  self: string;
  unwrap(wrapped: string): Promise<CryptoKey>;
  onSignOut?: () => void;
  /** The login lapsed and is being renewed: nothing protected may stay on screen meanwhile. */
  renewing?: boolean;
}

/** Top bar, the push channel, the sender's request notice, and whichever screen is open. */
function Shell({ api: rawApi, self, unwrap, onSignOut, renewing = false }: ShellProps) {
  const [screen, setScreen] = useState<Screen>({ name: 'inbox' });
  // A one-line confirmation of the last send, shown on the inbox until the next one.
  const [lastSent, setLastSent] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [, bump] = useState(0);
  // Pressing Inbox while it is showing, or a package arriving, re-reads the list.
  const [inboxTick, setInboxTick] = useState(0);
  // Packages withdrawn here: requests still open for them are hidden, since the server refuses answers to them.
  const [withdrawn, setWithdrawn] = useState<ReadonlySet<string>>(new Set());

  const hub = useMemo(() => createPushHub(rawApi), [rawApi]);
  const api = hub.client;
  const sources = useMemo(() => createSourceRequests((id, body) => api.respondPermit(id, body.viewerId, body)), [api]);

  // One socket for the signed-in session; screens subscribe to it through `api.connect`.
  useEffect(() => hub.open(), [hub]);
  // Pairs answered here, with when, so a rebuild that began earlier cannot bring a settled request back.
  const answered = useRef(new Map<string, number>());
  // Re-reads the open requests on demand: when the Requests screen opens, or an answer is refused because the package is gone.
  const reread = useRef<() => void>(() => {});
  useEffect(() => {
    let live = true;
    /** Rebuilds the open requests from the audit log: the server replays no push to a sender who was offline. */
    const rebuild = (): void => {
      const began = Date.now();
      restoreRequests(api, sources, (p, v) => (answered.current.get(JSON.stringify([p, v])) ?? -1) >= began).then(
        () => { if (live) bump((n) => n + 1); },
        () => {}, // a failed read leaves the list as it was; the next reconnect tries again
      );
    };
    reread.current = rebuild;
    const stop = api.connect((message) => {
      if (message.channel === 'recipient' && 'arrived' in message) {
        setInboxTick((n) => n + 1);
        return;
      }
      try {
        sources.receive(message);
      } catch {
        return; // a malformed source message is dropped, never acted on
      }
      bump((n) => n + 1);
    }, (up) => {
      setConnected(up);
      if (up) rebuild();
    });
    rebuild();
    return () => { live = false; reread.current = () => {}; stop(); sources.clear(); };
  }, [api, sources, self]);
  // Another tab or device may have answered or withdrawn while this one was looking elsewhere.
  useEffect(() => { if (screen.name === 'requests') reread.current(); }, [screen.name]);

  const requests = sources.list().filter((r) => !withdrawn.has(r.packageId));

  async function respond(packageId: string, viewerId: string, permit: PermitResponse): Promise<void> {
    try {
      await sources.respond(packageId, viewerId, permit);
      answered.current.set(JSON.stringify([packageId, viewerId]), Date.now());
    } finally {
      bump((n) => n + 1);
    }
  }

  const markWithdrawn = (id: string): void => setWithdrawn((w) => new Set(w).add(id));

  function signOut(): void {
    sources.clear();
    disarmGate();
    onSignOut?.();
  }

  return (
    <>
      <header className="topbar">
        <BrandMark />
        <nav aria-label="Main">
          <button
            type="button"
            className="secondary"
            aria-pressed={screen.name === 'inbox' || screen.name === 'viewer'}
            onClick={() => { if (screen.name === 'inbox') setInboxTick((n) => n + 1); else setScreen({ name: 'inbox' }); }}
          >
            <InboxIcon />Inbox
          </button>
          <button type="button" className="secondary" aria-pressed={screen.name === 'compose'} onClick={() => setScreen({ name: 'compose' })}><PlusIcon />New</button>
          <button type="button" className="secondary" aria-pressed={screen.name === 'requests'} onClick={() => setScreen({ name: 'requests' })}>
            <BellIcon />Requests{requests.length > 0 && <span className="badge count">{requests.length}</span>}
          </button>
          <button type="button" className="secondary" aria-pressed={screen.name === 'audit'} onClick={() => setScreen({ name: 'audit' })}><ActivityIcon />Activity</button>
        </nav>
        <div className="account">
          <span className="avatar small" aria-hidden="true">{self.charAt(0).toUpperCase()}</span>
          <span className="account-text">
            <span className="account-name">{self}</span>
            <span className={connected ? 'conn up' : 'conn'}>{connected ? 'Live' : 'Reconnecting…'}</span>
          </span>
          {onSignOut && <button type="button" className="link" onClick={signOut}>Sign out</button>}
        </div>
      </header>

      {/* Always mounted so a screen reader announces a request the moment it arrives. */}
      <div role="status" aria-live="polite">
        {requests.length > 0 && screen.name !== 'requests' && (
          <p className="notice">
            <span><BellIcon /> {requests.length === 1 ? 'Someone is asking you to unlock something.' : `${requests.length} people are asking you to unlock something.`}</span>{' '}
            <button type="button" className="small" onClick={() => setScreen({ name: 'requests' })}>Review</button>
          </p>
        )}
      </div>

      {screen.name === 'inbox' && (
        <Inbox
          api={api}
          self={self}
          lastSent={lastSent}
          refresh={inboxTick}
          onOpen={(packageId) => setScreen({ name: 'viewer', packageId })}
          onCompose={() => setScreen({ name: 'compose' })}
          onWithdrawn={markWithdrawn}
        />
      )}
      {screen.name === 'compose' && (
        <Compose
          api={api}
          self={self}
          onDone={() => setScreen({ name: 'inbox' })}
          onSend={async (result) => {
            // WBS 10.4 seals on this device; the ApiClient only ever receives the sealed package.
            await api.send(await sealComposition(result, self));
          }}
          onSent={(result) => setLastSent(`Sent “${result.title}” to ${result.recipients.join(', ')}.`)}
        />
      )}
      {screen.name === 'viewer' && renewing && (
        <main><section className="card"><p className="note" role="status"><span className="spinner" aria-hidden="true" /> Signing you in again. The item stays hidden until that is done.</p></section></main>
      )}
      {screen.name === 'viewer' && !renewing && (
        <Viewer
          // A new viewer (and a fresh SS3 session) for every package and account.
          key={`${self}/${screen.packageId}`}
          api={api}
          packageId={screen.packageId}
          self={self}
          unwrap={unwrap}
          startAssessor={createBrowserAssessor}
          onClose={() => setScreen({ name: 'inbox' })}
        />
      )}
      {screen.name === 'requests' && <SenderPrompt api={api} self={self} requests={requests} respond={respond} onWithdrawn={markWithdrawn} onGone={() => reread.current()} />}
      {screen.name === 'audit' && <Audit api={api} />}
    </>
  );
}
