import type { AccountEntry, Jwk, KeyRefusal, PackageView, ProtectedPackage, PushMessage } from '@guarded-view/core';
import type { ApiClient } from './api.ts';

/**
 * An in-memory ApiClient (BLUEPRINT.md Stage 6, step 1): the screens are built and demonstrated
 * against this until the real client and server routes exist. Nothing leaves the browser tab and
 * nothing survives a reload.
 */

// nova: a stand-in account and account list — replaced by Login (keystore + POST /api/identity/register,
// WBS 12.5) and GET /api/users once those exist. Only the fake uses these names.
export const DEMO_ACCOUNT = 'amaurys';
export const DEMO_USERS = ['amaurys', 'brian', 'christopher', 'fergie'];

// Each stand-in account gets a real RSA-OAEP public key, so the Identity Linker (WBS 10.3) checks
// fake accounts exactly as it checks real ones. Made once per name per tab: key generation is slow.
const demoKeys = new Map<string, Promise<Jwk>>();

/** The public half of a fresh RSA-OAEP 2048 key pair for `id`; the private half is thrown away. */
function demoWrappingKey(id: string): Promise<Jwk> {
  let key = demoKeys.get(id);
  if (!key) {
    key = crypto.subtle
      .generateKey({ name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['wrapKey', 'unwrapKey'])
      .then((pair) => crypto.subtle.exportKey('jwk', pair.publicKey))
      .then((jwk) => jwk as Jwk);
    demoKeys.set(id, key);
  }
  return key;
}

/** The fake adds one thing to the interface: the packages it was handed, so tests can inspect them. */
export interface FakeApi extends ApiClient {
  readonly sent: ProtectedPackage[];
}

/** Builds a fresh fake for account `me`, who can see `accounts` in the recipient list. */
export function createFakeApi(me: string = DEMO_ACCOUNT, accounts: string[] = DEMO_USERS): FakeApi {
  // Everything the fake "server" holds, in plain arrays and maps.
  const packages: ProtectedPackage[] = [];
  const revoked = new Set<string>();
  const viewerTotals = new Map<string, number>();
  const listeners = new Set<(m: PushMessage) => void>();

  /** The server's rule: a package as its reader sees it, with every wrapped key stripped out. */
  function toView(pkg: ProtectedPackage): PackageView {
    const { recipients: _stripped, ...rest } = pkg;
    return { ...rest, revoked: revoked.has(pkg.id), viewerTotal: viewerTotals.get(pkg.id) ?? 0 };
  }

  /** Looks a package up by id, or fails the way the server's 404 would. */
  function find(id: string): ProtectedPackage {
    const pkg = packages.find((p) => p.id === id);
    if (!pkg) throw new Error(`no package ${id}`);
    return pkg;
  }

  /** Delivers a push message to every open "socket" (listener). */
  function push(message: PushMessage): void {
    for (const listener of listeners) listener(message);
  }

  return {
    sent: packages,
    // The fake has no identities or tokens, so registering and logging in always succeed.
    async register() {},
    async login() {},
    async users(): Promise<AccountEntry[]> {
      // Same shape as GET /api/users: every account with its public wrapping key.
      return Promise.all(accounts.map(async (id) => ({ id, wrappingKey: await demoWrappingKey(id) })));
    },
    async send(pkg) {
      packages.push(pkg);
    },
    async inbox() {
      // What I sent plus what was sent to me.
      return packages.filter((p) => p.senderId === me || me in p.recipients).map(toView);
    },
    async getPackage(id) {
      return toView(find(id));
    },
    async requestKey(id): Promise<string | KeyRefusal> {
      // Same three refusals as the real key broker, in the same order.
      const pkg = packages.find((p) => p.id === id);
      if (!pkg) return { refused: true, reason: 'UNKNOWN_PACKAGE' };
      if (revoked.has(id)) return { refused: true, reason: 'REVOKED' };
      return pkg.recipients[me] ?? { refused: true, reason: 'NOT_RECIPIENT' };
    },
    async revoke(id) {
      revoked.add(find(id).id);
      push({ channel: 'recipient', packageId: id, revoked: true });
    },
    async sendEvent(id, event) {
      push({ channel: 'source', packageId: find(id).id, event });
    },
    async reportViewers(id, total) {
      // The running total never goes down (patent (2)), same as the server's MAX() update.
      viewerTotals.set(id, Math.max(viewerTotals.get(id) ?? 0, total));
    },
    async respondPermit(id, permit) {
      push({ channel: 'recipient', packageId: find(id).id, permit });
    },
    async audit() {
      return [];
    },
    connect(onMessage) {
      listeners.add(onMessage);
      return () => {
        listeners.delete(onMessage);
      };
    },
  };
}
