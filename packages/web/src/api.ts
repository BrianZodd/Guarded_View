import type {
  AuditRecord, DeviceIdentity, KeyRefusal, PackageView, PermitResponse, ProtectedPackage, PushMessage, SourceEvent,
} from '@guarded-view/core';

/**
 * The client's view of the server: one method per route in protocol.ts (BLUEPRINT.md Stage 6 contract,
 * verbatim). Screens depend on this interface only, so they run against the in-memory `api.fake.ts`
 * today and against the real fetch/WebSocket client (Stage 8) later without changing.
 */
export interface ApiClient {
  register(identity: DeviceIdentity): Promise<void>;                          // POST /api/identity/register
  login(id: string, sign: (nonce: string) => Promise<string>): Promise<void>; // GET challenge, POST verify, keep token
  users(): Promise<string[]>;                                                 // GET /api/users
  send(pkg: ProtectedPackage): Promise<void>;                                 // POST /api/packages
  inbox(): Promise<PackageView[]>;                                            // GET /api/inbox
  getPackage(id: string): Promise<PackageView>;                               // GET /api/packages/:id
  requestKey(id: string): Promise<string | KeyRefusal>;                       // POST /api/packages/:id/key
  revoke(id: string): Promise<void>;                                          // POST /api/packages/:id/revoke
  sendEvent(id: string, event: SourceEvent): Promise<void>;                   // POST /api/packages/:id/events
  reportViewers(id: string, total: number): Promise<void>;                    // POST /api/packages/:id/viewers
  respondPermit(id: string, permit: PermitResponse): Promise<void>;           // POST /api/packages/:id/permit
  audit(): Promise<AuditRecord[]>;                                            // GET /api/audit
  connect(onMessage: (m: PushMessage) => void): () => void;                   // WS /ws?token=
}
