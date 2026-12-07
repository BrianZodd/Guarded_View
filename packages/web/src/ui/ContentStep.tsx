import { useEffect, useId, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { ImageIcon } from './icons.tsx';

/**
 * Compose step 1 (WBS 10.1): pick the photo to protect and give it a title. The draft lives in memory
 * only and is never written to storage; it is the sender's own content, and it leaves this device
 * only after encryption (FR-10).
 */

/** What the sender picked. A photo stays a File until send time, when its bytes are read for encryption. */
// nova: compose offers photos only because the viewer shows images only — to offer text, add a message
// mode to ContentStep and make SecureRenderer display text/plain (the project lead's open decision).
export type ComposeContent = { kind: 'image'; file: File } | { kind: 'text'; text: string };

// The image types Chrome (Android and desktop) draws in an <img>. HEIC is left out: Chrome on Android
// does not decode it, so a sender could seal a photo the recipient could never see.
export const DISPLAYABLE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'] as const;

// Large phone photos are a few MB; past this the package gets slow to encrypt, upload and open.
export const MAX_CONTENT_BYTES = 10 * 1024 * 1024;
// The title is stored unencrypted on the server, so keep it short.
export const MAX_TITLE_LENGTH = 100;

/** Step 1 is done when there is a photo (or a non-blank message, from a lower layer) and a title. */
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
  const fileId = useId();
  const titleId = useId();
  const [error, setError] = useState<string | null>(null);
  // The title we filled in from a file name; if the sender has not changed it, a new file may replace it.
  const autoTitle = useRef('');
  const preview = useObjectUrl(content?.kind === 'image' ? content.file : null);

  const [dragging, setDragging] = useState(false);

  /** A photo was picked: check it, keep it, and suggest a title from its file name. */
  function pickFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) take(file);
  }

  /** A photo dropped on the picker goes through the same checks as one chosen in the dialog. */
  function drop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) take(file);
  }

  function take(file: File) {
    // Checked again here in case the file dialog's filter was bypassed.
    if (!(DISPLAYABLE_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setError('That kind of photo cannot be shown to the recipient. Pick a JPEG, PNG, WebP, GIF or AVIF photo.');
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
      <h2>What are you protecting?</h2>
      <label
        className={`dropzone${preview ? ' has-file' : ''}${dragging ? ' dragging' : ''}`}
        htmlFor={fileId}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
      >
        <input id={fileId} className="visually-hidden" type="file" aria-label="Choose a photo" accept={DISPLAYABLE_IMAGE_TYPES.join(',')} onChange={pickFile} />
        {preview ? (
          <>
            <img className="preview" src={preview} alt="The photo you picked" />
            <span className="dropzone-action">Choose a different photo</span>
          </>
        ) : (
          <>
            <ImageIcon />
            <span className="dropzone-title">Choose a photo</span>
            <span className="note">or drop one here · JPEG, PNG, WebP, GIF or AVIF, up to 10 MB</span>
          </>
        )}
      </label>

      {error && <p className="bad" role="alert">{error}</p>}

      <label className="field" htmlFor={titleId}>
        <span>Title</span>
        <input id={titleId} type="text" maxLength={MAX_TITLE_LENGTH} value={title} onChange={(e) => onTitle(e.target.value)} />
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
