import { MAX_FRAME_BYTES, restrictionDigest, toBase64Url, type ProtectedPackage, type PushMessage, type RestrictionSet, type SaSummary, type SourceEvent } from '@guarded-view/core';
import { ApiError } from './api.http.ts';
import type { ApiClient } from './api.ts';

/**
 * One behaviour suite for every ApiClient: api.contract.test.ts runs it against the in-memory fake,
 * and packages/server/src/contract.test.ts against the real client talking to a real gateway, so the
 * two cannot drift apart (a screen proved on the fake meets the same statuses, words and pushes on
 * the server). It uses no test framework: a case throws when the behaviour is wrong.
 */

/** What a runner supplies: a signed-in client for each of `CONTRACT_ACCOUNTS`, on one shared server. */
export interface ContractHarness {
  client(id: string): Promise<ApiClient>;
}

/** The accounts every harness must know; "zed" is deliberately not one of them. */
export const CONTRACT_ACCOUNTS = ['amaurys', 'brian', 'fergie', 'christopher'] as const;

export interface ContractCase {
  name: string;
  run(h: ContractHarness): Promise<void>;
}

const ALONE: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
const PAIR: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 2 }] };
const WITH_SA: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'RECORD_SA' }] };
const TIGHT: RestrictionSet = {
  version: 1,
  restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'ALLOWED_LOCATION', lat: 26.37, lon: -80.1, radiusM: 500 }, { type: 'NO_EXT_RECORDING' }],
};
const SUMMARY: SaSummary = { at: 9, faceCount: 2, topScore: 0.9 };

/** A permit request as a recipient's device sends it: control fields plus the situation summary (patent 728). */
const ask = (viewerId: string, at: number, extra: Record<string, unknown> = {}): SourceEvent =>
  ({ kind: 'PERMIT_REQUEST', at, viewerId, unmet: ['NUM_VIEWERS'], summary: SUMMARY, ...extra }) as SourceEvent;

/** A frame of `bytes` bytes that starts like a JPEG (FF D8 FF). */
const jpeg = (bytes: number): string =>
  toBase64Url(Uint8Array.from({ length: bytes }, (_, i) => (i === 0 ? 0xff : i === 1 ? 0xd8 : i === 2 ? 0xff : i % 251)));

const random = (bytes: number) => toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));

/** Fails the case unless `actual` and `expected` serialize the same. */
function same(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}

/** Fails the case unless `promise` rejects with an ApiError of this status and message. */
async function refused(promise: Promise<unknown>, status: number, message: string): Promise<void> {
  try {
    await promise;
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    same([err.status, err.message], [status, message], 'refusal');
    return;
  }
  throw new Error(`expected a ${status} refusal, but the call succeeded`);
}

/** A sealed package as a sender's device uploads it; random bytes stand in for ciphertext and wrapped keys. */
async function seal(sender: string, recipients: string[], restrictions: RestrictionSet = ALONE): Promise<ProtectedPackage> {
  return {
    id: crypto.randomUUID(), senderId: sender, createdAt: Date.now(), contentType: 'text/plain', title: 'Plans',
    restrictions, restrictionDigest: await restrictionDigest(restrictions), iv: random(12), ciphertext: random(64),
    recipients: Object.fromEntries(recipients.map((r) => [r, random(256)])),
  };
}

/** An open push channel that collects what arrives, ready only once the server has greeted it. */
interface Listener {
  next(): Promise<PushMessage>;
  /** Fails the case if anything arrives within a short while. */
  quiet(): Promise<void>;
  stop(): void;
}

async function listen(api: ApiClient): Promise<Listener> {
  const queue: PushMessage[] = [];
  const waiting: Array<(m: PushMessage) => void> = [];
  let ready!: () => void;
  const greeted = new Promise<void>((resolve) => { ready = resolve; });
  const stop = api.connect(
    (m) => {
      const resolve = waiting.shift();
      if (resolve) resolve(m);
      else queue.push(m);
    },
    (up) => { if (up) ready(); },
  );
  await greeted;
  return {
    next: () => {
      const ready = queue.shift();
      if (ready) return Promise.resolve(ready);
      return new Promise<PushMessage>((resolve, reject) => {
        waiting.push(resolve);
        setTimeout(() => reject(new Error('no push message arrived')), 3000);
      });
    },
    async quiet() {
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (queue.length > 0) throw new Error(`unexpected push: ${JSON.stringify(queue[0])}`);
    },
    stop,
  };
}

