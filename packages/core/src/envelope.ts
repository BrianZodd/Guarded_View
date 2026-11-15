import type { PermitResponse } from './protocol.ts';
import type { RestrictionSet } from './restrictions.ts';

/**
 * SS1 wire format. This is what the server stores and forwards. It never contains plaintext or an
 * unwrapped key (FR-08, NFR-11). Binary fields are base64url strings so the whole thing is JSON.
 *
 * Binding (FR-09): the AES-256-GCM additional authenticated data is
 *   utf8(`${id}\n${canonicalize(restrictions)}`)
 * so changing the restrictions, or moving the ciphertext to another package id, makes decryption
 * fail with no separate integrity check.
 */
export interface ProtectedPackage {
  /** UUID v4, generated on the sender device. */
  id: string;
  senderId: string;
  createdAt: number;
  /** MIME type of the plaintext, e.g. image/jpeg or text/plain. */
  contentType: string;
  /** Sender-supplied display name, shown before decryption. Not secret. */
  title: string;
  /** Plaintext restrictions: the recipient must read them before it can decide to decrypt. */
  restrictions: RestrictionSet;
  /** sha256 hex of canonicalize(restrictions), for audit and server display only. */
  restrictionDigest: string;
  /** 12-byte AES-GCM nonce, base64url. */
  iv: string;
  /** AES-256-GCM ciphertext with tag, base64url. */
  ciphertext: string;
  /**
   * Per-recipient wrapped content key (RSA-OAEP SHA-256 over the raw AES key), base64url,
   * keyed by recipient account id. The server releases exactly one entry to exactly its owner
   * (FR-14, FR-15) and strips the map from every other response.
   */
  recipients: Record<string, string>;
}

/**
 * What the recipient sees in the inbox and viewer: the package minus every wrapped key.
 * `viewerTotal` is the requesting recipient's persisted running viewer total (patent (2)); 0 before
 * their first view. The server stores it and never evaluates it.
 */
export type PackageView = Omit<ProtectedPackage, 'recipients'> & {
  revoked: boolean;
  viewerTotal: number;
  /**
   * The sender's latest answer to this recipient's permit request (WBS 12.4, patent 734-750), kept so
   * a device that was offline when it was pushed still applies it on its next open. Absent when the
   * sender has not answered, and never present on another recipient's or the sender's own view.
   * It is the permit in force after every answer (`composePermit`), not only the newest one.
   */
  permit?: PermitResponse;
  /** How many answers `permit` includes; the device never applies a permit with a lower count than the one it holds. */
  permitSeq?: number;
};

/** RFC 7517 JSON Web Key. Structurally compatible with the browser's and Node's JsonWebKey. */
export interface Jwk {
  kty: string;
  [member: string]: string | string[] | boolean | undefined;
}

/** Public half of a device identity, registered with the server once per device. */
export interface DeviceIdentity {
  /** Account id chosen by the user, e.g. "brian". Unique on the server. */
  id: string;
  /** ECDSA P-256 public key, JWK. Signs auth challenges (FR-14). */
  signingKey: Jwk;
  /** RSA-OAEP 2048 SHA-256 public key, JWK. Receives wrapped content keys. */
  wrappingKey: Jwk;
}
