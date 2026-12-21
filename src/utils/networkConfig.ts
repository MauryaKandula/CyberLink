import crypto from 'crypto';

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceServersConfigResult {
  iceServers: IceServerEntry[];
  mode: 'custom-json' | 'authenticated-turn' | 'ephemeral-turn' | 'public-stun-default';
  turnEnabled: boolean;
  ttlSeconds?: number;
}

export const GOOGLE_PUBLIC_STUN_SERVERS: IceServerEntry[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

export function parseBooleanEnv(raw: string | undefined, defaultValue: boolean = false): boolean {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return defaultValue;
}

/**
 * Parses optional comma-separated CORS_ORIGIN allowlist.
 * Empty result signals secure same-origin-only mode (no wildcard).
 */
export function parseCorsOrigins(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  const entries = raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o.length > 0 && o !== '*');
  return Array.from(new Set(entries));
}

/**
 * Checks whether an HTTP Origin header is permitted:
 * - No Origin header (same-origin navigation, curl, server-to-server) -> allowed
 * - Origin host matches request Host header (same-origin) -> allowed
 * - Origin matches explicit CORS_ORIGIN allowlist -> allowed
 */
export function isOriginAllowed(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  allowedOrigins: string[]
): boolean {
  if (!originHeader || !originHeader.trim()) return true;
  const normalizedOrigin = originHeader.trim().replace(/\/+$/, '');
  if (normalizedOrigin === 'capacitor://localhost' || normalizedOrigin === 'https://localhost') {
    return true;
  }
  if (allowedOrigins.includes(normalizedOrigin)) return true;

  if (hostHeader) {
    try {
      const parsed = new URL(normalizedOrigin);
      if (parsed.host.toLowerCase() === hostHeader.trim().toLowerCase()) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Generates RFC 5766 / coturn REST API time-limited HMAC-SHA1 TURN credentials.
 */
export function generateEphemeralTurnCredentials(
  sharedSecret: string,
  ttlSeconds: number = 3600,
  label: string = 'cyberlink',
  nowEpochSeconds: number = Math.floor(Date.now() / 1000)
): { username: string; credential: string; ttlSeconds: number } {
  const safeTtl = Math.max(60, Math.min(86400, Math.floor(ttlSeconds) || 3600));
  const safeLabel = label.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24) || 'cyberlink';
  const expiresAt = nowEpochSeconds + safeTtl;
  const username = `${expiresAt}:${safeLabel}`;
  const credential = crypto.createHmac('sha1', sharedSecret).update(username).digest('base64');
  return { username, credential, ttlSeconds: safeTtl };
}

function isValidIceEntry(entry: unknown): entry is IceServerEntry {
  if (!entry || typeof entry !== 'object') return false;
  const candidate = entry as Record<string, unknown>;
  if (typeof candidate.urls === 'string' && candidate.urls.trim().length > 0) return true;
  if (
    Array.isArray(candidate.urls) &&
    candidate.urls.length > 0 &&
    candidate.urls.every((u) => typeof u === 'string' && u.trim().length > 0)
  ) {
    return true;
  }
  return false;
}

/**
 * Builds WebRTC ICE server config strictly from optional environment variables:
 * 1. ICE_SERVERS JSON array (full override)
 * 2. TURN_URLS + TURN_SHARED_SECRET (ephemeral HMAC-SHA1 authenticated TURN)
 * 3. TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL (static authenticated TURN)
 * 4. Google public STUN servers (zero-config dev fallback)
 */
export function buildIceServersConfig(
  env: Record<string, string | undefined>,
  nowEpochSeconds?: number
): IceServersConfigResult {
  const rawJson = env.ICE_SERVERS?.trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(isValidIceEntry);
        if (valid.length > 0) {
          const turnEnabled = valid.some((entry) => {
            const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
            return urls.some((u) => /^turns?:/i.test(u.trim()));
          });
          return {
            iceServers: valid,
            mode: 'custom-json',
            turnEnabled,
          };
        }
      }
    } catch {
      // Fall through cleanly to TURN vars / STUN defaults
    }
  }

  const turnUrls = (env.TURN_URLS || '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^turns?:/i.test(u));

  const sharedSecret = env.TURN_SHARED_SECRET?.trim();
  const staticUser = env.TURN_USERNAME?.trim();
  const staticCred = env.TURN_CREDENTIAL?.trim();

  if (turnUrls.length > 0 && sharedSecret) {
    const ttl = Number(env.TURN_TTL_SECONDS) || 3600;
    const creds = generateEphemeralTurnCredentials(sharedSecret, ttl, 'cyberlink', nowEpochSeconds);
    return {
      iceServers: [
        ...GOOGLE_PUBLIC_STUN_SERVERS,
        {
          urls: turnUrls,
          username: creds.username,
          credential: creds.credential,
        },
      ],
      mode: 'ephemeral-turn',
      turnEnabled: true,
      ttlSeconds: creds.ttlSeconds,
    };
  }

  if (turnUrls.length > 0 && staticUser && staticCred) {
    return {
      iceServers: [
        ...GOOGLE_PUBLIC_STUN_SERVERS,
        {
          urls: turnUrls,
          username: staticUser,
          credential: staticCred,
        },
      ],
      mode: 'authenticated-turn',
      turnEnabled: true,
    };
  }

  return {
    iceServers: [...GOOGLE_PUBLIC_STUN_SERVERS],
    mode: 'public-stun-default',
    turnEnabled: false,
  };
}