const ids = (views: { id: string }[]) => views.map((v) => v.id);

export const contractCases: ContractCase[] = [
  {
    name: 'FR-12, FR-15, NFR-19: send, inbox and getPackage give the same readers the same answers and the same words',
    async run(h) {
      const [amaurys, brian, fergie] = await Promise.all([h.client('amaurys'), h.client('brian'), h.client('fergie')]);
      const pkg = await seal('amaurys', ['brian']);
      await amaurys.send(pkg);

      // The recipient's inbox and the sender's both hold it, the bystander's does not; never a wrapped key.
      const inbox = await brian.inbox();
      same(ids(inbox), [pkg.id], 'recipient inbox');
      same(ids(await amaurys.inbox()), [pkg.id], 'sender inbox');
      same(ids(await fergie.inbox()), [], 'bystander inbox');
      // A list line carries what the screen shows and never the ciphertext, nonce, keys or answers; getPackage has the rest.
      same(Object.keys(inbox[0]!).sort(), ['contentType', 'createdAt', 'id', 'restrictionDigest', 'restrictions', 'revoked', 'senderId', 'title'], 'summary fields');
      same(JSON.stringify(inbox).includes(pkg.ciphertext), false, 'ciphertext in the inbox');
      const full = await brian.getPackage(pkg.id);
      same([full.ciphertext, full.iv, full.revoked, full.viewerTotal, 'recipients' in full], [pkg.ciphertext, pkg.iv, false, 0, false], 'view fields');
      same((await brian.getPackage(pkg.id)).title, 'Plans', 'getPackage');
      same((await amaurys.getPackage(pkg.id)).id, pkg.id, 'sender getPackage');

      await refused(fergie.getPackage(pkg.id), 403, 'This was not sent to you.');
      await refused(brian.getPackage(crypto.randomUUID()), 404, 'This item does not exist.');
      // The three refusals of a send, none of which stores anything.
      await refused(amaurys.send(pkg), 409, 'This was already sent.');
      await refused(amaurys.send(await seal('amaurys', ['brian', 'zed'])), 400, 'The server does not know zed. Nothing was sent.');
      await refused(brian.send(await seal('amaurys', ['fergie'])), 403, 'The server refused this request. Nothing was sent.');
      same(ids(await amaurys.inbox()), [pkg.id], 'sender inbox after refusals');
    },
  },
  {
    name: 'FR-12, M4: a stored package is announced to each named recipient, by id only, and to no one else',
    async run(h) {
      const [amaurys, brian, fergie, christopher] = await Promise.all(['amaurys', 'brian', 'fergie', 'christopher'].map((id) => h.client(id)));
      const brianHears = await listen(brian!);
      const fergieHears = await listen(fergie!);
      const senderHears = await listen(amaurys!);
      const bystanderHears = await listen(christopher!);

      const pkg = await seal('amaurys', ['brian', 'fergie']);
      await amaurys!.send(pkg);
      same(await brianHears.next(), { channel: 'recipient', packageId: pkg.id, arrived: true }, 'brian push');
      same(await fergieHears.next(), { channel: 'recipient', packageId: pkg.id, arrived: true }, 'fergie push');
      await senderHears.quiet();
      await bystanderHears.quiet();

      // A refused upload announces nothing.
      await refused(amaurys!.send(pkg), 409, 'This was already sent.');
      await brianHears.quiet();
      for (const l of [brianHears, fergieHears, senderHears, bystanderHears]) l.stop();
    },
  },
  {
    name: 'FR-14, FR-15: the key broker releases the wrapped key to a named recipient only, and says why otherwise',
    async run(h) {
      const [amaurys, brian, fergie] = await Promise.all([h.client('amaurys'), h.client('brian'), h.client('fergie')]);
      const pkg = await seal('amaurys', ['brian']);
      await amaurys.send(pkg);

      same(await brian.requestKey(pkg.id), pkg.recipients['brian'], 'recipient key');
      same(await fergie.requestKey(pkg.id), { refused: true, reason: 'NOT_RECIPIENT' }, 'bystander');
      same(await amaurys.requestKey(pkg.id), { refused: true, reason: 'NOT_RECIPIENT' }, 'sender');
      same(await brian.requestKey(crypto.randomUUID()), { refused: true, reason: 'UNKNOWN_PACKAGE' }, 'unknown package');
      await amaurys.revoke(pkg.id);
      same(await brian.requestKey(pkg.id), { refused: true, reason: 'REVOKED' }, 'after revoke');
    },
  },
  {
    name: 'FR-25: a viewer event reaches the sender only, and only from a named recipient reporting as themselves',
    async run(h) {
      const [amaurys, brian, fergie] = await Promise.all([h.client('amaurys'), h.client('brian'), h.client('fergie')]);
      const pkg = await seal('amaurys', ['brian']);
      await amaurys.send(pkg);
      const senderHears = await listen(amaurys);
      const recipientHears = await listen(brian);

      const event: SourceEvent = { kind: 'REFUSED', at: 7, viewerId: 'brian', unmet: ['NUM_VIEWERS'] };
      await brian.sendEvent(pkg.id, event);
      same(await senderHears.next(), { channel: 'source', packageId: pkg.id, event }, 'sender push');
      const displayed: SourceEvent = { kind: 'DISPLAYED', at: 8, viewerId: 'brian' };
      await brian.sendEvent(pkg.id, displayed);
      same(await senderHears.next(), { channel: 'source', packageId: pkg.id, event: displayed }, 'DISPLAYED push');
      await recipientHears.quiet();

      await refused(fergie.sendEvent(pkg.id, { ...event, viewerId: 'fergie' }), 403, 'This was not sent to you.');
      await refused(brian.sendEvent(pkg.id, { ...event, viewerId: 'fergie' }), 403, 'This was not sent to you.');
      await refused(brian.sendEvent(crypto.randomUUID(), event), 404, 'This item does not exist.');
      await amaurys.revoke(pkg.id);
      await refused(brian.sendEvent(pkg.id, event), 409, 'The sender withdrew this.');
      senderHears.stop();
      recipientHears.stop();
    },
  },
  {
    name: 'FR-25, claim 1 step 4: the sender’s answer reaches the named recipient only, and is kept for the next read',
    async run(h) {
      const [amaurys, brian, fergie] = await Promise.all([h.client('amaurys'), h.client('brian'), h.client('fergie')]);
      const pkg = await seal('amaurys', ['brian', 'fergie']);
      await amaurys.send(pkg);
      const brianHears = await listen(brian);
      const fergieHears = await listen(fergie);

      await amaurys.respondPermit(pkg.id, 'brian', { decision: 'REMOVE', remove: ['NUM_VIEWERS'] });
      same(await brianHears.next(), { channel: 'recipient', packageId: pkg.id, permit: { decision: 'REMOVE', remove: ['NUM_VIEWERS'] }, seq: 1 }, 'brian push');
      await fergieHears.quiet();

      // A replacement is the permit in force whatever came before; each recipient reads only their own.
      await amaurys.respondPermit(pkg.id, 'brian', { decision: 'REPLACE', restrictions: PAIR });
      same(await brianHears.next(), { channel: 'recipient', packageId: pkg.id, permit: { decision: 'REPLACE', restrictions: PAIR }, seq: 2 }, 'replacement push');
      same((await brian.getPackage(pkg.id)).permit, { decision: 'REPLACE', restrictions: PAIR }, 'brian stored permit');
      same((await fergie.getPackage(pkg.id)).permit, undefined, 'fergie stored permit');
      same((await amaurys.getPackage(pkg.id)).permit, undefined, 'sender stored permit');
      same('permit' in (await brian.inbox())[0]!, false, 'inbox permit');

      await refused(brian.respondPermit(pkg.id, 'brian', { decision: 'DENY' }), 403, 'Only the sender can answer this, and only for someone it was sent to.');
      await refused(amaurys.respondPermit(pkg.id, 'christopher', { decision: 'DENY' }), 403, 'Only the sender can answer this, and only for someone it was sent to.');
      await refused(amaurys.respondPermit(crypto.randomUUID(), 'brian', { decision: 'DENY' }), 404, 'This item does not exist.');
      await amaurys.revoke(pkg.id);
      await refused(amaurys.respondPermit(pkg.id, 'brian', { decision: 'DENY' }), 409, 'The sender withdrew this.');
      brianHears.stop();
      fergieHears.stop();
    },
  },
  {
    name: 'FR-19: a recipient’s viewer total only rises, is kept per recipient, and is refused to anyone else',
    async run(h) {
      const [amaurys, brian, fergie, christopher] = await Promise.all(['amaurys', 'brian', 'fergie', 'christopher'].map((id) => h.client(id)));
      const pkg = await seal('amaurys', ['brian', 'fergie']);
      await amaurys!.send(pkg);

      same(await brian!.reportViewers(pkg.id, 2), 2, 'stored total after a rise');
      same(await brian!.reportViewers(pkg.id, 1), 2, 'stored total after a lower report');
      same((await brian!.getPackage(pkg.id)).viewerTotal, 2, 'brian total');
      same((await fergie!.getPackage(pkg.id)).viewerTotal, 0, 'fergie total');
      same((await amaurys!.getPackage(pkg.id)).viewerTotal, 0, 'sender total');

      await refused(amaurys!.reportViewers(pkg.id, 1), 403, 'This was not sent to you.');
      await refused(christopher!.reportViewers(pkg.id, 1), 403, 'This was not sent to you.');
      await refused(brian!.reportViewers(crypto.randomUUID(), 1), 404, 'This item does not exist.');
      await refused(brian!.reportViewers(pkg.id, -1), 400, 'The server refused this request.');
      await amaurys!.revoke(pkg.id);
      await refused(brian!.reportViewers(pkg.id, 3), 409, 'The sender withdrew this.');
      same((await brian!.getPackage(pkg.id)).viewerTotal, 2, 'total after refusals');
    },
  },
  {
    name: 'FR-24: revoking reaches every recipient, marks the package, and only the sender may do it',
    async run(h) {
      const [amaurys, brian, fergie] = await Promise.all([h.client('amaurys'), h.client('brian'), h.client('fergie')]);
      const pkg = await seal('amaurys', ['brian', 'fergie']);
      await amaurys.send(pkg);
      const brianHears = await listen(brian);
      const fergieHears = await listen(fergie);

      await refused(brian.revoke(pkg.id), 403, 'Only the sender can withdraw this.');
      await refused(amaurys.revoke(crypto.randomUUID()), 404, 'This item does not exist.');
      await amaurys.revoke(pkg.id);
      same(await brianHears.next(), { channel: 'recipient', packageId: pkg.id, revoked: true }, 'brian push');
      same(await fergieHears.next(), { channel: 'recipient', packageId: pkg.id, revoked: true }, 'fergie push');
      same((await brian.getPackage(pkg.id)).revoked, true, 'revoked flag');
      // A second revoke changes nothing and tells nobody again.
      await amaurys.revoke(pkg.id);
      await brianHears.quiet();
      brianHears.stop();
      fergieHears.stop();
    },
  },
  {
    name: 'FR-17, NFR-12: the audit read gives the sender every row on their packages and everyone else only their own actions',
    async run(h) {
      const [amaurys, brian, fergie, christopher] = await Promise.all(['amaurys', 'brian', 'fergie', 'christopher'].map((id) => h.client(id)));
      const mine = await seal('amaurys', ['brian', 'fergie']);
      const other = await seal('christopher', ['amaurys']);
      await amaurys!.send(mine);
      await christopher!.send(other);

      await brian!.requestKey(mine.id);
      await fergie!.requestKey(mine.id);
      await brian!.sendEvent(mine.id, { kind: 'REFUSED', at: 5, viewerId: 'brian', unmet: ['NUM_VIEWERS'] });
      await brian!.reportViewers(mine.id, 2);
      await amaurys!.respondPermit(mine.id, 'brian', { decision: 'DENY' });
      await christopher!.requestKey(mine.id);
      await amaurys!.revoke(mine.id);

      const rows = async (api: ApiClient) => (await api.audit()).map((r) => `${r.packageId === mine.id ? 'mine' : 'other'}:${r.actorId}:${r.kind}`);
      same(await rows(amaurys!), [
        'mine:brian:KEY_RELEASED', 'mine:fergie:KEY_RELEASED', 'mine:brian:REFUSED', 'mine:brian:VIEWERS',
        'mine:amaurys:PERMIT_RESPONSE', 'mine:christopher:KEY_REFUSED', 'mine:amaurys:REVOKED',
      ], 'sender rows');
      same(await rows(brian!), ['mine:brian:KEY_RELEASED', 'mine:brian:REFUSED', 'mine:brian:VIEWERS'], 'recipient rows');
      same(await rows(christopher!), ['mine:christopher:KEY_REFUSED'], 'outsider rows');
      const detail = (await amaurys!.audit()).find((r) => r.kind === 'PERMIT_RESPONSE')?.detail;
      same(detail, { viewerId: 'brian', decision: 'DENY' }, 'permit detail');
      same((await amaurys!.audit()).find((r) => r.kind === 'KEY_RELEASED')?.detail, {}, 'key release detail');
      same((await amaurys!.audit()).find((r) => r.kind === 'KEY_REFUSED')?.detail, { reason: 'NOT_RECIPIENT' }, 'key refusal detail');
      // Time and order are kept, and no row carries a wrapped key.
      const all = await amaurys!.audit();
      same(all.map((r) => r.seq), [...all.map((r) => r.seq)].sort((a, b) => a - b), 'order');
      same(JSON.stringify(all).includes(mine.recipients['brian']!), false, 'wrapped key in audit');
    },
  },
  {
    name: 'FR-25, NFR-23: an event with a field beyond the control-only shape is refused, so a sensor value cannot ride along',
    async run(h) {
      const [amaurys, brian] = await Promise.all([h.client('amaurys'), h.client('brian')]);
      const pkg = await seal('amaurys', ['brian']);
      await amaurys.send(pkg);
      const withFace = { kind: 'REFUSED', at: 7, viewerId: 'brian', unmet: ['NUM_VIEWERS'], faceCount: 2 } as unknown as SourceEvent;
      await refused(brian.sendEvent(pkg.id, withFace), 400, 'The server refused this request.');
      const unmetOnDisplayed = { kind: 'DISPLAYED', at: 7, viewerId: 'brian', unmet: [] } as unknown as SourceEvent;
      await refused(brian.sendEvent(pkg.id, unmetOnDisplayed), 400, 'The server refused this request.');
      same((await amaurys.audit()).filter((r) => r.kind === 'REFUSED' || r.kind === 'DISPLAYED'), [], 'rows written for refused events');
    },
  },
  {
    name: 'FR-17, FR-25: a key request for a package that does not exist leaves no row, and a repeating caller costs one row',
    async run(h) {
      const [amaurys, brian, fergie] = await Promise.all([h.client('amaurys'), h.client('brian'), h.client('fergie')]);
      const pkg = await seal('amaurys', ['brian']);
      await amaurys.send(pkg);
      const ghost = crypto.randomUUID();
      for (let i = 0; i < 25; i++) await fergie.requestKey(ghost);
      same((await fergie.audit()).filter((r) => r.packageId === ghost), [], 'rows for an unknown package');

      // Someone who is not a recipient is still recorded, once per minute, and the sender sees it.
      for (let i = 0; i < 25; i++) await fergie.requestKey(pkg.id);
      for (let i = 0; i < 25; i++) await brian.requestKey(pkg.id);
      const rows = (await amaurys.audit()).filter((r) => r.packageId === pkg.id).map((r) => `${r.actorId}:${r.kind}`);
      same(rows, ['fergie:KEY_REFUSED', 'brian:KEY_RELEASED'], 'rows after repeats');
    },
  },
  {
    name: 'FR-25: the sender reads the permit requests still open directly, whatever else the audit log holds',
    async run(h) {
      const [amaurys, brian, fergie, christopher] = await Promise.all(['amaurys', 'brian', 'fergie', 'christopher'].map((id) => h.client(id)));
      const pkg = await seal('amaurys', ['brian', 'fergie']);
      const gone = await seal('amaurys', ['brian']);
      await amaurys!.send(pkg);
      await amaurys!.send(gone);
      same(await amaurys!.openRequests(), [], 'nothing asked yet');

      await brian!.sendEvent(pkg.id, ask('brian', 11));
      await fergie!.sendEvent(pkg.id, ask('fergie', 12));
      await brian!.sendEvent(gone.id, ask('brian', 13));
      // Another party flooding the log cannot push the requests out of reach.
      for (let i = 0; i < 40; i++) await christopher!.requestKey(pkg.id);
      const open = await amaurys!.openRequests();
      same(open.map((r) => [r.packageId, r.viewerId, r.at, r.unmet]).sort(), [
        [gone.id, 'brian', 13, ['NUM_VIEWERS']], [pkg.id, 'brian', 11, ['NUM_VIEWERS']], [pkg.id, 'fergie', 12, ['NUM_VIEWERS']],
      ].sort(), 'open requests');
      same(await brian!.openRequests(), [], 'a recipient has none to answer');

      await amaurys!.revoke(gone.id);
      await amaurys!.respondPermit(pkg.id, 'brian', { decision: 'DENY' });
      same((await amaurys!.openRequests()).map((r) => [r.packageId, r.viewerId]), [[pkg.id, 'fergie']], 'after an answer and a withdrawal');
      await brian!.sendEvent(pkg.id, ask('brian', 20));
      same((await amaurys!.openRequests()).map((r) => [r.viewerId, r.at]).sort(), [['brian', 20], ['fergie', 12]], 'a newer request after the answer');
    },
  },
  {
    name: 'FR-25, patent 750: later answers build on earlier ones, and the push and the stored package carry the same count',
    async run(h) {
      const [amaurys, brian] = await Promise.all([h.client('amaurys'), h.client('brian')]);
      const pkg = await seal('amaurys', ['brian']);
      await amaurys.send(pkg);
      const brianHears = await listen(brian);

      await amaurys.respondPermit(pkg.id, 'brian', { decision: 'REPLACE', restrictions: TIGHT });
      same(await brianHears.next(), { channel: 'recipient', packageId: pkg.id, permit: { decision: 'REPLACE', restrictions: TIGHT }, seq: 1 }, 'replace push');
      // Removing one rule takes it out of the replacement; the location rule and max 1 stay.
      await amaurys.respondPermit(pkg.id, 'brian', { decision: 'REMOVE', remove: ['NO_EXT_RECORDING'] });
      same(await brianHears.next(), { channel: 'recipient', packageId: pkg.id, permit: { decision: 'REMOVE', remove: ['NO_EXT_RECORDING'] }, seq: 2 }, 'remove push');
      const afterRemove = await brian.getPackage(pkg.id);
      same([afterRemove.permit, afterRemove.permitSeq], [{ decision: 'REPLACE', restrictions: { version: 1, restrictions: TIGHT.restrictions.slice(0, 2) } }, 2], 'after remove');
      // A denial never loosens what the sender tightened.
      await amaurys.respondPermit(pkg.id, 'brian', { decision: 'DENY' });
      same(await brianHears.next(), { channel: 'recipient', packageId: pkg.id, permit: { decision: 'DENY' }, seq: 3 }, 'deny push');
      const afterDeny = await brian.getPackage(pkg.id);
      same([afterDeny.permit, afterDeny.permitSeq], [afterRemove.permit, 3], 'after deny');
      brianHears.stop();
    },
  },
  {
    name: 'FR-25, patent 728, invariant 4: a permit request carries its summary, a frame only where RECORD_SA is in force, and none of it is kept',
    async run(h) {
      const [amaurys, brian] = await Promise.all([h.client('amaurys'), h.client('brian')]);
      const plain = await seal('amaurys', ['brian']);
      const watched = await seal('amaurys', ['brian'], WITH_SA);
      await amaurys.send(plain);
      await amaurys.send(watched);
      const senderHears = await listen(amaurys);
      const refusal = 'The server refused this request.';

      // The summary always travels, and reaches the sender as sent.
      await brian.sendEvent(plain.id, ask('brian', 1));
      same(await senderHears.next(), { channel: 'source', packageId: plain.id, event: ask('brian', 1) }, 'summary push');
      // A request without one, or with a field beyond the summary's shape, is refused.
      const { summary: _gone, ...bare } = ask('brian', 2) as Extract<SourceEvent, { kind: 'PERMIT_REQUEST' }>;
      await refused(brian.sendEvent(plain.id, bare as unknown as SourceEvent), 400, refusal);
      await refused(brian.sendEvent(plain.id, ask('brian', 2, { summary: { ...SUMMARY, boxes: [] } })), 400, refusal);
      // Only a permit request may carry the situation.
      await refused(brian.sendEvent(plain.id, { kind: 'REFUSED', at: 2, viewerId: 'brian', unmet: ['NUM_VIEWERS'], summary: SUMMARY } as unknown as SourceEvent), 400, refusal);

      // A frame needs RECORD_SA on the package, is a small JPEG, and goes to the sender alone.
      await refused(brian.sendEvent(plain.id, ask('brian', 3, { frameJpeg: jpeg(500) })), 400, refusal);
      const frame = jpeg(2000);
      await brian.sendEvent(watched.id, ask('brian', 4, { frameJpeg: frame }));
      same(await senderHears.next(), { channel: 'source', packageId: watched.id, event: ask('brian', 4, { frameJpeg: frame }) }, 'frame push');
      await refused(brian.sendEvent(watched.id, ask('brian', 5, { frameJpeg: jpeg(MAX_FRAME_BYTES + 1) })), 400, refusal);
      await refused(brian.sendEvent(watched.id, ask('brian', 5, { frameJpeg: toBase64Url(new Uint8Array(500).fill(7)) })), 400, refusal);

      // The sender's answers change what is in force: removing RECORD_SA closes the door, replacing the set to add it opens it.
      await amaurys.respondPermit(watched.id, 'brian', { decision: 'REMOVE', remove: ['RECORD_SA'] });
      await refused(brian.sendEvent(watched.id, ask('brian', 6, { frameJpeg: frame })), 400, refusal);
      await amaurys.respondPermit(plain.id, 'brian', { decision: 'REPLACE', restrictions: WITH_SA });
      await brian.sendEvent(plain.id, ask('brian', 7, { frameJpeg: frame }));

      // Nothing of it is kept: the audit rows and the open requests are control information.
      const rows = await amaurys.audit();
      same(JSON.stringify(rows).includes(frame), false, 'frame in the audit');
      same(JSON.stringify(rows).includes('faceCount'), false, 'summary in the audit');
      same(rows.filter((r) => r.kind === 'PERMIT_REQUEST').every((r) => Object.keys(r.detail).sort().join() === 'at,kind,unmet,viewerId'), true, 'permit request detail');
      const open = await amaurys.openRequests();
      same(JSON.stringify(open).includes(frame) || JSON.stringify(open).includes('faceCount'), false, 'situation in open requests');
      same(open.every((r) => Object.keys(r).sort().join() === 'at,packageId,unmet,viewerId'), true, 'open request fields');
      senderHears.stop();
    },
  },
  {
    name: 'FR-12: a recipient holds a bounded number of live packages; the sender is told in plain words, and withdrawing frees room',
    async run(h) {
      const [amaurys, brian] = await Promise.all([h.client('amaurys'), h.client('brian')]);
      const sent: string[] = [];
      let refusal: unknown;
      for (let i = 0; i < 200 && !refusal; i++) {
        const pkg = await seal('amaurys', ['brian']);
        try {
          await amaurys.send(pkg);
          sent.push(pkg.id);
        } catch (err) {
          refusal = err;
        }
      }
      if (!(refusal instanceof ApiError)) throw new Error('the inbox never filled');
      same([refusal.status, refusal.message], [429, 'brian cannot take more right now, because their inbox is full. Nothing was sent.'], 'full inbox');
      same(ids(await brian.inbox()).length > 0, true, 'what was stored is still there');
      await amaurys.revoke(sent[0]!);
      await amaurys.send(await seal('amaurys', ['brian']));
    },
  },
  {
    name: 'NFR-22: the push channel reports when it is up, and after disconnecting nothing more is delivered',
    async run(h) {
      const [amaurys, brian] = await Promise.all([h.client('amaurys'), h.client('brian')]);
      const pkg = await seal('amaurys', ['brian']);
      await amaurys.send(pkg);
      const hears = await listen(brian);
      hears.stop();
      await amaurys.revoke(pkg.id);
      await hears.quiet();
    },
  },
];
