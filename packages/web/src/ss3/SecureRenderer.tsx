import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from 'react';
import type { ViewerState } from '@guarded-view/core';
import type { ViewerSession } from './useViewerSession.ts';

/**
 * WBS 11.3. The one component allowed to put decrypted content on screen; SS4's `Viewer.tsx` mounts
 * it rather than rendering content itself (DECISIONS.md 2026-10-04). The overlay is the default and
 * the content element exists only while the session is VISIBLE with an object URL, so leaving
 * VISIBLE removes it in that same render. It never stores or revokes the URL and never holds bytes:
 * the hook and the key gate own both (ordering contract 1; FR-16, NFR-11).
 */

export interface SecureRendererProps {
  state: ViewerState;
  objectUrl: string | null;
  contentType: string;
  /**
   * When given, a hidden page or lost focus conceals the session at once, dropping the plaintext. The
   * session itself then refuses to release while the page is hidden or the window unfocused.
   */
  send?: ViewerSession['send'];
  /** What the overlay shows. Refusal copy comes from the viewer screen (NFR-19 lives in describe.ts). */
  overlay?: ReactNode;
  alt?: string;
}

// nova: images only — text/* has no clean path from an object URL to the screen that keeps the
// plaintext out of React state; open item in ROADMAP.md.
export const isRenderable = (contentType: string): boolean => contentType.startsWith('image/');

// A web page cannot block a screenshot; these only stop the casual save/copy paths (DECISIONS.md).
const CONTENT_STYLE: CSSProperties = {
  display: 'block',
  maxWidth: '100%',
  userSelect: 'none',
  WebkitUserSelect: 'none',
  WebkitTouchCallout: 'none',
};

const prevent = (e: SyntheticEvent): void => e.preventDefault();

const pageHiddenNow = (): boolean => document.visibilityState === 'hidden';

/** On screen but not focused (a permission prompt, another window): touching the page is what brings it back. */
export const UNFOCUSED_TEXT = 'Tap here to show it again. It stays hidden while another window or pop-up has the screen.';

export function SecureRenderer({ state, objectUrl, contentType, send, overlay, alt = '' }: SecureRendererProps) {
  const [pageHidden, setPageHidden] = useState(pageHiddenNow);
  const [unfocused, setUnfocused] = useState(false);
  const stateRef = useRef(state);
  const sendRef = useRef(send);
  stateRef.current = state;
  sendRef.current = send;

  useEffect(() => {
    // A disallowing DECISION is the machine's existing way out of VISIBLE; it conceals through the
    // hook's `transition`, which drops the plaintext (ordering contract 1). The hook also withholds
    // release and the DISPLAYED report until focus returns, so the overlay and the audit agree.
    const conceal = (): void => {
      if (stateRef.current === 'VISIBLE') {
        sendRef.current?.({ kind: 'DECISION', decision: { at: Date.now(), allow: false, verdicts: [], unmet: [], latencyMs: 0 } });
      }
    };
    const onVisibility = (): void => {
      setPageHidden(pageHiddenNow());
      if (pageHiddenNow()) conceal();
    };
    const onBlur = (): void => { setUnfocused(true); conceal(); };
    const onFocus = (): void => setUnfocused(false);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const show = state === 'VISIBLE' && objectUrl !== null && !pageHidden && !unfocused && isRenderable(contentType);

  return (
    <div className="gv-secure" data-state={state}>
      {show ? (
        <img
          src={objectUrl}
          alt={alt}
          draggable={false}
          onContextMenu={prevent}
          onDragStart={prevent}
          style={CONTENT_STYLE}
        />
      ) : (
        <div role="status" className="gv-overlay">
          {pageHidden && state === 'VISIBLE' ? 'Hidden while this window is in the background.'
            : unfocused && !pageHidden && state !== 'REVOKED' && state !== 'CLOSED' ? (
              <div>
                <p>{UNFOCUSED_TEXT}</p>
                {/* The tap itself returns focus on Android; window.focus() covers a desktop click. */}
                <button type="button" className="secondary" onClick={() => window.focus()}>Show it</button>
              </div>
            ) : (overlay ?? 'Content concealed')}
        </div>
      )}
    </div>
  );
}
