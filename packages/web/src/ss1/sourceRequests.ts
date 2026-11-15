import {
  RESTRICTION_TYPES, isFrameJpeg, parseRestrictionSet, parseSaSummary,
  type PermitResponse, type RestrictionType, type SaSummary,
} from '@guarded-view/core';

/**
 * `summary` and `frameJpeg` exist only when the request arrived live: the server keeps neither, so a
 * request rebuilt from GET /api/requests has neither.
 */
export interface SourceRequest { packageId: string; viewerId: string; at: number; unmet: RestrictionType[]; summary?: SaSummary; frameJpeg?: string }
/** The viewer id is mandatory: a source response must never be broadcast to every recipient. */
export type SendPermit = (packageId: string, body: PermitResponse & { viewerId: string }) => Promise<void>;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('expected object');
  return value as Record<string, unknown>;
}
function only(value: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(value).some(key => !keys.includes(key))) throw new TypeError('unexpected control field');
}
function types(value: unknown): RestrictionType[] {
  if (!Array.isArray(value) || value.some(t => !RESTRICTION_TYPES.includes(t)) || new Set(value).size !== value.length) {
    throw new TypeError('invalid restriction types');
  }
  return [...value] as RestrictionType[];
}
function permit(value: PermitResponse): PermitResponse {
  const p = object(value);
  if (p.decision === 'DENY') { only(p, ['decision']); return { decision: 'DENY' }; }
  if (p.decision === 'REMOVE') {
    only(p, ['decision', 'remove']); return { decision: 'REMOVE', remove: types(p.remove) };
  }
  if (p.decision === 'REPLACE') {
    only(p, ['decision', 'restrictions']); return { decision: 'REPLACE', restrictions: parseRestrictionSet(p.restrictions) };
  }
  throw new TypeError('invalid source decision');
}

/**
 * FR-25, NFR-23: SS1's in-memory source-request controller, for SS4's sender prompt.
 * Feed authenticated source pushes only. A permit request may carry the situation summary and one
 * frame (patent 728, invariant 4); both live in this map alone and go when the request is answered,
 * replaced or cleared. No content, keys or local persistence.
 * The injected transport POSTs to /api/packages/:id/permit using the sender's current session.
 */
export function createSourceRequests(send: SendPermit) {
  const pending = new Map<string, SourceRequest>();
  // When each pending request reached this device, so a read of the server's open list can tell a
  // request it already knew about from one that arrived while the read was in flight.
  const arrived = new Map<string, number>();
  const sending = new Set<string>();
  const key = (packageId: string, viewerId: string) => JSON.stringify([packageId, viewerId]);
  return {
    receive(message: unknown): void {
      const m = object(message);
      if (m.channel !== 'source') return;
      only(m, ['channel', 'packageId', 'event']);
      const e = object(m.event);
      if (e.kind !== 'PERMIT_REQUEST') return;
      only(e, ['kind', 'at', 'viewerId', 'unmet', 'summary', 'frameJpeg']);
      if (typeof m.packageId !== 'string' || !m.packageId || typeof e.viewerId !== 'string' || !e.viewerId
          || !Number.isSafeInteger(e.at) || (e.at as number) < 0) throw new TypeError('invalid source request');
      const request: SourceRequest = { packageId: m.packageId, viewerId: e.viewerId, at: e.at as number, unmet: types(e.unmet) };
      if (e.summary !== undefined) {
        const summary = parseSaSummary(e.summary);
        if (!summary) throw new TypeError('unexpected summary');
        request.summary = summary;
      }
      if (e.frameJpeg !== undefined) {
        // A frame is the summary's companion; one without it, or not a small JPEG, is not a request.
        if (!request.summary || !isFrameJpeg(e.frameJpeg)) throw new TypeError('unexpected frame');
        request.frameJpeg = e.frameJpeg;
      }
      const id = key(request.packageId, request.viewerId);
      const previous = pending.get(id);
      if (previous && previous.at >= request.at) return;
      if (!previous && pending.size >= 256) throw new Error('too many pending requests');
      pending.set(id, request);
      arrived.set(id, Date.now());
    },
    list(): SourceRequest[] { return [...pending.values()].map(r => structuredClone(r)); },
    /**
     * Drops requests the server no longer lists as open (answered or withdrawn elsewhere). Only those
     * that arrived before `readFrom`, the moment the read began, are judged by it.
     */
    retain(open: ReadonlyArray<{ packageId: string; viewerId: string }>, readFrom: number): void {
      const listed = new Set(open.map(o => key(o.packageId, o.viewerId)));
      for (const [id, at] of arrived) {
        if (listed.has(id) || at >= readFrom || sending.has(id)) continue;
        pending.delete(id);
        arrived.delete(id);
      }
    },
    async respond(packageId: string, viewerId: string, response: PermitResponse): Promise<void> {
      const id = key(packageId, viewerId);
      const request = pending.get(id);
      if (!request) throw new Error('no pending request for this recipient');
      if (sending.has(id)) throw new Error('response already sending');
      const body = { ...permit(response), viewerId };
      sending.add(id);
      try {
        await send(packageId, body);
        // A new request can arrive while the answer is in flight; do not discard it.
        if (pending.get(id) === request) { pending.delete(id); arrived.delete(id); }
      } finally { sending.delete(id); }
    },
    /** Call on logout/account switch. An old completion cannot delete a new account's requests. */
    clear(): void { pending.clear(); arrived.clear(); },
  };
}
