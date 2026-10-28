import type { ProtectedPackage } from '@guarded-view/core';
import type { ComposeResult } from './Compose.tsx';
import type { ComposeContent } from './ContentStep.tsx';
import { bindPackage } from './packageBinder.ts';

/**
 * Glue between the compose screen and the Package Binder (WBS 10.4): turns what the sender chose
 * into bytes and a MIME type, then seals it. Kept apart from packageBinder.ts so the binder itself
 * has no screen code in it and can be tested against the real server.
 */

// The server accepts a plain MIME type with no parameters (packages/server/src/packages.ts).
const IMAGE_MIME = /^image\/[a-z0-9][a-z0-9.+-]*$/;

/** The bytes to encrypt and their MIME type: UTF-8 for a message, the file's own bytes for a photo. */
export async function contentBytes(content: ComposeContent): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (content.kind === 'text') return { bytes: new TextEncoder().encode(content.text), contentType: 'text/plain' };
  // The compose screen only accepts images; check again rather than send a type the viewer cannot show.
  if (!IMAGE_MIME.test(content.file.type)) throw new Error('only photos can be sent');
  return { bytes: new Uint8Array(await content.file.arrayBuffer()), contentType: content.file.type };
}

/** Seals the compose screen's result for `senderId`, ready for the Uploader. */
export async function sealComposition(result: ComposeResult, senderId: string): Promise<ProtectedPackage> {
  const { bytes, contentType } = await contentBytes(result.content);
  return bindPackage({
    senderId,
    title: result.title,
    contentType,
    plaintext: bytes,
    restrictions: result.restrictions,
    recipients: result.linked,
  });
}
