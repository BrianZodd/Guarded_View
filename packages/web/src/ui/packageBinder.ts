import {
  encryptContent, parseRestrictionSet, restrictionDigest, toBase64Url,
  type ProtectedPackage, type RestrictionSet,
} from '@guarded-view/core';
import type { LinkedRecipient } from './identityLinker.ts';

/**
 * WBS 10.4, the Package Binder: seals content on the sender's device. The content is encrypted with
 * a fresh AES-256-GCM key, with the package id and the canonical restriction set as additional
 * authenticated data, so changing either makes decryption fail (FR-09, FR-10). The content key is
 * then wrapped once per recipient with the key the Identity Linker (10.3) resolved, and only the
 * wrapped copies leave this function (FR-08, FR-15). The server never sees plaintext or a usable key.
 */

/** Everything the binder needs: who is sending what, to whom, under which restrictions. */
export interface BindInput {
  senderId: string;
  title: string;
  /** MIME type of the plaintext, e.g. image/jpeg or text/plain. */
  contentType: string;
  /** The content itself. The binder zeroes this buffer when it is done with it. */
  plaintext: Uint8Array;
  restrictions: RestrictionSet;
  /** From the Identity Linker: each recipient's id and their wrap-only public key. */
  recipients: LinkedRecipient[];
}

/**
 * Seals `input` into a ProtectedPackage ready for the Uploader (10.5). `id` and `now` are
 * replaceable for tests; in the app they are a random UUID v4 and the current time.
 */
export async function bindPackage(input: BindInput, id: string = crypto.randomUUID(), now: number = Date.now()): Promise<ProtectedPackage> {
  try {
    // Validate the set with the same rules the server and the recipient apply, and bind that exact set.
    const restrictions = parseRestrictionSet(input.restrictions);
    // At least one recipient, each named once: a duplicate would silently overwrite a wrapped key.
    const ids = input.recipients.map((r) => r.id);
    if (ids.length === 0) throw new Error('a package needs at least one recipient');
    if (new Set(ids).size !== ids.length) throw new Error('a recipient is listed twice');

    // A fresh key for this package only. Web Crypto can wrap a key only if it is extractable, so this
    // sender-side key is (SS1's approach, packages/web/src/ss1/unwrap.test.ts); it is used to encrypt
    // and wrap here, never exported in the clear, and dropped when this function returns. Every
    // recipient unwraps it as non-extractable (ss1/unwrap.ts).
    const contentKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);

    // FR-09, FR-10: encrypt with the package id and restriction set bound in as additional data.
    const { iv, ciphertext } = await encryptContent(contentKey, input.plaintext, id, restrictions);

    // FR-15: one RSA-OAEP-wrapped copy of the content key per recipient, keyed by account id.
    const wrapped = await Promise.all(input.recipients.map(async (r) => {
      const bytes = await crypto.subtle.wrapKey('raw', contentKey, r.wrappingKey, { name: 'RSA-OAEP' });
      return [r.id, toBase64Url(new Uint8Array(bytes))] as const;
    }));

    return {
      id,
      senderId: input.senderId,
      createdAt: now,
      contentType: input.contentType,
      title: input.title,
      restrictions,
      // The server recomputes this and refuses the package if it does not match the set.
      restrictionDigest: await restrictionDigest(restrictions),
      iv,
      ciphertext,
      recipients: Object.fromEntries(wrapped),
    };
  } finally {
    // Only ciphertext survives: the plaintext buffer is zeroed whether sealing worked or not.
    // (JavaScript cannot promise every copy is gone; this is the one buffer the binder owns.)
    input.plaintext.fill(0);
  }
}
