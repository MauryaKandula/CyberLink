import { DEFAULT_HOST_PORT, SIGNAL_PATH, isId } from '../../shared/protocol.ts';
import { parsePairCode, unb64u, utf8 } from '../../shared/secureChannel.ts';
import type { PairLink } from './types.ts';

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOSTNAME_RE = /^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

function isValidIpv4(host: string): boolean {
  const m = IPV4_RE.exec(host);
  if (!m) return false;
  for (let i = 1; i <= 4; i++) {
    const n = Number(m[i]);
    if (!Number.isInteger(n) || n < 0 || n > 255) return false;
  }
  return true;
}

function isValidIpv6(host: string): boolean {
  if (!host.includes(':')) return false;
  try {
    const u = new URL(`ws://[${host}]:${DEFAULT_HOST_PORT}`);
    return u.hostname.startsWith('[') && u.hostname.endsWith(']');
  } catch {
    return false;
  }
}

function isValidHost(host: string): boolean {
  if (!host) return false;
  if (IPV4_RE.test(host)) return isValidIpv4(host);
  if (host.includes(':')) return isValidIpv6(host);
  return HOSTNAME_RE.test(host);
}

function isValidWsUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const u = new URL(raw.trim());
    return (u.protocol === 'ws:' || u.protocol === 'wss:') && Boolean(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Normalizes a manual "host[:port]" entry (IPv4, IPv6, or hostname) into
 * `ws://host:47800/signal` (or preserves an explicit ws:// or wss:// URL).
 * Returns null if invalid.
 */
export function normalizeManualHostUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (/^wss?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      if ((u.protocol !== 'ws:' && u.protocol !== 'wss:') || !u.hostname) return null;
      if (!u.pathname || u.pathname === '/') {
        u.pathname = SIGNAL_PATH;
      }
      if (!u.port && u.protocol === 'ws:') {
        u.port = String(DEFAULT_HOST_PORT);
      }
      return u.toString();
    } catch {
      return null;
    }
  }

  let host = trimmed;
  let port = DEFAULT_HOST_PORT;

  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx < 0) return null;
    host = trimmed.slice(1, closeIdx);
    const rest = trimmed.slice(closeIdx + 1);
    if (rest) {
      if (!rest.startsWith(':')) return null;
      const p = Number(rest.slice(1));
      if (!Number.isInteger(p) || p < 1 || p > 65535) return null;
      port = p;
    }
    if (!isValidIpv6(host)) return null;
    return `ws://[${host}]:${port}${SIGNAL_PATH}`;
  }

  const colonCount = (trimmed.match(/:/g) || []).length;
  if (colonCount === 1) {
    const idx = trimmed.lastIndexOf(':');
    host = trimmed.slice(0, idx);
    const portStr = trimmed.slice(idx + 1);
    if (!/^\d+$/.test(portStr)) return null;
    const p = Number(portStr);
    if (!Number.isInteger(p) || p < 1 || p > 65535) return null;
    port = p;
  } else if (colonCount > 1) {
    // Bare IPv6 address without brackets
    if (!isValidIpv6(trimmed)) return null;
    return `ws://[${trimmed}]:${port}${SIGNAL_PATH}`;
  }

  if (!isValidHost(host)) return null;
  const formattedHost = host.includes(':') ? `[${host}]` : host;
  return `ws://${formattedHost}:${port}${SIGNAL_PATH}`;
}

function decodePairPayload(b64: string): PairLink | null {
  try {
    const json = utf8.decode(unb64u(b64));
    const data = JSON.parse(json) as Record<string, unknown>;
    if (!data || typeof data !== 'object') return null;

    if (!isValidWsUrl(data.u)) return null;
    if (typeof data.c !== 'string' || !parsePairCode(data.c)) return null;

    const result: PairLink = {
      url: data.u.trim(),
      pairCode: data.c.trim(),
    };

    if (typeof data.n === 'string' && data.n.trim()) {
      result.hostName = data.n.trim().slice(0, 64);
    }
    if (typeof data.h === 'string' && data.h.trim()) {
      if (!isId(data.h.trim())) return null;
      result.hostId = data.h.trim();
    }
    if (data.r !== undefined) {
      if (!isValidWsUrl(data.r)) return null;
      result.relayUrl = data.r.trim();
    }

    return result;
  } catch {
    return null;
  }
}

/**
 * Parses a pairing deep link or URL fragment:
 * - `#pair=<b64url JSON {u, c, n, h, r?}>` (or full URL containing that hash)
 * - `cyberlink://pair?d=<b64url>`
 */
export function parsePairLink(raw: string): PairLink | null {
  const input = raw.trim();
  if (!input) return null;

  if (input.toLowerCase().startsWith('cyberlink://')) {
    try {
      const u = new URL(input);
      if (u.hostname !== 'pair' && u.pathname !== '//pair' && u.pathname !== '/pair') {
        return null;
      }
      const d = u.searchParams.get('d');
      if (!d) return null;
      return decodePairPayload(d);
    } catch {
      return null;
    }
  }

  const hashIdx = input.indexOf('#');
  const fragment = hashIdx >= 0 ? input.slice(hashIdx + 1) : input;
  const cleanFrag = fragment.startsWith('#') ? fragment.slice(1) : fragment;

  if (cleanFrag.startsWith('pair=')) {
    const b64 = cleanFrag.slice('pair='.length).split('&')[0];
    if (!b64) return null;
    return decodePairPayload(b64);
  }

  return null;
}
