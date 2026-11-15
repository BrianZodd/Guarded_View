import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ProtectedPackage, RestrictionSet } from '@guarded-view/core';
import { createFakeServer, type FakeServer } from '../api.fake.ts';
import { Inbox, restrictionSummary } from './Inbox.tsx';

/*
 * The inbox (WBS 14.1) driven by clicks against the in-memory server: received and sent are split by
 * account, a sent item is withdrawn only after a confirming second press (FR-24), and a withdrawal
 * reaches an open recipient inbox without a reload. Lists never decrypt anything, so the packages
 * here carry placeholder ciphertext.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALONE: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }] };
let server: FakeServer;
let container: HTMLDivElement;
let root: Root;
let opened: string[];

beforeEach(() => {
  server = createFakeServer(['amaurys', 'brian', 'fergie']);
  opened = [];
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** A package from `sender` to `to`, as the server would hold it. */
function pkg(id: string, sender: string, to: string[], title: string): ProtectedPackage {
  return {
    id, senderId: sender, createdAt: 1_792_000_000_000, contentType: 'image/png', title,
    restrictions: ALONE, restrictionDigest: 'd', iv: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAAAAAAAAAAAAAAAAAAAA',
    recipients: Object.fromEntries(to.map((r) => [r, 'wrapped'])),
  };
}

/** Renders `me`'s inbox and lets the list load. */
async function render(me: string, api = server.as(me)): Promise<void> {
  await act(async () => {
    root.render(createElement(Inbox, { api, self: me, onOpen: (id: string) => { opened.push(id); }, onCompose: () => {} }));
  });
}

/** The list items under the heading `heading`. */
function rows(heading: string): HTMLLIElement[] {
  const section = [...container.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === heading);
  return [...(section?.querySelectorAll<HTMLLIElement>('li') ?? [])];
}

/** The button inside `scope` whose text is exactly `text`. */
function button(scope: Element, text: string): HTMLButtonElement {
  const found = [...scope.querySelectorAll('button')].find((b) => b.textContent === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found;
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
  });
}

