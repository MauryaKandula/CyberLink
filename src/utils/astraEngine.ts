export type PermissionScope = 'input' | 'screen' | 'clipboard' | 'files' | 'power';

export type VisualMode = 'stealth' | 'overdrive' | 'ghost';

export type ConnectionTransport =
  | 'webrtc-p2p'
  | 'lan-direct'
  | 'encrypted-relay'
  | 'local-preview';

export interface PairedDevice {
  id: string;
  name: string;
  platform: string;
  scopes: PermissionScope[];
  approvedAt: number;
  expiresAt: number;
  lastSeenAt: number;
  revoked: boolean;
}

export interface CustomMacroButton {
  id: string;
  label: string;
  commandType: 'shortcut' | 'text' | 'media' | 'browser' | 'power';
  payload: string;
  accent: 'cyan' | 'amber' | 'crimson' | 'emerald';
}

export const ALL_SCOPES: PermissionScope[] = [
  'input',
  'screen',
  'clipboard',
  'files',
  'power',
];

export const DEFAULT_DEVICE_SCOPES: PermissionScope[] = [
  'input',
  'screen',
  'clipboard',
  'files',
];

export const DEFAULT_COMMAND_DECK: CustomMacroButton[] = [
  { id: 'm-desktop', label: 'Show Desktop', commandType: 'shortcut', payload: 'WIN+D', accent: 'cyan' },
  { id: 'm-taskmgr', label: 'Task Manager', commandType: 'shortcut', payload: 'TASK_MGR', accent: 'emerald' },
  { id: 'm-switch', label: 'Switch Window', commandType: 'shortcut', payload: 'ALT+TAB', accent: 'amber' },
  { id: 'm-snip', label: 'Screen Snip', commandType: 'shortcut', payload: 'SNIP', accent: 'cyan' },
  { id: 'm-play', label: 'Play / Pause', commandType: 'media', payload: 'play', accent: 'emerald' },
  { id: 'm-mute', label: 'Mute Audio', commandType: 'media', payload: 'mute', accent: 'crimson' },
  { id: 'm-newtab', label: 'New Tab', commandType: 'browser', payload: 'newtab', accent: 'cyan' },
  { id: 'm-lock', label: 'Lock PC', commandType: 'shortcut', payload: 'WIN+L', accent: 'amber' },
];

export function hasPermission(scopes: PermissionScope[], required: PermissionScope): boolean {
  return Array.isArray(scopes) && scopes.includes(required);
}

export function sanitizeScopes(input: unknown, allowPower: boolean = true): PermissionScope[] {
  if (!Array.isArray(input)) return [...DEFAULT_DEVICE_SCOPES];
  const valid = input.filter(
    (s): s is PermissionScope =>
      typeof s === 'string' &&
      ALL_SCOPES.includes(s as PermissionScope) &&
      (allowPower || s !== 'power')
  );
  return Array.from(new Set(valid));
}

