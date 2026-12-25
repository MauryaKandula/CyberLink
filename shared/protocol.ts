/**
 * CyberLink Wire Protocol v1 — shared contract between the Windows host
 * (host/), the web/Android client (src/) and the rendezvous relay (server.ts).
 *
 * Layers
 *  1. Signaling (WebSocket, JSON): pairing, mutual auth, HMAC-sealed SDP/ICE.
 *  2. Media (WebRTC, DTLS-SRTP): H.264/VP9 video + Opus system audio.
 *  3. Data channels (WebRTC, DTLS-SCTP):
 *       "input" — unordered, maxRetransmits 0, BINARY hot path (pointer moves, gamepad snapshots)
 *       "ctrl"  — reliable ordered JSON (buttons, keys, text, wheel, media, clipboard, monitor, power…)
 *       "file"  — reliable ordered binary chunks for authorized file transfer
 *
 * Every SDP is carried inside an HMAC-authenticated envelope keyed by a
 * per-session key derived from the device secret, so the DTLS fingerprints
 * are authenticated end-to-end and a relay / LAN attacker cannot MITM.
 */

export const PROTOCOL_VERSION = 1;
export const DEFAULT_HOST_PORT = 47800;
export const DISCOVERY_UDP_PORT = 47801;
export const SIGNAL_PATH = '/signal';

export const PERMISSIONS = ['view', 'input', 'audio', 'clipboard', 'files', 'power'] as const;
export type Permission = (typeof PERMISSIONS)[number];
export const DEFAULT_PERMISSIONS: Permission[] = ['view', 'input', 'audio'];

export const STREAM_PROFILES = {
  auto: { id: 'auto', label: 'AUTO', maxHeight: 1080, fps: 60, maxBitrateKbps: 20000, minBitrateKbps: 2000, startBitrateKbps: 8000 },
  ghost: { id: 'ghost', label: 'GHOST', maxHeight: 720, fps: 60, maxBitrateKbps: 6000, minBitrateKbps: 1000, startBitrateKbps: 3500 },
  balanced: { id: 'balanced', label: 'BALANCED', maxHeight: 1080, fps: 60, maxBitrateKbps: 20000, minBitrateKbps: 3000, startBitrateKbps: 10000 },
  overdrive: { id: 'overdrive', label: 'HYPERDRIVE', maxHeight: 1080, fps: 120, maxBitrateKbps: 35000, minBitrateKbps: 6000, startBitrateKbps: 18000 },
  ultra: { id: 'ultra', label: 'ULTRA', maxHeight: 1440, fps: 60, maxBitrateKbps: 45000, minBitrateKbps: 8000, startBitrateKbps: 22000 },
  saver: { id: 'saver', label: 'MOBILE DATA', maxHeight: 720, fps: 30, maxBitrateKbps: 2500, minBitrateKbps: 400, startBitrateKbps: 1200 },
} as const;
export type StreamProfileId = keyof typeof STREAM_PROFILES;
export const isStreamProfileId = (v: unknown): v is StreamProfileId =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(STREAM_PROFILES, v);

// ───────────────────────── Signaling messages ─────────────────────────

/** Client → host */
export type ClientSignal =
  | { t: 'pair.req'; v: number; deviceId: string; deviceName: string; platform: string; nc: string; mac: string }
  | { t: 'auth.hello'; v: number; deviceId: string; nc: string }
  | { t: 'auth.proof'; mac: string }
  | { t: 'ping'; ts: number }
  | SealedEnvelope;

/** Host → client */
export type HostSignal =
  | { t: 'pair.pending' }
  | { t: 'pair.ok'; hostId: string; hostName: string; nh: string; box: string }
  | { t: 'pair.denied'; reason: string }
  | { t: 'auth.challenge'; hostId: string; hostName: string; nh: string }
  | { t: 'auth.pending' }
  | { t: 'auth.ok'; mac: string; perms: Permission[]; expiresAt: number }
  | { t: 'auth.fail'; reason: string }
  | { t: 'session.end'; reason: string }
  | { t: 'pong'; ts: number }
  | SealedEnvelope;

/** HMAC-authenticated envelope for post-auth signaling. body is a JSON string of SignalBody. */
export interface SealedEnvelope {
  t: 'sig';
  seq: number;
  body: string;
  mac: string;
}

