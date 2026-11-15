import type { ProtectedPackage } from '@guarded-view/core';
import type { ComposeResult } from './Compose.tsx';
import { DISPLAYABLE_IMAGE_TYPES, type ComposeContent } from './ContentStep.tsx';
import { bindPackage } from './packageBinder.ts';

/**
 * Glue between the compose screen and the Package Binder (WBS 10.4): turns what the sender chose
 * into bytes and a MIME type, then seals it. Kept apart from packageBinder.ts so the binder itself
 * has no screen code in it and can be tested against the real server.
 */

/** The bytes to encrypt and their MIME type: UTF-8 for a message, the file's own bytes for a photo. */
export async function contentBytes(content: ComposeContent): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (content.kind === 'text') return { bytes: new TextEncoder().encode(content.text), contentType: 'text/plain' };
  // The compose screen only offers these types; check again rather than seal one the viewer cannot show.
  if (!(DISPLAYABLE_IMAGE_TYPES as readonly string[]).includes(content.file.type)) throw new Error('only photos can be sent');
  return { bytes: new Uint8Array(await content.file.arrayBuffer()), contentType: content.file.type };
}

// One sealed package per composition: a retry must carry the same id, which the server refuses to
// store twice, so a lost answer followed by a retry cannot deliver two packages.
const sealed = new WeakMap<ComposeResult, Promise<ProtectedPackage>>();

/** Seals the compose screen's result for `senderId`, ready for the Uploader. Asking again for the same result returns the same package. */
export function sealComposition(result: ComposeResult, senderId: string): Promise<ProtectedPackage> {
  const known = sealed.get(result);
  if (known) return known;
  const pending = (async () => {
    const { bytes, contentType } = await contentBytes(result.content);
    return bindPackage({
      senderId,
      title: result.title,
      contentType,
      plaintext: bytes,
      restrictions: result.restrictions,
      recipients: result.linked,
    });
  })();
  sealed.set(result, pending);
  // A failed seal is not kept, so the next attempt starts over.
  pending.catch(() => sealed.delete(result));
  return pending;
}