export const DEFAULT_TURN_TTL_SECONDS = 3600;

export interface ConnectionModeStatus {
  id: 'local-lan' | 'direct-p2p' | 'turn-relay';
  label: string;
  available: boolean;
  configured: boolean;
  statusText: string;
  detail: string;
}

/**
 * Evaluates all three CyberLink connection modes with honest graceful degradation
 * when LAN bridge or authenticated TURN relay infrastructure is not configured.
 */
export function evaluateConnectionModes(opts: {
  lanBridgeEnabled: boolean;
  isPrivateLan: boolean;
  turnEnabled: boolean;
  iceMode: IceServersConfigResult['mode'];
}): ConnectionModeStatus[] {
  const localReady = opts.lanBridgeEnabled && opts.isPrivateLan;
  return [
    {
      id: 'local-lan',
      label: 'Secure Local Network',
      available: localReady,
      configured: opts.lanBridgeEnabled,
      statusText: localReady
        ? 'Ready (LAN Bridge)'
        : opts.lanBridgeEnabled
        ? 'Non-LAN Target'
        : 'Disabled (Public Safe Mode)',
      detail: opts.lanBridgeEnabled
        ? 'Forwards validated UDP/TCP frames to your private Wi-Fi companion.'
        : 'ALLOW_LAN_BRIDGE=false protects public deployments; enable only on a trusted home LAN.',
    },
    {
      id: 'direct-p2p',
      label: 'Direct Internet P2P',
      available: true,
      configured: true,
      statusText: 'Ready (STUN)',
      detail:
        opts.iceMode === 'public-stun-default'
          ? 'Zero-config WebRTC via Google public STUN servers (no TURN required for direct paths).'
          : 'WebRTC peer-to-peer path available with configured ICE servers.',
    },
    {
      id: 'turn-relay',
      label: 'Authenticated TURN Relay',
      available: opts.turnEnabled,
      configured: opts.turnEnabled,
      statusText: opts.turnEnabled
        ? opts.iceMode === 'ephemeral-turn'
          ? 'Active (HMAC-SHA1)'
          : 'Active (Authenticated)'
        : 'Degraded — Optional (Unset)',
      detail: opts.turnEnabled
        ? 'Encrypted relay fallback available for strict symmetric NATs.'
        : 'No TURN credentials configured. App gracefully uses direct P2P / WS relay without fake keys.',
    },
  ];
}

