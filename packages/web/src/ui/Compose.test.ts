import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ProtectedPackage, RestrictionSet } from '@guarded-view/core';
import { createFakeApi, createFakeServer } from '../api.fake.ts';
import { ApiError } from '../api.http.ts';
import { Compose, earlierSets, type ComposeResult } from './Compose.tsx';
import { contentReady, titleFromFileName } from './ContentStep.tsx';
import { describeContent } from './PreSendSummary.tsx';

/*
 * The compose flow driven the way a sender uses it: clicks and typing on the rendered screen,
 * against the in-memory ApiClient. Proves the four-step shape (NFR-18), the recipient list (FR-12),
 * the restriction builder (FR-11, FR-13) and the pre-send summary (FR-02).
 */

// React only flushes updates inside act() when this flag is set (same as the ss3 tests).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  // jsdom has no object URLs; the photo preview needs them.
  URL.createObjectURL = () => 'blob:preview';
  URL.revokeObjectURL = () => {};
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Renders the flow and lets the account list load. */
async function render(props: Parameters<typeof Compose>[0]): Promise<void> {
  await act(async () => {
    root.render(createElement(Compose, props));
  });
}

/** The button whose text is exactly `text`. */
function button(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((b) => b.textContent === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found;
}

/** The checkbox inside the label whose text is exactly `text`. */
function checkbox(text: string): HTMLInputElement {
  const label = [...container.querySelectorAll('label')].find((l) => l.textContent?.trim() === text);
  const input = label?.querySelector('input');
  if (!input) throw new Error(`no checkbox "${text}"`);
  return input;
}

/** The input or textarea of the `.field` label captioned `caption`. */
function field(caption: string): HTMLInputElement | HTMLTextAreaElement {
  const label = [...container.querySelectorAll('label.field')].find((l) => l.querySelector('span')?.textContent === caption);
  const input = label?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  if (!input) throw new Error(`no field "${caption}"`);
  return input;
}

/** Picks `file` in step 1's file input, the way the file dialog would. */
async function pickPhoto(file: File): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('no file input');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const PHOTO = () => new File([new Uint8Array(2048)], 'plans.png', { type: 'image/png' });

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
  });
}

/** Types into a controlled React input: set the DOM value, then fire the input event React listens for. */
async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  await act(async () => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/**
 * Waits, letting React update, until `check` passes. The account list and the Identity Linker are
 * asynchronous (the fake makes and imports real RSA keys), so some steps take a moment to settle.
 */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !check(); i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  if (!check()) throw new Error('timed out waiting for the screen to settle');
}

const peopleLoaded = () => !(container.textContent ?? '').includes('Loading people');
const linkChecked = () => !(container.textContent ?? '').includes("Checking each person's account");