export function sanitizeDeviceName(raw: unknown): string {
  const cleaned = String(raw || 'Remote Device')
    .replace(/[<>"'&]/g, '')
    .trim()
    .slice(0, 48);
  return cleaned || 'Remote Device';
}

export function sanitizeFilename(raw: unknown): string {
  const base = String(raw || 'transfer.bin')
    .replace(/[/\\]/g, '_')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .trim()
    .slice(0, 96);
  return base || 'transfer.bin';
}

export function isSessionExpired(expiresAt: number, now: number = Date.now()): boolean {
  return !Number.isFinite(expiresAt) || expiresAt <= now;
}

export function selectBestTransport(status: {
  webrtcConnected: boolean;
  lanBridgeEnabled: boolean;
  wsConnected: boolean;
  isPrivateLanIp: boolean;
}): { transport: ConnectionTransport; label: string; detail: string } {
  if (status.webrtcConnected) {
    return {
      transport: 'webrtc-p2p',
      label: 'WebRTC P2P',
      detail: 'Direct encrypted video & low-latency data channel active.',
    };
  }
  if (status.wsConnected && status.lanBridgeEnabled && status.isPrivateLanIp) {
    return {
      transport: 'lan-direct',
      label: 'LAN Bridge',
      detail: 'Validated private Wi-Fi bridge forwarding UDP/TCP frames.',
    };
  }
  if (status.wsConnected) {
    return {
      transport: 'encrypted-relay',
      label: 'WS Relay',
      detail: 'Synchronized via WebSocket relay (LAN bridge disabled or non-LAN host).',
    };
  }
  return {
    transport: 'local-preview',
    label: 'Local Mode',
    detail: 'Offline/local interface preview; waiting for backend connection.',
  };
}

export function isPrivateLanAddress(ip: string): boolean {
  const parts = ip.trim().split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

export interface StreamQualityProfile {
  id: 'auto' | 'battery' | 'balanced' | 'ultra';
  label: string;
  width: number;
  height: number;
  frameRate: number;
  maxBitrateKbps: number;
  description: string;
}

export const STREAM_QUALITY_PROFILES: StreamQualityProfile[] = [
  {
    id: 'auto',
    label: 'Auto Adaptive',
    width: 1920,
    height: 1080,
    frameRate: 60,
    maxBitrateKbps: 12000,
    description: 'Adapts bitrate to measured RTT and packet loss.',
  },
  {
    id: 'battery',
    label: '720p30 Saver',
    width: 1280,
    height: 720,
    frameRate: 30,
    maxBitrateKbps: 4000,
    description: 'Minimal CPU, GPU, and mobile battery usage.',
  },
  {
    id: 'balanced',
    label: '1080p60 Crisp',
    width: 1920,
    height: 1080,
    frameRate: 60,
    maxBitrateKbps: 15000,
    description: 'Target everyday desktop and mobile streaming profile.',
  },
  {
    id: 'ultra',
    label: '1080p120 High-Hz',
    width: 1920,
    height: 1080,
    frameRate: 120,
    maxBitrateKbps: 28000,
    description: 'Optional high-refresh profile for RTX & 120Hz OLED displays.',
  },
];

export function selectAdaptiveProfile(
  requested: StreamQualityProfile['id'],
  rttMs: number | null,
  packetLossPct: number = 0
): StreamQualityProfile {
  const byId = (id: StreamQualityProfile['id']) =>
    STREAM_QUALITY_PROFILES.find((p) => p.id === id) || STREAM_QUALITY_PROFILES[0];

  if (requested !== 'auto') {
    return byId(requested);
  }
  if (rttMs === null) return byId('balanced');
  if (rttMs > 120 || packetLossPct > 4) return byId('battery');
  if (rttMs <= 20 && packetLossPct < 0.5) return byId('ultra');
  return byId('balanced');
}

export function validateMacroButton(raw: Partial<CustomMacroButton>): CustomMacroButton | null {
  const label = String(raw.label || '').trim().slice(0, 28);
  const payload = String(raw.payload || '').trim().slice(0, 256);
  const allowedTypes: CustomMacroButton['commandType'][] = [
    'shortcut',
    'text',
    'media',
    'browser',
    'power',
  ];
  const allowedAccents: CustomMacroButton['accent'][] = [
    'cyan',
    'amber',
    'crimson',
    'emerald',
  ];
  if (!label || !payload) return null;
  const commandType = allowedTypes.includes(raw.commandType as CustomMacroButton['commandType'])
    ? (raw.commandType as CustomMacroButton['commandType'])
    : 'text';
  const accent = allowedAccents.includes(raw.accent as CustomMacroButton['accent'])
    ? (raw.accent as CustomMacroButton['accent'])
    : 'cyan';
  return {
    id: raw.id && typeof raw.id === 'string' ? raw.id.slice(0, 48) : `m-${Date.now()}`,
    label,
    commandType,
    payload,
    accent,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Parses pairing parameters strictly from URL fragment (#pair=ROOM&code=123456)
 * so single-use pairing codes never appear in HTTP access logs or Referer headers.
 */
export function parsePairingHash(hash: string): { roomId: string; code: string } | null {
  if (!hash || !hash.includes('pair=')) return null;
  const cleaned = hash.replace(/^#/, '');
  const params = new URLSearchParams(cleaned);
  const roomId = (params.get('pair') || '').toUpperCase().trim().slice(0, 64);
  const code = (params.get('code') || '').trim();
  if (!roomId || !/^\d{6}$/.test(code)) return null;
  return { roomId, code };
}