export type SignalBody =
  | { k: 'offer'; sdp: string }
  | { k: 'answer'; sdp: string }
  | { k: 'ice'; candidate: RTCIceCandidateInitLike | null }
  | { k: 'start'; profile: StreamProfileId; monitorId?: string; audio: boolean; maxWidth?: number; maxHeight?: number }
  | { k: 'restart' }
  | { k: 'bye'; reason?: string };

export interface RTCIceCandidateInitLike {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

// ───────────────────────── Data channel: ctrl (JSON) ─────────────────────────

export const MOUSE_BUTTONS = ['left', 'right', 'middle', 'x1', 'x2'] as const;
export type MouseButton = (typeof MOUSE_BUTTONS)[number];
export const MEDIA_ACTIONS = ['play_pause', 'next', 'prev', 'stop', 'vol_up', 'vol_down', 'mute'] as const;
export type MediaAction = (typeof MEDIA_ACTIONS)[number];
export const POWER_ACTIONS = ['lock', 'sleep', 'restart', 'shutdown'] as const;
export type PowerAction = (typeof POWER_ACTIONS)[number];
/** Whitelisted shortcut ids executed host-side as fixed key chords (never arbitrary commands). */
export const SHORTCUTS = {
  copy: ['ControlLeft', 'KeyC'],
  paste: ['ControlLeft', 'KeyV'],
  cut: ['ControlLeft', 'KeyX'],
  undo: ['ControlLeft', 'KeyZ'],
  redo: ['ControlLeft', 'KeyY'],
  select_all: ['ControlLeft', 'KeyA'],
  save: ['ControlLeft', 'KeyS'],
  find: ['ControlLeft', 'KeyF'],
  alt_tab: ['AltLeft', 'Tab'],
  alt_f4: ['AltLeft', 'F4'],
  task_view: ['MetaLeft', 'Tab'],
  show_desktop: ['MetaLeft', 'KeyD'],
  start_menu: ['MetaLeft'],
  explorer: ['MetaLeft', 'KeyE'],
  task_manager: ['ControlLeft', 'ShiftLeft', 'Escape'],
  snip: ['MetaLeft', 'ShiftLeft', 'KeyS'],
  game_bar: ['MetaLeft', 'KeyG'],
  new_tab: ['ControlLeft', 'KeyT'],
  close_tab: ['ControlLeft', 'KeyW'],
  refresh: ['F5'],
  fullscreen: ['F11'],
  esc: ['Escape'],
  zoom_in: ['ControlLeft', 'Equal'],
  zoom_out: ['ControlLeft', 'Minus'],
} as const;
export type ShortcutId = keyof typeof SHORTCUTS;

export type CtrlClientMsg =
  | { k: 'btn'; b: MouseButton; d: boolean }
  | { k: 'key'; code: string; d: boolean }
  | { k: 'text'; s: string }
  | { k: 'wheel'; dx: number; dy: number }
  | { k: 'media'; a: MediaAction }
  | { k: 'shortcut'; id: ShortcutId }
  | { k: 'clip'; text: string }
  | { k: 'monitor'; id: string }
  | { k: 'profile'; id: StreamProfileId }
  | { k: 'power'; a: PowerAction }
  | { k: 'release_all' }
  | { k: 'ping'; ts: number };

export interface MonitorInfo {
  id: string;
  name: string;
  width: number;
  height: number;
  scale: number;
  primary: boolean;
}

export interface HostTelemetry {
  cpuPercent: number;
  memUsedMb: number;
  memTotalMb: number;
  gpu?: { name: string; utilPercent: number; memUsedMb: number; memTotalMb: number; tempC: number } | null;
  uptimeSec: number;
}

export interface HostStreamStats {
  encoderImpl: string | null;
  powerEfficientEncoder: boolean | null;
  encodeMs: number | null;
  qualityLimitationReason: string | null;
  fps: number | null;
  bitrateKbps: number | null;
  width: number | null;
  height: number | null;
  framesDropped: number | null;
}

export type CtrlHostMsg =
  | {
      k: 'hello';
      hostName: string;
      hostVersion?: string;
      os: string;
      perms: Permission[];
      monitors: MonitorInfo[];
      activeMonitor: string;
      profile: StreamProfileId;
      caps: { gamepad: 'keyboard-map' | 'xinput' | 'none'; power: PowerAction[]; shortcuts: boolean; files: boolean; maxFileBytes: number };
    }
  | { k: 'telemetry'; data: HostTelemetry }
  | { k: 'streamStats'; data: HostStreamStats }
  | { k: 'clip'; text: string }
  | { k: 'monitor'; id: string }
  | { k: 'profile'; id: StreamProfileId }
  | { k: 'pong'; ts: number; hostTs: number }
  | { k: 'denied'; what: string }
  | { k: 'error'; message: string }
  | { k: 'file.ack'; id: string; ok: boolean; reason?: string; savedAs?: string };

// ───────────────────────── Data channel: input (binary) ─────────────────────────

export const BIN_REL_MOVE = 0x01; // [op u8][dx i16][dy i16]
export const BIN_ABS_MOVE = 0x02; // [op u8][x u16][y u16]  normalized 0..65535 inside active monitor
export const BIN_GAMEPAD = 0x10; // [op u8][buttons u16][lx i16][ly i16][rx i16][ry i16][lt u8][rt u8]

export const GAMEPAD_BUTTONS = [
  'a', 'b', 'x', 'y', 'lb', 'rb', 'back', 'start', 'ls', 'rs', 'up', 'down', 'left', 'right', 'guide',
] as const;
export type GamepadButton = (typeof GAMEPAD_BUTTONS)[number];

export interface GamepadSnapshot {
  buttons: number; // bitmask over GAMEPAD_BUTTONS order
  lx: number; ly: number; rx: number; ry: number; // -32768..32767
  lt: number; rt: number; // 0..255
}

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number.isFinite(v) ? v : 0)));

