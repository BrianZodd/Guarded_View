import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/* NFR-19: the top bar lights the screen being shown and nothing else. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('app shell navigation', () => {
  it('every tab is a quiet tab, and only the open screen is pressed; "New" is not lit by default', async () => {
    // The shell picks its mode from the URL once, at load.
    history.replaceState(null, '', '/?demo=fake');
    const { App } = await import('./App.tsx');
    await act(async () => { root.render(createElement(App)); });
    const tabs = [...container.querySelectorAll<HTMLButtonElement>('nav[aria-label="Main"] button')];
    expect(tabs.map((b) => b.textContent?.replace(/\d+$/, ''))).toEqual(['Inbox', 'New', 'Requests', 'Activity']);
    expect(tabs.every((b) => b.classList.contains('secondary'))).toBe(true);
    expect(tabs.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false']);
    history.replaceState(null, '', '/');
  });
});
