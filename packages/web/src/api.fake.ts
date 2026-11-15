import {
  RESTRICTION_TYPES, composePermit, effectiveRestrictions, hasRestriction, isFrameJpeg, parseSaSummary,
  type AccountEntry, type AuditEntry, type AuditKind, type Jwk, type KeyRefusal, type PackageSummary, type PackageView,
  type PermitResponse, type ProtectedPackage, type PushMessage, type RestrictionType, type SourceEvent,
} from '@guarded-view/core';
import { ApiError, failureMessage, type Action } from './api.http.ts';
import type { ApiClient } from './api.ts';

/**
 * An in-memory server with an ApiClient per account (BLUEPRINT.md Stage 6, step 1): the screens are
 * built and demonstrated against this until Login and the device key store exist. It follows the
 * real server's rules (who may read, send, revoke, answer and fetch a key; wrapped keys never in a
 * view; the audit log) with the same statuses and words, and api.contract.test.ts holds it to the
 * real client call for call. Nothing leaves the browser tab and nothing survives a reload.
 */

// nova: stand-in accounts and device keys — replaced by Login (SS1's keystore + POST
// /api/identity/register) and GET /api/users once the key store is on main. Only the fake uses these.
export const DEMO_ACCOUNT = 'amaurys';
export const DEMO_USERS = ['amaurys', 'brian', 'christopher', 'fergie'];

// The same limits as the server (packages.ts, audit.ts): live packages one account may hold, and the
// minute inside which one party's repeats of an action share an audit row.
const MAX_LIVE_PACKAGES_PER_RECIPIENT = 64;
const AUDIT_COALESCE_MS = 60 * 1000;

/** True when `key` is a property the object itself holds, so `toString` and `__proto__` are never members. */
const has = (record: object, key: string): boolean => Object.hasOwn(record, key);

/**
 * The shape POST /api/packages/:id/events accepts: control fields, and on a permit request the summary
 * and maybe one frame (patent 728, invariant 4). Whether a frame is allowed for the package is checked
 * against what the fake stores, in `sendEvent`.
 */
function validEvent(event: unknown): event is SourceEvent {
  if (typeof event !== 'object' || event === null || Array.isArray(event)) return false;
  const e = event as Record<string, unknown>;
  if (Object.keys(e).some((k) => !['kind', 'at', 'viewerId', 'unmet', 'summary', 'frameJpeg'].includes(k))) return false;
  if (typeof e['viewerId'] !== 'string' || !Number.isSafeInteger(e['at']) || (e['at'] as number) < 0) return false;
  const situation = has(e, 'summary') || has(e, 'frameJpeg');
  if (e['kind'] === 'DISPLAYED') return e['unmet'] === undefined && !situation;
  if (e['kind'] !== 'REFUSED' && e['kind'] !== 'PERMIT_REQUEST' && e['kind'] !== 'CONCEALED') return false;
  const unmet = e['unmet'];
  const controlOk = Array.isArray(unmet) && unmet.length <= RESTRICTION_TYPES.length && new Set(unmet).size === unmet.length
    && unmet.every((t) => (RESTRICTION_TYPES as readonly unknown[]).includes(t));
  if (!controlOk) return false;
  if (e['kind'] !== 'PERMIT_REQUEST') return !situation;
  return parseSaSummary(e['summary']) !== null && (!has(e, 'frameJpeg') || isFrameJpeg(e['frameJpeg']));
}

