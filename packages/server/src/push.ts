import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Server as HttpsServer } from 'node:https';
import type { DatabaseSync } from 'node:sqlite';
import type { Duplex } from 'node:stream';
import type { PushMessage } from '@guarded-view/core';
import { WebSocketServer, type WebSocket } from 'ws';
import { authenticate } from './auth.ts';
import { parseTarget } from './router.ts';

/**
 * The WebSocket half of the gateway: `WS /ws?token=...` from protocol.ts. A browser cannot set an
 * Authorization header on a WebSocket, so the token rides in the query string instead. A bad token
 * gets the socket closed with 4401 (BLUEPRINT.md Stage 7), and nothing is ever pushed to it.
 */

// The server never reads client frames, so anything beyond a ping or a close is refused with 1009.
const MAX_CLIENT_FRAME_BYTES = 1024;
// A refused socket gets this long to answer our close frame before it is cut off.
const CLOSE_GRACE_MS = 3000;

// Close code for "your token is missing, unknown or expired" (4000-4999 is free for applications).
export const WS_UNAUTHORIZED = 4401;

/** What the rest of the server uses to reach connected devices. */
export interface Push {
  /** Sends `message` to every open socket of `accountId`; returns how many received it. */
  pushTo(accountId: string, message: PushMessage): number;
  /** Closes every socket, for shutdown and tests. */
  close(): void;
}

/** Hooks `/ws` onto an existing http or https server and returns the push handle. */
export function attachPush(server: HttpServer | HttpsServer, db: DatabaseSync): Push {
  // noServer: we handle the upgrade ourselves so the token is checked before anything is sent.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_FRAME_BYTES });
  // Open sockets per account, each remembered with the token it logged in with.
  const sockets = new Map<string, Map<WebSocket, string>>();

  /** Forget one socket, and the account entry once its last socket is gone. */
  function remove(accountId: string, ws: WebSocket): void {
    const mine = sockets.get(accountId);
    mine?.delete(ws);
    if (mine?.size === 0) sockets.delete(accountId);
  }

  /**
   * Every socket gets an error listener, because an unhandled 'error' event ends the process. ws starts
   * its own close (1009 for an oversized frame, 1002 for a malformed one); the timer cuts off a peer
   * that never answers it.
   */
  function guard(ws: WebSocket): void {
    ws.on('error', () => setTimeout(() => ws.terminate(), CLOSE_GRACE_MS).unref());
  }

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    // A reset during the handshake must not surface as an unhandled error either.
    socket.on('error', () => socket.destroy());
    try {
      const url = parseTarget(req.url);
      // Only /ws is a WebSocket endpoint; any other upgrade attempt, or a malformed target, is dropped.
      if (!url || url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      // Same check as the HTTP gate, fed the query-string token as if it were a Bearer header.
      const token = url.searchParams.get('token') ?? '';
      const accountId = token ? authenticate(db, `Bearer ${token}`) : null;

      wss.handleUpgrade(req, socket, head, (ws) => {
        guard(ws);
        // Unauthenticated: complete the handshake only so the browser sees the 4401 code, then close.
        if (!accountId) {
          ws.close(WS_UNAUTHORIZED, 'unauthorized');
          setTimeout(() => ws.terminate(), CLOSE_GRACE_MS).unref();
          return;
        }
        // Authenticated: register the socket under its account.
        if (!sockets.has(accountId)) sockets.set(accountId, new Map());
        sockets.get(accountId)?.set(ws, token);
        // Unregister when the device disconnects.
        ws.on('close', () => remove(accountId, ws));
        // Same greeting the server sent before the gateway existed.
        ws.send(JSON.stringify({ channel: 'system', hello: true, at: Date.now() }));
      });
    } catch (err) {
      console.error('[push] upgrade failed:', err);
      socket.destroy();
    }
  });

  return {
    pushTo(accountId, message) {
      let delivered = 0;
      // Copy the entries first, because closing a socket removes it from the map mid-loop.
      for (const [ws, token] of [...(sockets.get(accountId) ?? [])]) {
        // Re-check the token on every push: a session that expired after connecting gets closed, not served.
        if (authenticate(db, `Bearer ${token}`) !== accountId) {
          ws.close(WS_UNAUTHORIZED, 'session expired');
          remove(accountId, ws);
          continue;
        }
        // Skip sockets that are still closing; send to the open ones.
        if (ws.readyState !== ws.OPEN) continue;
        ws.send(JSON.stringify(message), () => {});
        delivered++;
      }
      return delivered;
    },
    close() {
      // Close every connected socket, then the WebSocket server itself.
      for (const mine of sockets.values()) for (const ws of mine.keys()) ws.close(1001, 'server shutting down');
      sockets.clear();
      wss.close();
    },
  };
}