/** The radio input of one security level card. */
function level(id: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[type="radio"][value="${id}"]`);
  if (!input) throw new Error(`no level "${id}"`);
  return input;
}

const openAdvanced = () => click(button('Advanced: choose each feature'));

const currentStep = () => container.querySelector('[aria-current="step"]')?.textContent ?? '';

/** Steps 1 and 2 with a photo to the given recipients; leaves the flow on step 3. */
async function fillContentAndRecipients(recipients: string[]): Promise<void> {
  await pickPhoto(PHOTO());
  await type(field('Title'), 'Plans');
  await click(button('Next'));
  await until(peopleLoaded);
  for (const person of recipients) await click(checkbox(person));
  await click(button('Next'));
}

describe('compose flow (WBS 10.1, 10.2, 10.3)', () => {
  it('NFR-18, FR-02, FR-11, FR-12: content, recipients, restrictions and summary in exactly four steps', async () => {
    const sent: ComposeResult[] = [];
    let done = 0;
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => { done++; }, onSend: async (r) => { sent.push(r); } });

    expect(container.querySelectorAll('.steps li')).toHaveLength(4);

    // Step 1: nothing picked, so Next is off until there is a photo and a title.
    expect(currentStep()).toContain('Content');
    expect(button('Next').disabled).toBe(true);
    const photo = PHOTO();
    await pickPhoto(photo);
    await type(field('Title'), 'Plans');
    expect(button('Next').disabled).toBe(false);
    await click(button('Next'));

    // Step 2: the account list without the sender; Next is off until someone is ticked.
    expect(currentStep()).toContain('Recipients');
    await until(peopleLoaded);
    expect(() => checkbox('amaurys')).toThrow();
    expect(button('Next').disabled).toBe(true);
    await click(checkbox('brian'));
    await click(button('Next'));

    // Step 3: Basic is already picked, so the sender can go straight on.
    expect(currentStep()).toContain('Restrictions');
    expect(level('basic').checked).toBe(true);
    expect(button('Next').disabled).toBe(false);
    await click(button('Next'));

    // Step 4: the summary uses the recipient's own wording for each restriction.
    expect(currentStep()).toContain('Review');
    const summary = container.querySelector('.summary')?.textContent ?? '';
    expect(summary).toContain('Plans');
    expect(summary).toContain('Photo, 2 KB (plans.png)');
    expect(summary).toContain('Only you may be in front of the screen.');
    expect(summary).toContain('Only the signed-in account brian may open this, and only with exactly one face in view');

    // The Identity Linker (WBS 10.3) checks the names before Send switches on.
    await until(linkChecked);
    expect(container.textContent).toContain('Every person is a registered account with a usable key.');
    await click(button('Send'));
    expect(sent).toHaveLength(1);
    const { linked, ...chosen } = sent[0]!;
    expect(chosen).toEqual({
      title: 'Plans',
      content: { kind: 'image', file: photo },
      recipients: ['brian'],
      restrictions: { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'ALLOW_PEOPLE', people: ['brian'] }] },
    });
    // brian's record carries his public key, usable only for wrapping a content key.
    expect(linked.map((r) => r.id)).toEqual(['brian']);
    expect(linked[0]!.wrappingKey.usages).toEqual(['wrapKey']);
    expect(done).toBe(1);
  });

  it('without a send function the flow stops at the summary with Send off', async () => {
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => {} });
    await fillContentAndRecipients(['christopher']);
    await openAdvanced();
    await click(checkbox('No second screen or projector'));
    await click(button('Next'));
    expect(button('Send').disabled).toBe(true);
    expect(container.textContent).toContain('Sending is switched off here.');
    expect(container.textContent).toContain('This opens only when the device’s own built-in screen is the only screen it can see.');
  });

  it('FR-12: a recipient whose key cannot be used keeps Send off and says who (WBS 10.3)', async () => {
    const sent: ComposeResult[] = [];
    // A server answer whose key for brian is not a real RSA key.
    const api = { users: async () => [{ id: 'brian', wrappingKey: { kty: 'RSA', n: 'AQAB', e: 'AQAB' } }] };
    await render({ api, self: 'amaurys', onDone: () => {}, onSend: async (r) => { sent.push(r); } });
    await fillContentAndRecipients(['brian']);
    await click(button('Next'));
    await until(linkChecked);
    expect(container.textContent).toContain('The key registered for “brian” cannot protect content');
    expect(button('Send').disabled).toBe(true);
    await click(button('Send'));
    expect(sent).toEqual([]);
  });

  it('NFR-19: a refused send stays on the review step and shows the Uploader\'s own words', async () => {
    let done = 0;
    const onSend = async () => { throw new ApiError(413, 'This is too big to send. Try a smaller photo or a shorter message. Nothing was sent.'); };
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => { done++; }, onSend });
    await fillContentAndRecipients(['brian']);
    await click(button('Next'));
    await until(linkChecked);
    await click(button('Send'));
    expect(container.textContent).toContain('This is too big to send.');
    expect(currentStep()).toContain('Review');
    expect(button('Send').disabled).toBe(false);
    expect(done).toBe(0);
  });

  it('a switched-on restriction with a bad value blocks Next and says why', async () => {
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => {} });
    await fillContentAndRecipients(['brian']);
    await openAdvanced();
    // Basic already switched this on.
    expect(checkbox('Limit how many people can look at once').checked).toBe(true);
    expect(button('Next').disabled).toBe(false);
    await type(field('people at a time'), '0');
    expect(button('Next').disabled).toBe(true);
    expect(container.textContent).toContain('Enter a whole number from 1 to 1000.');
  });

  it('the summary warns when a recipient is left off the "only these people" list', async () => {
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => {} });
    await fillContentAndRecipients(['brian', 'fergie']);
    // Basic starts the list with both recipients; untick fergie there.
    await openAdvanced();
    expect(checkbox('Only these people may open it').checked).toBe(true);
    const lists = container.querySelectorAll('.restriction .checklist');
    const fergie = [...(lists[0]?.querySelectorAll('label') ?? [])].find((l) => l.textContent === 'fergie')?.querySelector('input');
    await click(fergie!);
    await click(button('Next'));
    expect(container.textContent).toContain('fergie is a recipient but not on the "only these people" list');
  });

  it('back keeps what was entered, and a failed account list says so instead of showing nobody', async () => {
    const api = { users: () => Promise.reject(new Error('offline')) };
    await render({ api, self: 'amaurys', onDone: () => {} });
    await pickPhoto(PHOTO());
    await type(field('Title'), 'Note');
    await click(button('Next'));
    expect(container.textContent).toContain('The list of people could not be loaded.');
    await click(button('Back'));
    expect((field('Title') as HTMLInputElement).value).toBe('Note');
  });

  it('step 1 needs a photo or a non-blank message, and a title; a photo name suggests the title', () => {
    const photo = new File([new Uint8Array(2048)], 'beach.day.jpg', { type: 'image/jpeg' });
    expect(contentReady(null, 'Title')).toBe(false);
    expect(contentReady({ kind: 'text', text: '   ' }, 'Title')).toBe(false);
    expect(contentReady({ kind: 'text', text: 'hi' }, '  ')).toBe(false);
    expect(contentReady({ kind: 'text', text: 'hi' }, 'Title')).toBe(true);
    expect(contentReady({ kind: 'image', file: photo }, 'Title')).toBe(true);
    expect(titleFromFileName(photo.name)).toBe('beach.day');
    expect(describeContent({ kind: 'image', file: photo })).toBe('Photo, 2 KB (beach.day.jpg)');
  });
  it('FR-11, NFR-19: only photos Chrome can show are offered, so nothing is sent that the recipient cannot see', async () => {
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => {} });
    expect(() => button('Message')).toThrow();
    expect(container.querySelector('textarea')).toBeNull();
    const accept = container.querySelector<HTMLInputElement>('input[type="file"]')!.accept.split(',');
    expect(accept).toEqual(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

    // A HEIC photo (what some phones save) does not display in Chrome's image element: refused in words.
    await pickPhoto(new File([new Uint8Array(10)], 'img.heic', { type: 'image/heic' }));
    expect(container.textContent).toContain('cannot be shown to the recipient');
    await type(field('Title'), 'Plans');
    expect(button('Next').disabled).toBe(true);

    await pickPhoto(new File([new Uint8Array(10)], 'img.jpg', { type: 'image/jpeg' }));
    expect(container.textContent).not.toContain('cannot be shown to the recipient');
    expect(button('Next').disabled).toBe(false);
  });

  it('FR-10: a retried send hands over the same composition, and "already stored" on the retry counts as sent', async () => {
    const seen: ComposeResult[] = [];
    let done = 0;
    const onSend = async (r: ComposeResult) => {
      seen.push(r);
      throw seen.length === 1 ? new ApiError(0, 'No answer from the server. Try again.') : new ApiError(409, 'This was already sent.');
    };
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => { done++; }, onSend });
    await fillContentAndRecipients(['brian']);
    await click(button('Next'));
    await until(linkChecked);
    await click(button('Send'));
    expect(container.textContent).toContain('No answer from the server.');
    expect(done).toBe(0);
    await click(button('Send'));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
    expect(done).toBe(1);
  });

  it('FR-10: a send that succeeded, first time or as "already stored" on the retry, is reported as sent so the screen can say so', async () => {
    const reported: string[] = [];
    let attempts = 0;
    const onSend = async () => {
      attempts += 1;
      if (attempts === 1) throw new ApiError(0, 'No answer from the server. Try again.');
      if (attempts === 2) throw new ApiError(409, 'This was already sent.');
    };
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => {}, onSend, onSent: (r) => { reported.push(r.title); } });
    await fillContentAndRecipients(['brian']);
    await click(button('Next'));
    await until(linkChecked);
    await click(button('Send'));
    expect(reported).toEqual([]);
    await click(button('Send'));
    expect(reported).toHaveLength(1);
  });

  it('FR-10: a 409 on the first attempt is an ordinary refusal, not a success', async () => {
    let done = 0;
    const onSend = async () => { throw new ApiError(409, 'This was already sent.'); };
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => { done++; }, onSend });
    await fillContentAndRecipients(['brian']);
    await click(button('Next'));
    await until(linkChecked);
    await click(button('Send'));
    expect(done).toBe(0);
    expect(container.textContent).toContain('This was already sent.');
  });

  it('NFR-19: every checkbox and field in the compose steps is tied to its visible label', async () => {
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => {} });
    await fillContentAndRecipients(['brian', 'fergie']);
    await openAdvanced();
    for (const input of container.querySelectorAll('input')) {
      const named = input.id !== '' && container.querySelector(`label[for="${input.id}"]`)?.textContent?.trim();
      expect(named || input.getAttribute('aria-label'), `input ${input.type} has no name`).toBeTruthy();
    }
    expect(container.querySelectorAll('input[type="checkbox"]').length).toBeGreaterThan(3);
  });
});

describe('security levels on step 3 (FR-11, FR-13)', () => {
  it('FR-11: picking Sensitive or Classified sends the set of that level, and Advanced shows its switches', async () => {
    const sent: ComposeResult[] = [];
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => {}, onSend: async (r) => { sent.push(r); } });
    await fillContentAndRecipients(['brian']);
    expect(container.querySelector('.advanced')).toBeNull();
    await click(level('sensitive'));
    expect(level('sensitive').checked).toBe(true);
    await openAdvanced();
    expect(checkbox('No other phone in view').checked).toBe(true);
    expect(checkbox('No second screen or projector').checked).toBe(false);
    await click(level('classified'));
    expect(checkbox('No second screen or projector').checked).toBe(true);
    expect(container.textContent).toContain('on a phone it stays hidden until you unlock it');
    await click(button('Next'));
    await until(linkChecked);
    await click(button('Send'));
    expect(sent[0]!.restrictions.restrictions.map((r) => r.type)).toEqual(['NUM_VIEWERS', 'ALLOW_PEOPLE', 'NO_EXT_RECORDING', 'NO_EXT_DISPLAY', 'RECORD_SA']);
  });

  it('FR-11: changing one switch makes the set Custom; the level follows changed recipients', async () => {
    await render({ api: createFakeApi('amaurys'), self: 'amaurys', onDone: () => {} });
    await fillContentAndRecipients(['brian']);
    await openAdvanced();
    await click(checkbox('No other phone in view'));
    expect(level('basic').checked).toBe(false);
    expect(level('sensitive').checked).toBe(true);
    await click(checkbox('Limit how many people can see it, across every time it is opened'));
    expect(container.querySelectorAll('input[type="radio"]:checked')).toHaveLength(0);
    expect(container.textContent).toContain('Custom: you picked each feature yourself.');

    // Back on a level, adding a recipient keeps "only the people you pick" equal to the recipients.
    await click(level('basic'));
    await click(button('Back'));
    await click(checkbox('fergie'));
    await click(button('Next'));
    expect(level('basic').checked).toBe(true);
    await click(button('Next'));
    expect(container.querySelector('.summary')?.textContent).toContain('brian, fergie');
    expect(container.querySelector('.summary')?.textContent).not.toContain('never be able to open it');
  });
});

describe('reusing an earlier send\'s restrictions (FR-13)', () => {
  /** A package as the server would hold it; only its sender, title, time and restrictions matter here. */
  function sent(id: string, senderId: string, title: string, createdAt: number, restrictions: RestrictionSet): ProtectedPackage {
    return {
      id, senderId, createdAt, contentType: 'image/png', title, restrictions, restrictionDigest: 'd',
      iv: 'AAAAAAAAAAAAAAAA', ciphertext: 'AAAAAAAAAAAAAAAAAAAAAA', recipients: { brian: 'w' },
    };
  }
  const ALONE_NO_SCREEN: RestrictionSet = { version: 1, restrictions: [{ type: 'NUM_VIEWERS', max: 1 }, { type: 'NO_EXT_DISPLAY' }] };

  it('FR-13: one button per earlier send copies its restrictions into step 3', async () => {
    const server = createFakeServer(['amaurys', 'brian', 'fergie']);
    await server.as('amaurys').send(sent('p1', 'amaurys', 'Lab plans', 1, ALONE_NO_SCREEN));
    // Something brian sent to amaurys is not amaurys's own choice, so it is not offered.
    await server.as('brian').send({ ...sent('p2', 'brian', 'From brian', 2, { version: 1, restrictions: [{ type: 'MAX_VIEWERS', max: 2 }] }), recipients: { amaurys: 'w' } });
    await render({ api: server.as('amaurys'), self: 'amaurys', onDone: () => {} });
    await fillContentAndRecipients(['brian']);

    expect(currentStep()).toContain('Restrictions');
    await openAdvanced();
    expect(() => button('Same as “From brian”')).toThrow();
    await click(button('Same as “Lab plans”'));
    // The copied set is not one of the three levels, so no level card stays picked.
    expect(level('basic').checked).toBe(false);
    expect(checkbox('Limit how many people can look at once').checked).toBe(true);
    expect(checkbox('No second screen or projector').checked).toBe(true);
    // The copied set is complete and valid, so the sender can go straight to the review.
    expect(button('Next').disabled).toBe(false);
    await click(button('Next'));
    expect(container.querySelector('.summary')?.textContent).toContain('built-in screen is the only screen it can see');
  });

  it('FR-13: without an inbox to read, step 3 is unchanged', async () => {
    const api = createFakeApi('amaurys');
    await render({ api: { users: api.users }, self: 'amaurys', onDone: () => {} });
    await fillContentAndRecipients(['brian']);
    expect(container.querySelector('[aria-label="Same as an earlier send"]')).toBe(null);
  });

  it('FR-13: own sends only, newest first, one per distinct set, at most five', () => {
    const reordered: RestrictionSet = { version: 1, restrictions: [{ type: 'NO_EXT_DISPLAY' }, { type: 'NUM_VIEWERS', max: 1 }] };
    const list = [
      sent('a', 'amaurys', 'Oldest', 1, ALONE_NO_SCREEN),
      sent('b', 'amaurys', 'Same rules, other order', 2, reordered),
      sent('c', 'brian', 'Not mine', 3, { version: 1, restrictions: [{ type: 'MAX_VIEWERS', max: 9 }] }),
      ...[1, 2, 3, 4, 5].map((n) => sent(`m${n}`, 'amaurys', `Max ${n}`, 10 + n, { version: 1, restrictions: [{ type: 'MAX_VIEWERS', max: n }] })),
    ];
    const offered = earlierSets(list.map((p) => ({ ...p, revoked: false })), 'amaurys');
    expect(offered.map((e) => e.title)).toEqual(['Max 5', 'Max 4', 'Max 3', 'Max 2', 'Max 1']);
    // Without the five newer ones, the two sends with the same rules collapse into the newer one.
    expect(earlierSets(list.slice(0, 3).map((p) => ({ ...p, revoked: false })), 'amaurys').map((e) => e.title)).toEqual(['Same rules, other order']);
  });
});
