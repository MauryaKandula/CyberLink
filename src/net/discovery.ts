import type { SavedHost, SessionErrorCode, SessionState, TransportPath } from './types.ts';

export type ConnectionBadge =
  | 'ONLINE'
  | 'CONNECTING'
  | 'DIRECT LAN'
  | 'REMOTE DIRECT'
  | 'RELAYED'
  | 'DEGRADED'
  | 'RECONNECTING'
  | 'OFFLINE';

export interface HostProbeResult {
  online: boolean;
  rttMs: number | null;
  hostId?: string;
  hostName?: string;
  hostVersion?: string;
  relayEnabled?: boolean;
  turnConfigured?: boolean;
}

function httpOriginFromWsUrl(wsOrHttpUrl: string): string | null {
  try {
    const u = new URL(wsOrHttpUrl);
    if (u.protocol === 'ws:') u.protocol = 'http:';
    else if (u.protocol === 'wss:') u.protocol = 'https:';
    else if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

export function isPrivateHostUrl(wsOrHttpUrl: string): boolean {
  try {
    const u = new URL(wsOrHttpUrl);
    const h = u.hostname.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '[::1]' ||
      h.endsWith('.local') ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h)
    );
  } catch {
    return false;
  }
}

/**
 * Lightweight LAN/direct reachability probe against `/api/host`.
 * Returns `online: false` cleanly on timeout, firewall block, or AP isolation.
 */
export async function probeHostEndpoint(
  wsOrHttpUrl: string,
  timeoutMs = 1800,
  fetchImpl?: typeof fetch,
): Promise<HostProbeResult> {
  const origin = httpOriginFromWsUrl(wsOrHttpUrl);
  const fetchFn = fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined);
  if (!origin || !fetchFn) {
    return { online: false, rttMs: null };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), timeoutMs);
  const t0 = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
  try {
    const res = await fetchFn(`${origin}/api/host`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
    const t1 = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    if (!res.ok) return { online: false, rttMs: null };
    const data = (await res.json()) as {
      hostId?: string;
      hostName?: string;
      hostVersion?: string;
      relayEnabled?: boolean;
      turnConfigured?: boolean;
    };
    return {
      online: true,
      rttMs: Math.max(0, Math.round(t1 - t0)),
      hostId: data.hostId,
      hostName: data.hostName,
      hostVersion: data.hostVersion,
      relayEnabled: data.relayEnabled,
      turnConfigured: data.turnConfigured,
    };
  } catch {
    return { online: false, rttMs: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves the canonical user-facing connection status label.
 */
export function resolveConnectionBadge(
  state: SessionState,
  path: TransportPath | null,
  candidateType: string | null = null,
): ConnectionBadge {
  if (state === 'degraded') return 'DEGRADED';
  if (state === 'reconnecting') return 'RECONNECTING';
  if (state === 'connecting' || state === 'authenticating' || state === 'awaiting-approval' || state === 'negotiating') {
    return 'CONNECTING';
  }
  if (state === 'streaming') {
    if (candidateType === 'relay' || path === 'relay') return 'RELAYED';
    if (candidateType === 'srflx' || candidateType === 'prflx') return 'REMOTE DIRECT';
    return 'DIRECT LAN';
  }
  return 'OFFLINE';
}

/**
 * Produces actionable, network-aware troubleshooting guidance for session errors.
 */
export function diagnoseSessionError(
  code: SessionErrorCode,
  host: SavedHost,
  fallback: string,
): {
  title: string;
  guidance: string;
  suggestRePair?: boolean;
} {
  if (code === 'host-ended' && /expired/i.test(fallback)) {
    return {
      title: 'Session Expired',
      guidance: 'This session reached its security time limit. Tap Retry to reconnect securely.',
    };
  }

  switch (code) {
    case 'unreachable': {
      const hasRelay = Boolean(host.relayUrl && host.relayUrl.trim());
      return {
        title: 'Host Unreachable',
        guidance: hasRelay
          ? 'Neither direct Wi-Fi nor the configured Relay responded. Verify CyberLink Host is running, your PC is awake, and Internet Access is enabled if you are on mobile data.'
          : 'Could not reach the PC over Wi-Fi. Confirm both devices are on the same Private Wi-Fi (not a Guest network with AP isolation), no VPN is blocking LAN access, and Windows Firewall allows port 47800. If your PC IP changed, edit the host IP on the Devices screen.',
      };
    }
    case 'revoked':
      return {
        title: 'Device Revoked',
        guidance: 'This device is no longer trusted by the host PC. Re-pair to establish a fresh device key.',
        suggestRePair: true,
      };
    case 'auth-failed':
      return {
        title: 'Authentication Failed',
        guidance: 'Mutual HMAC authentication failed. Remove and re-pair this PC to rotate keys.',
        suggestRePair: true,
      };
    case 'denied':
      return {
        title: 'Access Denied',
        guidance: 'The connection request was declined on the host PC. Ask the PC owner to allow it (or enable trusted unattended access for this device).',
      };
    case 'timeout':
      return {
        title: 'Connection Timed Out',
        guidance: 'The host did not respond in time. Check that the PC is awake, connected, and running CyberLink Host.',
      };
    case 'protocol':
      return {
        title: 'Protocol Mismatch',
        guidance: 'Update CyberLink Host and this client to compatible versions.',
      };
    case 'webrtc-failed':
      return {
        title: 'Media Negotiation Failed',
        guidance: 'WebRTC media could not connect. On strict mobile data (CGNAT), configure an authenticated TURN server in Host Settings.',
      };
    case 'host-ended':
      return {
        title: 'Session Ended by Host',
        guidance: fallback || 'The host PC closed the remote session.',
      };
  }
}
