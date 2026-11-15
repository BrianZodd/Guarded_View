import type { ApiClient } from '../api.ts';

/**
 * FR-25: the server pushes a permit request live and replays nothing, so a sender who was offline asks
 * it for the requests still open (GET /api/requests) and feeds them through the same path as a live
 * push. Control information only; nothing here authorizes anything.
 */

/** The slice of the controller this needs: the same `receive` a live push goes through. */
interface RequestSink { receive(message: unknown): void }

/**
 * Reads the open requests and feeds each to `sink` as a source push, so it dedupes against live ones
 * by timestamp. `answered` hides a pair answered here after the read began. Resolves to how many were
 * fed; a failed read rejects and feeds nothing.
 */
export async function restoreRequests(
  api: Pick<ApiClient, 'openRequests'>, sink: RequestSink,
  answered: (packageId: string, viewerId: string) => boolean = () => false,
): Promise<number> {
  let fed = 0;
  for (const r of await api.openRequests()) {
    if (answered(r.packageId, r.viewerId)) continue;
    try {
      sink.receive({ channel: 'source', packageId: r.packageId, event: { kind: 'PERMIT_REQUEST', at: r.at, viewerId: r.viewerId, unmet: r.unmet } });
      fed += 1;
    } catch { /* an over-full or malformed entry is dropped, never acted on */ }
  }
  return fed;
}
