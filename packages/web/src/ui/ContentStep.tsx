import { useEffect, useRef, useState, type ChangeEvent } from 'react';

/**
 * Compose step 1 (WBS 10.1): pick what to protect, a photo or a typed message, and give it a title.
 * The draft lives in memory only and is never written to storage; it is the sender's own content,
 * and it leaves this device only after encryption (FR-10).
 */

/** What the sender picked. A photo stays a File until send time, when its bytes are read for encryption. */
export type ComposeContent = { kind: 'image'; file: File } | { kind: 'text'; text: string };

// Large phone photos are a few MB; past this the package gets slow to encrypt, upload and open.
export const MAX_CONTENT_BYTES = 10 * 1024 * 1024;
// The title is stored unencrypted on the server, so keep it short.
export const MAX_TITLE_LENGTH = 100;

/** Step 1 is done when there is a photo or a non-blank message, and a title. */
export function contentReady(content: ComposeContent | null, title: string): boolean {
  if (!content || !title.trim()) return false;
  return content.kind === 'image' || content.text.trim().length > 0;
}

/** "holiday.photo.jpg" becomes "holiday.photo": the file name without its extension. */
export function titleFromFileName(name: string): string {
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name).slice(0, MAX_TITLE_LENGTH);
}

interface ContentStepProps {
  content: ComposeContent | null;
  title: string;
  onContent(content: ComposeContent | null): void;
  onTitle(title: string): void;
}

export function ContentStep({ content, title, onContent, onTitle }: ContentStepProps) {
  // Photo or message; starts on whatever was already picked, else photo.
  const [mode, setMode] = useState<'image' | 'text'>(content?.kind ?? 'image');
  const [error, setError] = useState<string | null>(null);
  // The title we filled in from a file name; if the sender has not changed it, a new file may replace it.
  const autoTitle = useRef('');
  const preview = useObjectUrl(content?.kind === 'image' ? content.file : null);

  /** Switching between photo and message clears the other kind, so only one thing is ever sent. */
  function switchMode(next: 'image' | 'text') {
    if (next === mode) return;
    setMode(next);
    setError(null);
    onContent(next === 'text' ? { kind: 'text', text: '' } : null);
  }

  /** A photo was picked: check it, keep it, and suggest a title from its file name. */
  function pickFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    // Only images are accepted, even if the file dialog was bypassed.
    if (!file.type.startsWith('image/')) {
      setError('That file is not a photo.');
      return;
    }
    if (file.size > MAX_CONTENT_BYTES) {
      setError('That photo is larger than 10 MB. Pick a smaller one.');
      return;
    }
    setError(null);
    onContent({ kind: 'image', file });
    // Fill the title only if it is empty or still the one we filled in last time.
    if (!title.trim() || title === autoTitle.current) {
      autoTitle.current = titleFromFileName(file.name);
      onTitle(autoTitle.current);
    }
  }

  return (
    <section className="card">
      <div className="segmented" role="group" aria-label="What to protect">
        <button type="button" aria-pressed={mode === 'image'} onClick={() => switchMode('image')}>Photo</button>
        <button type="button" aria-pressed={mode === 'text'} onClick={() => switchMode('text')}>Message</button>
      </div>

      {mode === 'image' ? (
        <label className="field">
          <span>Choose a photo</span>
          <input type="file" accept="image/*" onChange={pickFile} />
        </label>
      ) : (
        <label className="field">
          <span>Message</span>
          <textarea
            rows={5}
            value={content?.kind === 'text' ? content.text : ''}
            onChange={(e) => onContent({ kind: 'text', text: e.target.value })}
          />
        </label>
      )}

      {error && <p className="bad">{error}</p>}
      {preview && <img className="preview" src={preview} alt="The photo you picked" />}

      <label className="field">
        <span>Title</span>
        <input type="text" maxLength={MAX_TITLE_LENGTH} value={title} onChange={(e) => onTitle(e.target.value)} />
      </label>
      <p className="note">The recipient sees the title before the content opens, so keep anything private out of it.</p>
    </section>
  );
}

/** A temporary blob: URL for previewing a picked file, revoked as soon as the file changes or the step unmounts. */
function useObjectUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}
