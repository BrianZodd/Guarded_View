import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assessDisplay, requestScreenDetails } from './display.ts';

type W = Record<string, unknown>;

// jsdom has none of these APIs, so each test installs exactly the ones it needs.
function setup(opts: {
  isExtended?: boolean;
  permission?: PermissionState | 'throws';
  screens?: { isInternal: boolean }[] | Error;
}) {
  vi.stubGlobal('screen', opts.isExtended === undefined ? {} : { isExtended: opts.isExtended });
  if (opts.permission === 'throws') {
    vi.stubGlobal('navigator', { permissions: { query: () => Promise.reject(new TypeError('unknown name')) } });
  } else if (opts.permission) {
    vi.stubGlobal('navigator', { permissions: { query: async () => ({ state: opts.permission }) } });
  }
  if (opts.screens) {
    const s = opts.screens;
    (window as unknown as W).getScreenDetails = async () => {
      if (s instanceof Error) throw s;
      return { screens: s };
    };
  }
}

beforeEach(() => {
  delete (window as unknown as W).getScreenDetails;
});
afterEach(() => vi.unstubAllGlobals());

describe('NO_EXT_DISPLAY screen list (FR-18, patent 8, claim 10)', () => {
  it('FR-18: one internal screen is reported with isInternal', async () => {
    setup({ isExtended: false, permission: 'granted', screens: [{ isInternal: true }] });
    expect(await assessDisplay()).toEqual({ status: 'ok', isExtended: false, screens: [{ isInternal: true }] });
  });

  it('FR-18: two screens are both reported', async () => {
    setup({ isExtended: true, permission: 'granted', screens: [{ isInternal: true }, { isInternal: false }] });
    const d = await assessDisplay();
    expect(d.screens).toEqual([{ isInternal: true }, { isInternal: false }]);
    expect(d.isExtended).toBe(true);
  });

  it('NFR-21: API missing (Android Chrome) leaves screens unset', async () => {
    setup({ isExtended: false });
    const d = await assessDisplay();
    expect(d.screens).toBeUndefined();
    expect(d.isExtended).toBe(false);
  });

  it('NFR-21: permission denied leaves screens unset and says denied', async () => {
    setup({ isExtended: false, permission: 'denied', screens: [{ isInternal: true }] });
    const d = await assessDisplay();
    expect(d.status).toBe('denied');
    expect(d.screens).toBeUndefined();
  });

  it('NFR-21: a tick never prompts, so the prompt state leaves screens unset', async () => {
    const spy = vi.fn(async () => ({ screens: [{ isInternal: true }] }));
    setup({ isExtended: false, permission: 'prompt' });
    (window as unknown as W).getScreenDetails = spy;
    const d = await assessDisplay();
    expect(d.screens).toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
  });

  it('NFR-21: a throw from getScreenDetails leaves screens unset', async () => {
    setup({ isExtended: false, permission: 'granted', screens: new Error('boom') });
    expect((await assessDisplay()).screens).toBeUndefined();
  });

  it('NFR-21: a permission query that throws leaves screens unset', async () => {
    setup({ isExtended: false, permission: 'throws', screens: [{ isInternal: true }] });
    expect((await assessDisplay()).screens).toBeUndefined();
  });

  it('without isExtended the display is unsupported', async () => {
    setup({});
    expect(await assessDisplay()).toEqual({ status: 'unsupported' });
  });

  it('requestScreenDetails reports false when the API is absent or refused, true when granted', async () => {
    setup({ isExtended: false });
    expect(await requestScreenDetails()).toBe(false);
    setup({ isExtended: false, screens: Object.assign(new Error('no'), { name: 'NotAllowedError' }) });
    expect(await requestScreenDetails()).toBe(false);
    setup({ isExtended: false, screens: [{ isInternal: true }] });
    expect(await requestScreenDetails()).toBe(true);
  });
});
