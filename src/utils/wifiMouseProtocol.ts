/**
 * Reverse-Engineered Necta WiFi Mouse v6.0.8 (com.necta.wifimousefree)
 * Multi-Channel Protocol Specification (classes4.dex):
 * - UDP 2008: Auto-Discovery ("mouse server search" -> "BC  2<hostname>")
 * - UDP 1980: Zero-Latency Pointer Tracking ("m <dx> <dy>\n" / "mos m <dx> <dy>\n")
 * - TCP 1978: Reliable Control, Clicks, Keys, Media, Browser & Power Pipeline
 * - HTTP 1979: MJPEG Screen Stream (/api/screen/stream) & Direct Touch (/api/touch/action)
 */

export interface ProtocolPacket {
  id: string;
  timestamp: number;
  port: 2008 | 1980 | 1978 | 1979;
  transport: 'UDP' | 'TCP' | 'HTTP';
  rawPayload: string;
  description: string;
}

export interface DiscoveredMouseServer {
  version: number;
  hostname: string;
  ip: string;
}

export const WIFI_MOUSE_PORTS = {
  DISCOVERY_UDP: 2008,
  POINTER_UDP: 1980,
  CONTROL_TCP: 1978,
  STREAM_HTTP: 1979,
} as const;

/**
 * UDP 2008: Builds discovery broadcast payload
 */
export function encodeDiscoveryBroadcast(): string {
  return 'mouse server search';
}

/**
 * UDP 2008: Parses server response `BC%3d%s` (e.g. "BC  2DESKTOP-MK")
 */
export function parseDiscoveryResponse(
  rawResponse: string,
  sourceIp: string = '192.168.0.2'
): DiscoveredMouseServer | null {
  if (!rawResponse || !rawResponse.startsWith('BC')) {
    return null;
  }
  const versionStr = rawResponse.slice(2, 5).trim();
  const hostname = rawResponse.slice(5).trim() || 'DESKTOP-PC';
  const version = Number(versionStr) || 2;
  return {
    version,
    hostname,
    ip: sourceIp,
  };
}

/**
 * UDP 1980: Encodes zero-latency floating-point pointer delta datagram
 */
export function encodePointerDelta(
  dx: number,
  dy: number,
  useExtendedPrefix: boolean = false
): string {
  const fDx = Number(dx.toFixed(2));
  const fDy = Number(dy.toFixed(2));
  return useExtendedPrefix ? `mos m ${fDx} ${fDy}\n` : `m ${fDx} ${fDy}\n`;
}

/**
 * TCP 1978: Encodes mouse button click & press/release frames
 */
export function encodeMouseClick(
  button: 'left' | 'right' | 'middle' | 'double',
  phase: 'click' | 'down' | 'up' = 'click'
): string[] {
  if (button === 'left' && phase === 'click') {
    return ['mos  1c\n'];
  }
  if (button === 'double') {
    return ['mos  1c\n', 'mos  1c\n'];
  }
  const btnCode = button === 'left' ? 'l' : button === 'right' ? 'r' : 'm';
  if (phase === 'down') {
    return [`mos  5R ${btnCode} d\n`];
  }
  if (phase === 'up') {
    return [`mos  5R ${btnCode} u\n`];
  }
  return [`mos  5R ${btnCode} d\n`, `mos  5R ${btnCode} u\n`];
}

/**
 * TCP 1978: Encodes vertical wheel scroll packet
 * mos  3w 1 (Down) | mos  3w 2 (Up)
 */
export function encodeMouseWheel(direction: 'down' | 'up'): string {
  return direction === 'down' ? 'mos  3w 1\n' : 'mos  3w 2\n';
}

/**
 * TCP 1978: Encodes drag lifecycle packets
 */
export function encodeDragAction(
  stage: 'start' | 'move' | 'end',
  dx: number = 0,
  dy: number = 0
): string {
  if (stage === 'start') return 'drag start\n';
  if (stage === 'end') return 'drag end\n';
  return `drag ${Number(dx.toFixed(1))} ${Number(dy.toFixed(1))}\n`;
}

/**
 * Maps standard key names to Necta WiFi Mouse TCP 1978 key tokens
 */
export function normalizeProtocolKeyName(key: string): string {
  const upper = key.toUpperCase();
  const map: Record<string, string> = {
    ENTER: 'RTN',
    RETURN: 'RTN',
    BACKSPACE: 'BACK',
    BKSP: 'BACK',
    ESCAPE: 'ESC',
    WIN: 'LWIN',
    SUPER: 'LWIN',
    META: 'LWIN',
    ARROWUP: 'UP',
    ARROWDOWN: 'DOWN',
    ARROWLEFT: 'LEFT',
    ARROWRIGHT: 'RIGHT',
    DELETE: 'DEL',
    PAGEUP: 'PGUP',
    PAGEDOWN: 'PGDN',
    INSERT: 'INS',
  };
  return map[upper] || upper;
}

/**
 * TCP 1978: Encodes key down/up frame `key [R] <KEY> d\n` and `key [R] <KEY> u\n`
 */
export function encodeKeyEvent(
  key: string,
  phase: 'tap' | 'down' | 'up' = 'tap'
): string[] {
  const token = normalizeProtocolKeyName(key);
  if (phase === 'down') return [`key [R] ${token} d\n`];
  if (phase === 'up') return [`key [R] ${token} u\n`];
  return [`key [R] ${token} d\n`, `key [R] ${token} u\n`];
}

/**
 * TCP 1978: Encodes direct UTF-8 text injection `utf8text <str>\n`
 */
export function encodeUtf8Text(text: string): string {
  const sanitized = text.replace(/[\r\n]+/g, ' ');
  return `utf8text ${sanitized}\n`;
}

/**
 * TCP 1978: Encodes media control packet
 */
export function encodeMediaCommand(
  cmd: 'play' | 'next' | 'prev' | 'mute' | 'stop' | 'volup' | 'voldown'
): string {
  return `media ${cmd}\n`;
}

/**
 * TCP 1978: Encodes browser control packet
 */
export function encodeBrowserCommand(
  cmd: 'back' | 'forward' | 'refresh' | 'home' | 'newtab' | 'closetab'
): string {
  return `browser ${cmd}\n`;
}

/**
 * TCP 1978: Encodes system power state command
 */
export function encodeSystemPowerCommand(
  cmd: 'sleep' | 'reboot' | 'shutdown' | 'logoff' | 'hibernate' | 'lock'
): string {
  return `system ${cmd}\n`;
}
