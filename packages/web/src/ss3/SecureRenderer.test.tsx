import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ViewerEvent, ViewerState } from '@guarded-view/core';
import { SecureRenderer, UNFOCUSED_TEXT, type SecureRendererProps } from './SecureRenderer.tsx';

/*
 * The renderer is the only component allowed to put decrypted content on screen. These tests read
 * the committed DOM after each render, because "the user cannot see it" means "it is not in the DOM".
 */

const URL_1 = 'blob:https://localhost/content-1';
const ALL_STATES: ViewerState[] = ['CONCEALED', 'VISIBLE', 'AWAITING_SOURCE_PERMIT', 'REVOKED', 'CLOSED'];

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
  setVisibility('visible');
});

async function render(props: Partial<SecureRendererProps> = {}): Promise<void> {
  const full: SecureRendererProps = { state: 'CONCEALED', objectUrl: null, contentType: 'image/png', ...props };
  await act(async () => {
    root?.render(<SecureRenderer {...full} />);
  });
}

const img = (): HTMLImageElement | null => container?.querySelector('img') ?? null;
const overlay = (): Element | null => container?.querySelector('[role="status"]') ?? null;
const html = (): string => container?.innerHTML ?? '';

function setVisibility(v: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => v === 'hidden' });
}

describe('SecureRenderer', () => {
  it('FR-20, FR-16: the content element exists only in VISIBLE with an object URL', async () => {
    for (const state of ALL_STATES) {
      await render({ state, objectUrl: URL_1 });
      if (state === 'VISIBLE') {
        expect(img()?.getAttribute('src')).toBe(URL_1);
        expect(overlay()).toBeNull();
      } else {
        expect(img(), state).toBeNull();
        expect(overlay(), state).not.toBeNull();
        expect(html(), state).not.toContain('blob:');
      }
    }
  });

  it('FR-21: VISIBLE with a null object URL shows the overlay, not an empty image', async () => {
    await render({ state: 'VISIBLE', objectUrl: null });
    expect(img()).toBeNull();
    expect(overlay()).not.toBeNull();
  });

  it('FR-23, NFR-11: VISIBLE -> CONCEALED removes the image on that same render', async () => {
    await render({ state: 'VISIBLE', objectUrl: URL_1 });
    expect(img()).not.toBeNull();
    // The hook clears the URL and changes the state together; the state alone must be enough.
    await render({ state: 'CONCEALED', objectUrl: URL_1 });
    expect(img()).toBeNull();
    expect(overlay()).not.toBeNull();
  });

  it('FR-16, NFR-11: nothing left in the DOM carries the old object URL after concealing', async () => {
    await render({ state: 'VISIBLE', objectUrl: URL_1 });
    await render({ state: 'CONCEALED', objectUrl: null });
    expect(html()).not.toContain('blob:');
    expect(container?.querySelectorAll('[src]').length).toBe(0);
  });

  it('FR-24: REVOKED and CLOSED conceal even if a stale URL is still passed in', async () => {
    for (const state of ['REVOKED', 'CLOSED'] as const) {
      await render({ state: 'VISIBLE', objectUrl: URL_1 });
      await render({ state, objectUrl: URL_1 });
      expect(img(), state).toBeNull();
    }
  });

  it('FR-21: a content type the renderer cannot show conceals rather than guessing', async () => {
    await render({ state: 'VISIBLE', objectUrl: URL_1, contentType: 'text/plain' });
    expect(img()).toBeNull();
    expect(html()).not.toContain('blob:');
  });

  it('the overlay shows what the viewer screen passes in', async () => {
    await render({ state: 'CONCEALED', overlay: <span>Someone else can see the screen.</span> });
    expect(overlay()?.textContent).toBe('Someone else can see the screen.');
  });

  it('cheap hardening: no drag, no context menu, no selection or touch callout on the content', async () => {
    await render({ state: 'VISIBLE', objectUrl: URL_1 });
    const el = img();
    expect(el?.getAttribute('draggable')).toBe('false');
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    el?.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    const drag = new Event('dragstart', { bubbles: true, cancelable: true });
    el?.dispatchEvent(drag);
    expect(drag.defaultPrevented).toBe(true);
    expect(el?.style.userSelect).toBe('none');
  });

  it('FR-23: a hidden page removes the content and conceals the session', async () => {
    const send = vi.fn<(e: ViewerEvent) => void>();
    await render({ state: 'VISIBLE', objectUrl: URL_1, send });
    await act(async () => {
      setVisibility('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(img()).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    const event = send.mock.calls[0]?.[0];
    expect(event?.kind === 'DECISION' && event.decision.allow).toBe(false);

    await act(async () => {
      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(img()?.getAttribute('src')).toBe(URL_1);
  });

  it('FR-23: losing window focus removes the content until focus returns', async () => {
    const send = vi.fn<(e: ViewerEvent) => void>();
    await render({ state: 'VISIBLE', objectUrl: URL_1, send });
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(img()).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    expect(overlay()?.textContent).toContain(UNFOCUSED_TEXT);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(img()).not.toBeNull();
  });

  it('FR-23, NFR-19: while unfocused but on screen, even when already concealed, it says to tap rather than repeat the refusal', async () => {
    await render({ state: 'CONCEALED', overlay: 'We cannot see you.' });
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(overlay()?.textContent).toContain(UNFOCUSED_TEXT);
    expect(overlay()?.querySelector('button')?.textContent).toBe('Show it');
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(overlay()?.textContent).toBe('We cannot see you.');
  });

  it('a hidden page while already concealed sends nothing', async () => {
    const send = vi.fn<(e: ViewerEvent) => void>();
    await render({ state: 'CONCEALED', send });
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(send).not.toHaveBeenCalled();
  });
});
