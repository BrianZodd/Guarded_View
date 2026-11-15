import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SituationalAssessment } from '@guarded-view/core';
import { Measure } from './Measure.tsx';
import { TICK_MS } from './useViewerSession.ts';

vi.mock('../ss2/browserAssessor.ts', () => {
  const sa: SituationalAssessment = {
    at: 0,
    camera: { status: 'ok', faces: [{ score: 0.9, box: { x: 0.4, y: 0.3, w: 0.2, h: 0.3 } }], frame: { width: 640, height: 480 }, inferenceMs: 5 },
  };
  return { createBrowserAssessor: () => Promise.resolve({ assess: () => Promise.resolve(sa), stop: () => Promise.resolve() }) };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let exported: Blob[] = [];

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  exported = [];
  URL.createObjectURL = (b: Blob | MediaSource) => { exported.push(b as Blob); return 'blob:test'; };
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  container?.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const button = (label: string): HTMLButtonElement => {
  const b = [...(container?.querySelectorAll('button') ?? [])].find((x) => x.textContent?.startsWith(label));
  if (!b) throw new Error(`no button ${label}`);
  return b;
};

async function startFor(ticks: number): Promise<void> {
  await act(async () => { button('Start').click(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(TICK_MS * (ticks - 1)); });
}

describe('measurement screen: one export, one configuration (NFR-01, NFR-07, NFR-08)', () => {
  it('keeps tick ids unique across Stop and Start and locks the settings while results exist', async () => {
    await act(async () => { root?.render(<Measure />); });
    await act(async () => { (container?.querySelector('input[type=radio]:not(:checked)') as HTMLInputElement).click(); });
    await startFor(2);
    await act(async () => { button('Stop').click(); });
    await startFor(2);
    await act(async () => { button('Stop').click(); });

    const box = container?.querySelector('input[type=checkbox]') as HTMLInputElement;
    expect(box.disabled).toBe(true);
    for (const el of container?.querySelectorAll('select, input[type=number]') ?? []) expect((el as HTMLInputElement).disabled).toBe(true);

    await act(async () => { button('Download JSON').click(); });
    const json = JSON.parse(await exported[0]!.text()) as { ticks: Array<{ n: number }> };
    const ns = json.ticks.map((t) => t.n);
    expect(ns).toEqual([1, 2, 3, 4]);

    await act(async () => { button('Clear results').click(); });
    expect(box.disabled).toBe(false);
  });
});
