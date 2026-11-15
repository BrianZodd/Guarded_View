import type { ApiClient } from '../api.ts';

/**
 * FR-25: the server pushes a permit request live and replays nothing, so a sender who was offline asks
 * it for the requests still open (GET /api/requests) and feeds them through the same path as a live
 * push. The server keeps control information only, so a rebuilt request has no summary or frame.
 * Nothing here authorizes anything.
 */

/** The slice of the controller this needs: the same `receive` a live push goes through. */
interface RequestSink {
  receive(message: unknown): void;
  /** Drops requests the server does not list, except those that arrived after `readFrom`. */
  retain?(open: ReadonlyArray<{ packageId: string; viewerId: string }>, readFrom: number): void;
}

/**
 * Reads the open requests and feeds each to `sink` as a source push, so it dedupes against live ones
 * by timestamp, then lets the sink drop any it holds that the server no longer lists (answered or
 * withdrawn from another tab or device). `answered` hides a pair answered here after the read began.
 * Resolves to how many were fed; a failed read rejects and changes nothing.
 */
export async function restoreRequests(
  api: Pick<ApiClient, 'openRequests'>, sink: RequestSink,
  answered: (packageId: string, viewerId: string) => boolean = () => false,
): Promise<number> {
  let fed = 0;
  const began = Date.now();
  const open = await api.openRequests();
  for (const r of open) {
    if (answered(r.packageId, r.viewerId)) continue;
    try {
      sink.receive({ channel: 'source', packageId: r.packageId, event: { kind: 'PERMIT_REQUEST', at: r.at, viewerId: r.viewerId, unmet: r.unmet } });
      fed += 1;
    } catch { /* an over-full or malformed entry is dropped, never acted on */ }
  }
  sink.retain?.(open, began);
  return fed;
}
