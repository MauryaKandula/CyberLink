/**
 * CyberLink secure signaling primitives (SENTINEL).
 *
 * Uses audited @noble libraries so the same code runs in Node (host / relay),
 * Android WebView and plain-HTTP LAN browsers (where crypto.subtle is absent).
 *
 *  Pairing   : one-time 80-bit pairing secret shown ONLY on the host screen (QR / typed code).
 *              Client proves knowledge via HMAC; host (after owner approval) seals a fresh
 *              256-bit device secret with XChaCha20-Poly1305 under HKDF(pairSecret, nc||nh).
 *  Auth      : mutual HMAC challenge/response over the device secret; per-session key
 *              SK = HKDF(deviceSecret, nc||nh, "cl-session-v1").
 *  Signaling : every post-auth message is wrapped in {seq, body, mac} with strictly
 *              increasing seq per direction (replay protection). SDP therefore carries
 *              authenticated DTLS fingerprints → WebRTC media/data are E2E authenticated.
 */
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { randomBytes as nobleRandomBytes } from '@noble/hashes/utils.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import type { SealedEnvelope, SignalBody } from './protocol';

const te = new TextEncoder();
const td = new TextDecoder();

export const randomBytes = (n: number): Uint8Array => nobleRandomBytes(n);

// ── encoding ──
export function b64u(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  const b = typeof btoa === 'function' ? btoa(s) : Buffer.from(bytes).toString('base64');
  return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('bad base64url');
  const b = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  if (typeof atob === 'function') {
    const bin = atob(b);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b, 'base64'));
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/** Constant-time comparison. */
export function ctEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i];
  return r === 0;
}

const mac = (key: Uint8Array, ...fields: string[]) => hmac(sha256, key, te.encode(fields.join('\u001f')));
const macOk = (key: Uint8Array, given: string, ...fields: string[]) => {
  try { return ctEqual(mac(key, ...fields), unb64u(given)); } catch { return false; }
};

// ── Pairing code (Crockford base32, 80 bits → 16 chars, shown as XXXX-XXXX-XXXX-XXXX) ──
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PAIR_SECRET_BYTES = 10;

export function newPairSecret(): Uint8Array { return randomBytes(PAIR_SECRET_BYTES); }

export function formatPairCode(secret: Uint8Array): string {
  let bits = 0, val = 0, out = '';
  for (const byte of secret) {
    val = (val << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join('-');
}

export function parsePairCode(code: string): Uint8Array | null {
  const clean = code.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (clean.length !== 16) return null;
  let bits = 0, val = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) return null;
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return out.length === PAIR_SECRET_BYTES ? new Uint8Array(out) : null;
}

const pairMacKey = (pairSecret: Uint8Array) => hkdf(sha256, pairSecret, te.encode('cyberlink-pair-v1'), te.encode('mac'), 32);
const pairSealKey = (pairSecret: Uint8Array, nc: string, nh: string) =>
  hkdf(sha256, pairSecret, te.encode(`${nc}.${nh}`), te.encode('cyberlink-pair-seal-v1'), 32);

export function newNonce(): string { return b64u(randomBytes(16)); }

// client side
export function pairRequestMac(pairSecret: Uint8Array, deviceId: string, deviceName: string, platform: string, nc: string): string {
  return b64u(mac(pairMacKey(pairSecret), 'pair-req', deviceId, deviceName, platform, nc));
}
// host side
export function verifyPairRequest(pairSecret: Uint8Array, m: { deviceId: string; deviceName: string; platform: string; nc: string; mac: string }): boolean {
  return macOk(pairMacKey(pairSecret), m.mac, 'pair-req', m.deviceId, m.deviceName, m.platform, m.nc);
}
export function sealDeviceSecret(pairSecret: Uint8Array, nc: string, nh: string, hostId: string, deviceId: string, deviceSecret: Uint8Array): string {
  const nonce = randomBytes(24);
  const ct = xchacha20poly1305(pairSealKey(pairSecret, nc, nh), nonce, te.encode(`${hostId}.${deviceId}`)).encrypt(deviceSecret);
  return b64u(concat(nonce, ct));
}
export function openDeviceSecret(pairSecret: Uint8Array, nc: string, nh: string, hostId: string, deviceId: string, box: string): Uint8Array | null {
  try {
    const raw = unb64u(box);
    if (raw.length < 24 + 16 + 32) return null;
    return xchacha20poly1305(pairSealKey(pairSecret, nc, nh), raw.slice(0, 24), te.encode(`${hostId}.${deviceId}`)).decrypt(raw.slice(24));
  } catch {
    return null;
  }
}

// ── Mutual authentication ──
export function clientAuthProof(secret: Uint8Array, deviceId: string, hostId: string, nc: string, nh: string): string {
  return b64u(mac(secret, 'auth-c', deviceId, hostId, nc, nh));
}
export function verifyClientAuthProof(secret: Uint8Array, proof: string, deviceId: string, hostId: string, nc: string, nh: string): boolean {
  return macOk(secret, proof, 'auth-c', deviceId, hostId, nc, nh);
}
export function hostAuthProof(secret: Uint8Array, deviceId: string, hostId: string, nc: string, nh: string): string {
  return b64u(mac(secret, 'auth-h', deviceId, hostId, nc, nh));
}
export function verifyHostAuthProof(secret: Uint8Array, proof: string, deviceId: string, hostId: string, nc: string, nh: string): boolean {
  return macOk(secret, proof, 'auth-h', deviceId, hostId, nc, nh);
}
export function deriveSessionKey(secret: Uint8Array, nc: string, nh: string): Uint8Array {
  return hkdf(sha256, secret, te.encode(`${nc}.${nh}`), te.encode('cl-session-v1'), 32);
}

/** Stateful sealer/opener for one direction pair of a session. */
export class SecureSignalChannel {
  private sendSeq = 0;
  private recvSeq = 0;
  constructor(private readonly key: Uint8Array, private readonly role: 'client' | 'host') {}

  seal(body: SignalBody): SealedEnvelope {
    const seq = ++this.sendSeq;
    const json = JSON.stringify(body);
    const dir = this.role === 'client' ? 'c2h' : 'h2c';
    return { t: 'sig', seq, body: json, mac: b64u(mac(this.key, dir, String(seq), json)) };
  }

  /** Returns the decoded body or null if MAC/sequence is invalid (caller should drop the session). */
  open(env: unknown): SignalBody | null {
    if (!env || typeof env !== 'object') return null;
    const e = env as Partial<SealedEnvelope>;
    if (e.t !== 'sig' || typeof e.seq !== 'number' || !Number.isSafeInteger(e.seq) || typeof e.body !== 'string' || typeof e.mac !== 'string') return null;
    if (e.seq <= this.recvSeq) return null;
    const dir = this.role === 'client' ? 'h2c' : 'c2h';
    if (!macOk(this.key, e.mac, dir, String(e.seq), e.body)) return null;
    let parsed: unknown;
    try { parsed = JSON.parse(e.body); } catch { return null; }
    if (!parsed || typeof parsed !== 'object' || typeof (parsed as { k?: unknown }).k !== 'string') return null;
    this.recvSeq = e.seq;
    return parsed as SignalBody;
  }
}

export const utf8 = { encode: (s: string) => te.encode(s), decode: (b: Uint8Array) => td.decode(b) };

/** Short human-verifiable fingerprint of a device secret / host id (for UI display). */
export function shortFingerprint(data: Uint8Array | string): string {
  const h = sha256(typeof data === 'string' ? te.encode(data) : data);
  return Array.from(h.slice(0, 4), (b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
}