describe('inbox (WBS 14.1)', () => {
  it('FR-02: received and sent are listed apart, with the sender and the restrictions in plain words', async () => {
    await server.as('brian').send(pkg('p1', 'brian', ['amaurys'], 'Beach'));
    await server.as('amaurys').send(pkg('p2', 'amaurys', ['fergie'], 'Plans'));
    await server.as('fergie').send(pkg('p3', 'fergie', ['brian'], 'Not mine'));
    await render('amaurys');

    const received = rows('Received');
    expect(received).toHaveLength(1);
    expect(received[0]!.textContent).toContain('Beach');
    expect(received[0]!.textContent).toContain('from brian');
    expect(received[0]!.textContent).toContain('Only you may be in front of the screen.');
    const sent = rows('Sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.textContent).toContain('Plans');
    // A package between two other people is not listed at all.
    expect(container.textContent?.includes('Not mine')).toBe(false);

    await click(button(received[0]!, 'Open'));
    expect(opened).toEqual(['p1']);
  });

  it('FR-24: withdrawing takes a second, confirming press, then shows on both sides', async () => {
    await server.as('amaurys').send(pkg('p2', 'amaurys', ['brian'], 'Plans'));
    // As on the real server, only the sender can withdraw.
    let refused = false;
    await server.as('brian').revoke('p2').catch(() => { refused = true; });
    expect(refused).toBe(true);
    await render('amaurys');

    await click(button(rows('Sent')[0]!, 'Withdraw'));
    expect(server.packages).toHaveLength(1);
    // "No" backs out without withdrawing.
    await click(button(rows('Sent')[0]!, 'No'));
    await click(button(rows('Sent')[0]!, 'Withdraw'));
    await click(button(rows('Sent')[0]!, 'Yes, withdraw'));

    const sent = rows('Sent')[0]!;
    expect(sent.textContent).toContain('Withdrawn');
    expect([...sent.querySelectorAll('button')]).toHaveLength(0);
    expect((await server.as('brian').getPackage('p2')).revoked).toBe(true);
  });

  it('FR-24: a withdrawal reaches an open recipient inbox at once, and the item can no longer be opened', async () => {
    await server.as('amaurys').send(pkg('p2', 'amaurys', ['brian'], 'Plans'));
    await render('brian');
    expect(button(rows('Received')[0]!, 'Open').disabled).toBe(false);

    await act(async () => {
      await server.as('amaurys').revoke('p2');
    });
    const row = rows('Received')[0]!;
    expect(row.textContent).toContain('Withdrawn');
    expect(button(row, 'Open').disabled).toBe(true);
  });

  it('FR-12, M4: a package sent while the inbox is open appears without leaving the screen', async () => {
    await render('brian');
    expect(rows('Received')).toHaveLength(0);
    await act(async () => {
      await server.as('amaurys').send(pkg('p7', 'amaurys', ['brian'], 'Live one'));
    });
    expect(rows('Received')).toHaveLength(1);
    expect(rows('Received')[0]!.textContent).toContain('Live one');
    // Someone else's package is announced to no one else.
    await act(async () => {
      await server.as('amaurys').send(pkg('p8', 'amaurys', ['fergie'], 'Not for brian'));
    });
    expect(container.textContent?.includes('Not for brian')).toBe(false);
  });

  it('FR-12: pressing Inbox again (a new refresh value) and returning to the page each read the list again', async () => {
    let reads = 0;
    const counting = { ...server.as('brian'), inbox: async () => { reads += 1; return []; } };
    const mount = (refresh: number) => act(async () => {
      root.render(createElement(Inbox, { api: counting, self: 'brian', refresh, onOpen: () => {}, onCompose: () => {} }));
    });
    await mount(0);
    expect(reads).toBe(1);
    await mount(1);
    expect(reads).toBe(2);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(reads).toBe(2);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(reads).toBe(3);
  });

  it('an older read that answers after a newer one does not overwrite it', async () => {
    const answers: Array<() => void> = [];
    let n = 0;
    const slow = {
      ...server.as('brian'),
      inbox: () => new Promise<never[]>((resolve) => {
        const mine = ++n;
        answers.push(() => resolve(mine === 1 ? [] as never[] : ([{ ...pkg('p1', 'amaurys', ['brian'], 'Newest'), revoked: false, viewerTotal: 0 }] as never[])));
      }),
    };
    await act(async () => { root.render(createElement(Inbox, { api: slow, self: 'brian', refresh: 0, onOpen: () => {}, onCompose: () => {} })); });
    await act(async () => { root.render(createElement(Inbox, { api: slow, self: 'brian', refresh: 1, onOpen: () => {}, onCompose: () => {} })); });
    await act(async () => { answers[1]!(); });
    await act(async () => { answers[0]!(); });
    expect(rows('Received')[0]!.textContent).toContain('Newest');
  });

  it('empty lists say so, and a failed load says why and offers to try again', async () => {
    await render('fergie');
    expect(container.textContent).toContain('Nothing has been sent to you yet.');
    expect(container.textContent).toContain('You have not sent anything yet.');

    let calls = 0;
    const flaky = { ...server.as('fergie'), inbox: async () => { calls += 1; if (calls === 1) throw new Error('offline'); return []; } };
    await render('fergie', flaky);
    expect(container.textContent).toContain('The inbox could not be loaded.');
    await click(button(container, 'Try again'));
    expect(container.textContent).toContain('Nothing has been sent to you yet.');
  });

  it('a failed withdrawal leaves the item as it was and says so', async () => {
    await server.as('amaurys').send(pkg('p2', 'amaurys', ['brian'], 'Plans'));
    const failing = { ...server.as('amaurys'), revoke: async () => { throw new Error('offline'); } };
    await render('amaurys', failing);
    await click(button(rows('Sent')[0]!, 'Withdraw'));
    await click(button(rows('Sent')[0]!, 'Yes, withdraw'));
    expect(container.textContent).toContain('It could not be withdrawn.');
    expect(rows('Sent')[0]!.textContent?.includes('Withdrawn')).toBe(false);
  });

  it('the summary lists every restriction in the recipient\'s words', () => {
    const p = { ...pkg('p', 'a', ['b'], 'T'), restrictions: { version: 1 as const, restrictions: [{ type: 'NUM_VIEWERS' as const, max: 1 }, { type: 'NO_EXT_DISPLAY' as const }] }, revoked: false, viewerTotal: 0 };
    expect(restrictionSummary(p)).toBe('Only you may be in front of the screen. This opens only when the device’s own built-in screen is the only screen it can see. Phones cannot check this, so it stays hidden on them.');
  });
});
