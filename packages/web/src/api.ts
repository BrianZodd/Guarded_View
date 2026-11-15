import type {
  AccountEntry, AuditEntry, DeviceIdentity, KeyRefusal, OpenPermitRequest, PackageSummary, PackageView, PermitResponse, ProtectedPackage, PushMessage, SourceEvent,
} from '@guarded-view/core';

/**
 * The client's view of the server: one method per route in protocol.ts (BLUEPRINT.md Stage 6 contract,
 * except that `users()` returns `{ id, wrappingKey }` entries, as Stage 6 step 4 asks). Screens depend
 * on this interface only, so they run against the in-memory `api.fake.ts` or the real `api.http.ts`
 * without changing; one contract suite (api.contract.test.ts) holds both to the same behaviour.
 */
export interface ApiClient {
  register(identity: DeviceIdentity): Promise<void>;                          // POST /api/identity/register
  login(id: string, sign: (nonce: string) => Promise<string>): Promise<void>; // GET challenge, POST verify, keep token
  users(): Promise<AccountEntry[]>;                                           // GET /api/users (ids + wrapping keys)
  send(pkg: ProtectedPackage): Promise<void>;                                 // POST /api/packages
  inbox(): Promise<PackageSummary[]>;                                         // GET /api/inbox (summaries; no ciphertext)
  getPackage(id: string): Promise<PackageView>;                               // GET /api/packages/:id
  requestKey(id: string): Promise<string | KeyRefusal>;                       // POST /api/packages/:id/key
  revoke(id: string): Promise<void>;                                          // POST /api/packages/:id/revoke
  sendEvent(id: string, event: SourceEvent): Promise<void>;                   // POST /api/packages/:id/events
  reportViewers(id: string, total: number): Promise<number>;                  // POST /api/packages/:id/viewers (the stored total)
  respondPermit(id: string, viewerId: string, permit: PermitResponse): Promise<void>; // POST /api/packages/:id/permit
  audit(): Promise<AuditEntry[]>;                                             // GET /api/audit
  openRequests(): Promise<OpenPermitRequest[]>;                              // GET /api/requests (sender: unanswered permit requests)
  /**
   * WS /ws?token=. Returns the disconnect function. `onStatus(true)` follows the server's greeting and
   * `onStatus(false)` any loss; messages missed while down are not replayed, so a viewer that hears
   * `false` should treat the sender channel as gone and re-read the package (its `permit` and
   * `revoked` are stored server-side) once it hears `true` again. A drop never delivers a message.
   */
  connect(onMessage: (m: PushMessage) => void, onStatus?: (connected: boolean) => void): () => void;
}