export function encodeRelMove(dx: number, dy: number): ArrayBuffer {
  const b = new ArrayBuffer(5);
  const v = new DataView(b);
  v.setUint8(0, BIN_REL_MOVE);
  v.setInt16(1, clampInt(dx, -32768, 32767), true);
  v.setInt16(3, clampInt(dy, -32768, 32767), true);
  return b;
}

export function encodeAbsMove(nx: number, ny: number): ArrayBuffer {
  const b = new ArrayBuffer(5);
  const v = new DataView(b);
  v.setUint8(0, BIN_ABS_MOVE);
  v.setUint16(1, clampInt(nx * 65535, 0, 65535), true);
  v.setUint16(3, clampInt(ny * 65535, 0, 65535), true);
  return b;
}

export function encodeGamepad(s: GamepadSnapshot): ArrayBuffer {
  const b = new ArrayBuffer(13);
  const v = new DataView(b);
  v.setUint8(0, BIN_GAMEPAD);
  v.setUint16(1, clampInt(s.buttons, 0, 0xffff), true);
  v.setInt16(3, clampInt(s.lx, -32768, 32767), true);
  v.setInt16(5, clampInt(s.ly, -32768, 32767), true);
  v.setInt16(7, clampInt(s.rx, -32768, 32767), true);
  v.setInt16(9, clampInt(s.ry, -32768, 32767), true);
  v.setUint8(11, clampInt(s.lt, 0, 255));
  v.setUint8(12, clampInt(s.rt, 0, 255));
  return b;
}

export type DecodedInput =
  | { op: 'rel'; dx: number; dy: number }
  | { op: 'abs'; x: number; y: number }
  | { op: 'gamepad'; s: GamepadSnapshot };

/** Strict decoder: returns null for any malformed / unknown frame. */
export function decodeInput(buf: ArrayBuffer | Uint8Array): DecodedInput | null {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.byteLength < 1) return null;
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const op = v.getUint8(0);
  if (op === BIN_REL_MOVE && u8.byteLength === 5) return { op: 'rel', dx: v.getInt16(1, true), dy: v.getInt16(3, true) };
  if (op === BIN_ABS_MOVE && u8.byteLength === 5) return { op: 'abs', x: v.getUint16(1, true) / 65535, y: v.getUint16(3, true) / 65535 };
  if (op === BIN_GAMEPAD && u8.byteLength === 13)
    return {
      op: 'gamepad',
      s: {
        buttons: v.getUint16(1, true),
        lx: v.getInt16(3, true), ly: v.getInt16(5, true), rx: v.getInt16(7, true), ry: v.getInt16(9, true),
        lt: v.getUint8(11), rt: v.getUint8(12),
      },
    };
  return null;
}

