import { PROTOCOL_VERSION, type ClientSignal, type HostSignal } from '../../shared/protocol.ts';
import {
  b64u,
  newNonce,
  openDeviceSecret,
  pairRequestMac,
  parsePairCode,
  shortFingerprint,
} from '../../shared/secureChannel.ts';
import { getDeviceId, saveHost } from './hostStore.ts';
import type { PairOptions, SavedHost } from './types.ts';

const DIRECT_CONNECT_TIMEOUT_MS = 3_000;
const PAIR_APPROVAL_TIMEOUT_MS = 90_000;

export interface WebSocketLike {
  readyState: number;
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (ev: any) => void): void;
  removeEventListener(type: string, listener: (ev: any) => void): void;
}

export type WebSocketConstructor = new (url: string) => WebSocketLike;

export interface PairingDeps {
  WebSocketImpl?: WebSocketConstructor;
  directTimeoutMs?: number;
  approvalTimeoutMs?: number;
}

function rawToString(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
  return String(data);
}

function openSocket(
  WsImpl: WebSocketConstructor,
  url: string,
  timeoutMs: number
): Promise<WebSocketLike> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let ws: WebSocketLike;
    try {
      ws = new WsImpl(url);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        ws.close();
      } catch {
        // ignore
      }
      reject(new Error(`Connection timeout (${url})`));
    }, timeoutMs);

    const onOpen = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ws);
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        ws.close();
      } catch {
        // ignore
      }
      reject(new Error(`WebSocket connection failed (${url})`));
    };

    const onClose = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`WebSocket closed before opening (${url})`));
    };

    const cleanup = () => {
      clearTimeout(timer);
      ws.removeEventListener('open', onOpen);
      ws.removeEventListener('error', onError);
      ws.removeEventListener('close', onClose);
    };

    ws.addEventListener('open', onOpen);
    ws.addEventListener('error', onError);
    ws.addEventListener('close', onClose);
  });
}

/**
 * Pairs this client device with a CyberLink host using the one-time 80-bit
 * pairing code from the host UI. Persists the resulting SavedHost on success.
 */
export async function pairWithHost(opts: PairOptions, deps?: PairingDeps): Promise<SavedHost> {
  const pairSecret = parsePairCode(opts.pairCode);
  if (!pairSecret) {
    throw new Error('Invalid pairing code format');
  }

  const WsImpl: WebSocketConstructor | undefined =
    deps?.WebSocketImpl ?? (typeof globalThis.WebSocket !== 'undefined' ? (globalThis.WebSocket as unknown as WebSocketConstructor) : undefined);
  if (!WsImpl) {
    throw new Error('WebSocket implementation unavailable');
  }

  const directTimeout = deps?.directTimeoutMs ?? DIRECT_CONNECT_TIMEOUT_MS;
  const approvalTimeout = deps?.approvalTimeoutMs ?? PAIR_APPROVAL_TIMEOUT_MS;

  const deviceId = await getDeviceId();
  const nc = newNonce();
  const mac = pairRequestMac(pairSecret, deviceId, opts.deviceName, opts.platform, nc);

  let ws: WebSocketLike;
  let viaRelay = false;

  const hasRelayFallback = Boolean(opts.relayUrl && opts.hostIdForRelay);
  const directIsRelay = Boolean(opts.hostIdForRelay && (!opts.url || opts.url === opts.relayUrl));

  if (directIsRelay && opts.hostIdForRelay) {
    const relayTarget = opts.relayUrl || opts.url;
    ws = await openSocket(WsImpl, relayTarget, approvalTimeout);
    viaRelay = true;
  } else {
    try {
      ws = await openSocket(WsImpl, opts.url, hasRelayFallback ? directTimeout : Math.min(directTimeout * 2, approvalTimeout));
    } catch (directErr) {
      if (!hasRelayFallback || !opts.relayUrl || !opts.hostIdForRelay) {
        throw directErr;
      }
      ws = await openSocket(WsImpl, opts.relayUrl, directTimeout);
      viaRelay = true;
    }
  }

  if (viaRelay && opts.hostIdForRelay) {
    ws.send(JSON.stringify({ t: 'relay.client', hostId: opts.hostIdForRelay }));
  }

  const req: ClientSignal = {
    t: 'pair.req',
    v: PROTOCOL_VERSION,
    deviceId,
    deviceName: opts.deviceName,
    platform: opts.platform,
    nc,
    mac,
  };

  return new Promise<SavedHost>((resolve, reject) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        ws.close();
      } catch {
        // ignore
      }
      reject(new Error('Pairing timed out waiting for host approval'));
    }, approvalTimeout);

    const onMessage = async (ev: { data: unknown }) => {
      if (settled) return;
      let msg: HostSignal;
      try {
        msg = JSON.parse(rawToString(ev.data)) as HostSignal;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.t === 'pair.pending') {
        return;
      }

      if (msg.t === 'pair.denied') {
        settled = true;
        cleanup();
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error(`Pairing denied: ${msg.reason || 'rejected'}`));
        return;
      }

      if (msg.t === 'pair.ok') {
        settled = true;
        cleanup();
        try {
          ws.close();
        } catch {
          // ignore
        }
        const secret = openDeviceSecret(pairSecret, nc, msg.nh, msg.hostId, deviceId, msg.box);
        if (!secret) {
          reject(new Error('Failed to decrypt device secret (code mismatch or tampered response)'));
          return;
        }
        const saved: SavedHost = {
          hostId: msg.hostId,
          hostName: msg.hostName,
          url: opts.url,
          relayUrl: opts.relayUrl,
          deviceId,
          deviceSecret: b64u(secret),
          pairedAt: Date.now(),
          fingerprint: shortFingerprint(secret),
        };
        try {
          await saveHost(saved);
          resolve(saved);
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    };

    const onClose = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Pairing connection closed before completion'));
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Pairing WebSocket error'));
    };

    const cleanup = () => {
      clearTimeout(timer);
      ws.removeEventListener('message', onMessage);
      ws.removeEventListener('close', onClose);
      ws.removeEventListener('error', onError);
    };

    ws.addEventListener('message', onMessage);
    ws.addEventListener('close', onClose);
    ws.addEventListener('error', onError);

    try {
      ws.send(JSON.stringify(req));
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
  });
}