const RSA_OAEP = { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' } as const;

// Each stand-in account gets a real RSA-OAEP key pair, so the Identity Linker (WBS 10.3) checks fake
// accounts exactly as it checks real ones and a demo recipient can really unwrap. Made once per name
// per tab, because key generation is slow. The private half is non-extractable.
const demoKeys = new Map<string, Promise<CryptoKeyPair>>();

/** The key pair standing in for `id`'s device. */
function demoKeyPair(id: string): Promise<CryptoKeyPair> {
  let pair = demoKeys.get(id);
  if (!pair) {
    pair = crypto.subtle.generateKey(RSA_OAEP, false, ['wrapKey', 'unwrapKey']);
    demoKeys.set(id, pair);
  }
  return pair;
}

/** The fake adds one thing to the interface: every package it holds, so tests can inspect them. */
export interface FakeApi extends ApiClient {
  readonly sent: ProtectedPackage[];
}

/** The shared in-memory server: one store, one client per signed-in account. */
export interface FakeServer {
  /** The client for `me`, as if `me` had signed in on this device. */
  as(me: string): FakeApi;
  /** The private wrapping key of `id`'s stand-in device (what SS1's keystore will hold for real). */
  privateKey(id: string): Promise<CryptoKey>;
  readonly packages: ProtectedPackage[];
}

/** Builds a fresh in-memory server whose account list is `accounts`. */
export function createFakeServer(accounts: string[] = DEMO_USERS): FakeServer {
  // Everything the fake server holds, in plain arrays and maps.
  const packages: ProtectedPackage[] = [];
  const revoked = new Set<string>();
  const viewerTotals = new Map<string, number>();
  // The permit in force per package and recipient with the count of answers behind it: the server's
  // permit_json and permit_seq columns (WBS 12.4).
  const permits = new Map<string, { permit: PermitResponse; seq: number }>();
  // The server's audit table (FR-17, NFR-12).
  const auditLog: AuditEntry[] = [];
  // Open "sockets", per account, like the gateway's push channel (push.ts).
  const listeners = new Map<string, Set<(m: PushMessage) => void>>();

  /** An error with the words the real client shows for the same refusal. */
  const fail = (action: Action, status: number, body: unknown = null) => new ApiError(status, failureMessage(action, status, body));

  /** Appends an audit row the way the server's routes do, merging a repeat inside the coalescing window (writeAudit). */
  function record(packageId: string, actorId: string, kind: AuditKind, detail: Record<string, unknown>): void {
    const now = Date.now();
    const viewer = typeof detail['viewerId'] === 'string' ? detail['viewerId'] : null;
    const viewerOf = (row: AuditEntry) => (typeof row.detail['viewerId'] === 'string' ? row.detail['viewerId'] : null);
    const permit = (row: AuditEntry) => row.kind === 'PERMIT_REQUEST' || row.kind === 'PERMIT_RESPONSE';
    const recent = auditLog.findLast((r) => r.packageId === packageId && r.actorId === actorId && r.kind === kind
      && r.at >= now - AUDIT_COALESCE_MS && viewerOf(r) === viewer);
    const overtaken = recent && permit(recent) && auditLog.some((x) => x.seq > recent.seq && x.packageId === packageId && permit(x) && viewerOf(x) === viewer);
    if (recent && !overtaken) {
      recent.at = now;
      recent.detail = detail;
      return;
    }
    auditLog.push({ seq: auditLog.length + 1, at: now, packageId, actorId, kind, detail });
  }

  /** What the server's inbox line holds: the package without ciphertext, nonce or any key. */
  function toSummary(pkg: ProtectedPackage): PackageSummary {
    const { id, senderId, createdAt, contentType, title, restrictions, restrictionDigest } = pkg;
    return { id, senderId, createdAt, contentType, title, restrictions, restrictionDigest, revoked: revoked.has(id) };
  }

  /** A package as its reader sees it: every wrapped key stripped, the reader's own viewer total. */
  function toView(pkg: ProtectedPackage, reader: string): PackageView {
    const { recipients: _stripped, ...rest } = pkg;
    const view: PackageView = { ...rest, revoked: revoked.has(pkg.id), viewerTotal: viewerTotals.get(`${pkg.id}/${reader}`) ?? 0 };
    const held = permits.get(`${pkg.id}/${reader}`);
    if (held) {
      view.permit = held.permit;
      view.permitSeq = held.seq;
    }
    return view;
  }

  /** Looks a package up by id, or fails the way the server's 404 does. */
  function find(action: Action, id: string): ProtectedPackage {
    const pkg = packages.find((p) => p.id === id);
    if (!pkg) throw fail(action, 404);
    return pkg;
  }

  /** Delivers a push message to every open socket of `account`. */
  function pushTo(account: string, message: PushMessage): void {
    for (const listener of listeners.get(account) ?? []) listener(message);
  }

  function as(me: string): FakeApi {
    return {
      sent: packages,
      // The fake has no identities or tokens, so registering and logging in always succeed.
      async register() {},
      async login() {},
      async users(): Promise<AccountEntry[]> {
        // Same shape as GET /api/users: every account with its public wrapping key.
        return Promise.all(accounts.map(async (id) => ({
          id,
          wrappingKey: (await crypto.subtle.exportKey('jwk', (await demoKeyPair(id)).publicKey)) as Jwk,
        })));
      },
      async send(pkg) {
        // The same three refusals as POST /api/packages: someone else's name, a reused id, a name that is no account.
        if (pkg.senderId !== me) throw fail('send', 403);
        if (packages.some((p) => p.id === pkg.id)) throw fail('send', 409);
        // The server's shape checks a UI regression could trip: a title and one to 100 named recipients.
        const named = Object.keys(pkg.recipients ?? {});
        if (typeof pkg.title !== 'string' || pkg.title.trim() === '' || pkg.title.length > 100 || named.length === 0 || named.length > 100) throw fail('send', 400);
        const unknown = named.filter((r) => !accounts.includes(r));
        if (unknown.length > 0) throw fail('send', 400, { unknown });
        const full = named.filter((r) => packages.filter((p) => !revoked.has(p.id) && has(p.recipients, r)).length >= MAX_LIVE_PACKAGES_PER_RECIPIENT);
        if (full.length > 0) throw fail('send', 429, { full });
        packages.push(pkg);
        for (const recipient of Object.keys(pkg.recipients)) pushTo(recipient, { channel: 'recipient', packageId: pkg.id, arrived: true });
      },
      async inbox() {
        // What I sent plus what was sent to me, newest first, as GET /api/inbox returns them.
        return packages.filter((p) => p.senderId === me || has(p.recipients, me)).reverse().map(toSummary);
      },
      async getPackage(id) {
        // Only the sender and the named recipients may read a package (FR-15), as viewPackage does.
        const pkg = find('getPackage', id);
        if (pkg.senderId !== me && !has(pkg.recipients, me)) throw fail('getPackage', 403);
        return toView(pkg, me);
      },
      async requestKey(id): Promise<string | KeyRefusal> {
        // Same three refusals as the real key broker (notifications.ts), in the same order, each audited.
        const pkg = packages.find((p) => p.id === id);
        const wrapped = pkg && has(pkg.recipients, me) ? pkg.recipients[me] : undefined;
        const reason = !pkg ? 'UNKNOWN_PACKAGE' : wrapped === undefined ? 'NOT_RECIPIENT' : revoked.has(id) ? 'REVOKED' : null;
        // A package that does not exist leaves no row, as on the server.
        if (pkg) record(id, me, reason ? 'KEY_REFUSED' : 'KEY_RELEASED', reason ? { reason } : {});
        if (reason) return { refused: true, reason };
        return wrapped!;
      },
      async revoke(id) {
        // Sender only; the recipients' open sockets are told at once (FR-24).
        const pkg = find('revoke', id);
        if (pkg.senderId !== me) throw fail('revoke', 403);
        if (revoked.has(id)) return;
        revoked.add(id);
        record(id, me, 'REVOKED', {});
        for (const recipient of Object.keys(pkg.recipients)) pushTo(recipient, { channel: 'recipient', packageId: id, revoked: true });
      },
      async sendEvent(id, event) {
        // A recipient reports only as themselves, on a package that is still live.
        if (!validEvent(event)) throw fail('sendEvent', 400);
        if (event.viewerId !== me) throw fail('sendEvent', 403);
        const pkg = find('sendEvent', id);
        if (!has(pkg.recipients, me)) throw fail('sendEvent', 403);
        if (revoked.has(id)) throw fail('sendEvent', 409);
        // A frame is allowed only where RECORD_SA is in force for this recipient.
        if (event.kind === 'PERMIT_REQUEST' && event.frameJpeg !== undefined
          && !hasRestriction(effectiveRestrictions(pkg.restrictions, permits.get(`${id}/${me}`)?.permit ?? null), 'RECORD_SA')) throw fail('sendEvent', 400);
        // The audit row is control information; the summary and the frame exist only in the live push.
        record(id, me, event.kind, { kind: event.kind, at: event.at, viewerId: event.viewerId, ...(event.kind === 'DISPLAYED' ? {} : { unmet: event.unmet }) });
        pushTo(pkg.senderId, { channel: 'source', packageId: id, event });
      },
      async reportViewers(id, total) {
        if (!Number.isSafeInteger(total) || total < 0) throw fail('reportViewers', 400);
        const pkg = find('reportViewers', id);
        if (!has(pkg.recipients, me)) throw fail('reportViewers', 403);
        if (revoked.has(id)) throw fail('reportViewers', 409);
        // The running total never goes down (patent (2)), same as the server's MAX() update; a rise is audited.
        const key = `${id}/${me}`;
        const before = viewerTotals.get(key) ?? 0;
        if (total <= before) return before;
        viewerTotals.set(key, total);
        record(id, me, 'VIEWERS', { total });
        return total;
      },
      async respondPermit(id, viewerId, permit) {
        // Sender only, for one named recipient of a package that is still live; only that recipient hears it.
        const pkg = find('respondPermit', id);
        if (pkg.senderId !== me) throw fail('respondPermit', 403);
        if (revoked.has(id)) throw fail('respondPermit', 409);
        if (!has(pkg.recipients, viewerId)) throw fail('respondPermit', 403);
        record(id, me, 'PERMIT_RESPONSE', { viewerId, ...permit });
        const held = permits.get(`${id}/${viewerId}`);
        const seq = (held?.seq ?? 0) + 1;
        permits.set(`${id}/${viewerId}`, { permit: composePermit(held?.permit ?? null, permit), seq });
        pushTo(viewerId, { channel: 'recipient', packageId: id, permit, seq });
      },
      async audit() {
        // The sender reads every row on their own packages; anyone reads the rows of their own actions (audit.ts).
        const mine = new Set(packages.filter((p) => p.senderId === me).map((p) => p.id));
        return auditLog.filter((r) => r.actorId === me || mine.has(r.packageId)).slice(-500);
      },
      async openRequests() {
        // The newest PERMIT_REQUEST per package and viewer with no later answer, on my live packages (audit.ts).
        const mine = new Set(packages.filter((p) => p.senderId === me && !revoked.has(p.id)).map((p) => p.id));
        return auditLog
          .filter((r) => r.kind === 'PERMIT_REQUEST' && mine.has(r.packageId)
            && auditLog.findLast((n) => n.kind === 'PERMIT_REQUEST' && n.packageId === r.packageId && n.actorId === r.actorId) === r
            && !auditLog.some((a) => a.kind === 'PERMIT_RESPONSE' && a.packageId === r.packageId && a.detail['viewerId'] === r.actorId && a.seq > r.seq))
          .map((r) => ({ packageId: r.packageId, viewerId: r.actorId, at: r.detail['at'] as number, unmet: [...(r.detail['unmet'] as RestrictionType[])] }));
      },
      connect(onMessage, onStatus) {
        const mine = listeners.get(me) ?? new Set();
        listeners.set(me, mine);
        mine.add(onMessage);
        onStatus?.(true);
        return () => {
          mine.delete(onMessage);
        };
      },
    };
  }

  return {
    as,
    privateKey: async (id) => (await demoKeyPair(id)).privateKey,
    packages,
  };
}

/** A client for `me` on a fresh server of its own (what the compose tests use). */
export function createFakeApi(me: string = DEMO_ACCOUNT, accounts: string[] = DEMO_USERS): FakeApi {
  return createFakeServer(accounts).as(me);
}