// ───────────────────────── Validation (host-side) ─────────────────────────

export const LIMITS = {
  maxSignalBytes: 64 * 1024,
  maxTextChars: 2000,
  maxClipboardChars: 100_000,
  maxWheel: 2400,
  maxDeviceName: 64,
  maxFileBytes: 512 * 1024 * 1024,
  maxFileNameChars: 128,
} as const;

const KEY_CODE_RE = /^[A-Za-z0-9]{1,24}$/;
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

export const isId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);
export const isB64 = (v: unknown, maxLen = 4096): v is string => typeof v === 'string' && v.length <= maxLen && B64URL_RE.test(v);
const inList = <T extends readonly string[]>(list: T, v: unknown): v is T[number] => typeof v === 'string' && (list as readonly string[]).includes(v);

/** Validate a ctrl message from an untrusted client. Returns a normalized copy or null. */
export function validateCtrlClientMsg(raw: unknown): CtrlClientMsg | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  switch (m.k) {
    case 'btn':
      return inList(MOUSE_BUTTONS, m.b) && typeof m.d === 'boolean' ? { k: 'btn', b: m.b, d: m.d } : null;
    case 'key':
      return typeof m.code === 'string' && KEY_CODE_RE.test(m.code) && typeof m.d === 'boolean' ? { k: 'key', code: m.code, d: m.d } : null;
    case 'text':
      return typeof m.s === 'string' && m.s.length > 0 && m.s.length <= LIMITS.maxTextChars ? { k: 'text', s: m.s } : null;
    case 'wheel': {
      const dx = Number(m.dx), dy = Number(m.dy);
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
      return { k: 'wheel', dx: clampInt(dx, -LIMITS.maxWheel, LIMITS.maxWheel), dy: clampInt(dy, -LIMITS.maxWheel, LIMITS.maxWheel) };
    }
    case 'media':
      return inList(MEDIA_ACTIONS, m.a) ? { k: 'media', a: m.a } : null;
    case 'shortcut':
      return typeof m.id === 'string' && Object.prototype.hasOwnProperty.call(SHORTCUTS, m.id) ? { k: 'shortcut', id: m.id as ShortcutId } : null;
    case 'clip':
      return typeof m.text === 'string' && m.text.length <= LIMITS.maxClipboardChars ? { k: 'clip', text: m.text } : null;
    case 'monitor':
      return typeof m.id === 'string' && m.id.length <= 128 ? { k: 'monitor', id: m.id } : null;
    case 'profile':
      return isStreamProfileId(m.id) ? { k: 'profile', id: m.id } : null;
    case 'power':
      return inList(POWER_ACTIONS, m.a) ? { k: 'power', a: m.a } : null;
    case 'release_all':
      return { k: 'release_all' };
    case 'ping':
      return typeof m.ts === 'number' && Number.isFinite(m.ts) ? { k: 'ping', ts: m.ts } : null;
    default:
      return null;
  }
}

/** Which permission each ctrl message requires. */
export function requiredPermission(m: CtrlClientMsg): Permission | null {
  switch (m.k) {
    case 'btn': case 'key': case 'text': case 'wheel': case 'media': case 'shortcut': case 'release_all':
      return 'input';
    case 'clip':
      return 'clipboard';
    case 'power':
      return 'power';
    case 'monitor': case 'profile':
      return 'view';
    case 'ping':
      return null;
  }
}

/** Sanitize an incoming file name: strip paths, reserved names and control chars. */
export function sanitizeFileName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  let n = name.replace(/[\\/]/g, '_').replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').trim();
  if (!n) return null;
  if (n.length > LIMITS.maxFileNameChars) n = n.slice(n.length - LIMITS.maxFileNameChars);
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = `_${n}`;
  return n;
}

/** File types refused by the host for inbound transfers (executables / scripts). */
export const BLOCKED_FILE_EXT = /\.(exe|msi|bat|cmd|com|scr|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|reg|dll|sys|cpl|msc|jar|appx|msix)$/i;

// Gamepad file transfer frames on "file" channel:
//  JSON text frames: {k:'begin', id, name, size} / {k:'end', id} / {k:'abort', id}
//  binary frames:    raw chunk bytes (<= 64 KiB) belonging to the current transfer
export const FILE_CHUNK_BYTES = 16 * 1024;
