import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PermitResponse, ProtectedPackage, RestrictionSet } from '@guarded-view/core';
import { createFakeServer, type FakeServer } from '../api.fake.ts';
import { ApiError } from '../api.http.ts';
import { createSourceRequests, type SourceRequest } from '../ss1/sourceRequests.ts';
import { Audit } from './Audit.tsx';
import { auditDetail } from './auditText.ts';
import { createPushHub, onReconnect } from './pushHub.ts';
import { SenderPrompt } from './SenderPrompt.tsx';

/*
 * The sender's permit prompt (patent 730-736, FR-25), the audit view (FR-17, NFR-12) and the shared
 * push channel, against the in-memory server.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SET: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'NO_EXT_DISPLAY' }] };
let server: FakeServer;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  server = createFakeServer(['amaurys', 'brian']);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const pkg: ProtectedPackage = {
  id: 'p1', senderId: 'amaurys', createdAt: 1_792_000_000_000, contentType: 'image/png', title: 'Beach', restrictions: SET,
  restrictionDigest: 'd', iv: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAAAAAAAAAAAAAAAAAAAA', recipients: { brian: 'w' },
};
const request: SourceRequest = { packageId: 'p1', viewerId: 'brian', at: 5, unmet: ['NUM_VIEWERS'] };

const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
async function click(label: string): Promise<void> {
  await act(async () => { button(label).click(); });
}

async function render(
  respond: (p: string, v: string, permit: PermitResponse) => Promise<void>, withdrawn: string[] = [],
  requests: SourceRequest[] = [request], onGone: () => void = () => {},
): Promise<void> {
  const api = server.as('amaurys');
  await act(async () => {
    root.render(createElement(SenderPrompt, { api, self: 'amaurys', requests, respond, onWithdrawn: (id: string) => { withdrawn.push(id); }, onGone }));
  });
}

describe('sender permit prompt (FR-25)', () => {
  it('shows who asked, for which package and which restriction is unmet, then removes the selected one', async () => {
    await server.as('amaurys').send(pkg);
    const sent: unknown[] = [];
    await render(async (...args) => { sent.push(args); });
    expect(container.textContent).toContain('brian asked you to unlock “Beach”');
    expect(container.textContent).toContain('Limit how many people can look at once');
    await click('Remove selected');
    expect(sent).toEqual([['p1', 'brian', { decision: 'REMOVE', remove: ['NUM_VIEWERS'] }]]);
  });

  it('remove all, deny and replace each send the matching answer', async () => {
    await server.as('amaurys').send(pkg);
    const sent: PermitResponse[] = [];
    await render(async (_p, _v, permit) => { sent.push(permit); });
    await click('Remove all restrictions');
    await click('Keep it locked');
    await click('Edit restrictions');
    await click('Send these restrictions');
    expect(sent[0]).toEqual({ decision: 'REMOVE', remove: ['NUM_VIEWERS', 'NO_EXT_DISPLAY'] });
    expect(sent[1]).toEqual({ decision: 'DENY' });
    expect(sent[2]).toEqual({ decision: 'REPLACE', restrictions: SET });
  });

  it('a failed answer keeps the request and says so; the controller removes it only after success', async () => {
    await server.as('amaurys').send(pkg);
    let fail = true;
    const sources = createSourceRequests(async () => { if (fail) throw new Error('offline'); });
    sources.receive({ channel: 'source', packageId: 'p1', event: { kind: 'PERMIT_REQUEST', at: 5, viewerId: 'brian', unmet: ['NUM_VIEWERS'] } });
    await render((p, v, permit) => sources.respond(p, v, permit));
    await click('Keep it locked');
    expect(container.textContent).toContain('did not go through');
    expect(sources.list()).toHaveLength(1);
    fail = false;
    await click('Keep it locked');
    expect(sources.list()).toHaveLength(0);
  });

  it('withdrawing the package is a separate, confirmed action that revokes it', async () => {
    await server.as('amaurys').send(pkg);
    const withdrawn: string[] = [];
    await render(async () => {}, withdrawn);
    await click('Withdraw package');
    expect((await server.as('brian').getPackage('p1')).revoked).toBe(false);
    await click('Yes, withdraw');
    expect(withdrawn).toEqual(['p1']);
    expect((await server.as('brian').getPackage('p1')).revoked).toBe(true);
  });
});

describe('sender permit prompt: the situation (patent 730, FR-25, invariant 4)', () => {
  const summary = { at: 5, faceCount: 2, topScore: 0.9, location: { status: 'ok' as const, lat: 26.37, lon: -80.1, accuracyM: 12 }, displayExtended: true };

  it('shows the summary in plain words and the one picture when it came with the request', async () => {
    await server.as('amaurys').send(pkg);
    await render(async () => {}, [], [{ ...request, summary, frameJpeg: '_9j_AAAA' }]);
    expect(container.textContent).toContain('2 faces were in view of their camera.');
    expect(container.textContent).toContain('Their device put them at 26.37000, -80.10000, give or take 12 m.');
    expect(container.textContent).toContain('More than one screen is connected to their device.');
    const picture = container.querySelector('img');
    expect(picture?.getAttribute('src')).toBe('data:image/jpeg;base64,/9j/AAAA');
    expect(container.textContent).not.toContain('not kept');
  });

  it('shows no picture when none came, and says plainly that a rebuilt request lost its details', async () => {
    await server.as('amaurys').send(pkg);
    await render(async () => {}, [], [{ ...request, summary }]);
    expect(container.querySelector('img')).toBeNull();
    await render(async () => {}, [], [request]);
    expect(container.textContent).toContain('sent while you were offline and are not kept');
    expect(container.textContent).not.toContain('faces were in view');
  });

  it('the picture is gone from the screen once the request is no longer listed', async () => {
    await server.as('amaurys').send(pkg);
    await render(async () => {}, [], [{ ...request, summary, frameJpeg: '_9j_AAAA' }]);
    expect(container.querySelector('img')).not.toBeNull();
    await render(async () => {}, [], []);
    expect(container.querySelector('img')).toBeNull();
    expect(container.innerHTML).not.toContain('base64');
  });
});

describe('sender permit prompt: a request the server no longer holds open (FR-25)', () => {
  it('a 409 on the answer (the package was withdrawn elsewhere) asks the shell to re-read the open requests', async () => {
    await server.as('amaurys').send(pkg);
    let gone = 0;
    await render(async () => { throw new ApiError(409, 'The sender withdrew this.'); }, [], [request], () => { gone += 1; });
    await click('Keep it locked');
    expect(gone).toBe(1);
  });
});

describe('push hub', () => {
  it('opens one real connection for any number of subscribers, tells newcomers the status, and stops on close', async () => {
    const api = server.as('brian');
    let opened = 0;
    const counted = { ...api, connect: (...a: Parameters<typeof api.connect>) => { opened += 1; return api.connect(...a); } };
    const hub = createPushHub(counted);
    const heard: string[] = [];
    const a = hub.client.connect(() => heard.push('a'), (up) => heard.push(`a:${up}`));
    const b = hub.client.connect(() => heard.push('b'));
    const close = hub.open();
    expect(opened).toBe(1);
    // The send is announced to its recipient (arrived), then the withdrawal is: two messages, each heard by both subscribers.
    await server.as('amaurys').send(pkg);
    await server.as('amaurys').revoke('p1');
    expect(heard).toEqual(['a:false', 'a:true', 'a', 'b', 'a', 'b']);
    a(); b(); close();
  });

  it('onReconnect fires only on a return after a loss', () => {
    let n = 0;
    const f = onReconnect(() => { n += 1; });
    f(true); f(false); f(false); f(true); f(true);
    expect(n).toBe(1);
  });
});

describe('audit view (FR-17, NFR-12)', () => {
  it('lists the record newest first, with package title and plain detail', async () => {
    await server.as('amaurys').send(pkg);
    await server.as('brian').requestKey('p1');
    await server.as('brian').sendEvent('p1', { kind: 'PERMIT_REQUEST', at: 1, viewerId: 'brian', unmet: ['NUM_VIEWERS'], summary: { at: 1, faceCount: 2, topScore: 0.9 } });
    await server.as('amaurys').respondPermit('p1', 'brian', { decision: 'DENY' });
    await act(async () => { root.render(createElement(Audit, { api: server.as('amaurys') })); });
    const rows = [...container.querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('Sender answered');
    expect(rows[0]).toContain('Kept locked for brian.');
    expect(rows[0]).toContain('Beach');
    expect(rows[2]).toContain('Opened');
    await click('Refresh');
  });

  it('prints no raw detail for kinds without readable words', () => {
    expect(auditDetail({ seq: 1, at: 0, packageId: 'p', actorId: 'a', kind: 'DISPLAYED', detail: { secret: 'x' } })).toBe('');
  });
});
