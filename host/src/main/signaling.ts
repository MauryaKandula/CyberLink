import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  DEFAULT_PERMISSIONS,
  LIMITS,
  PROTOCOL_VERSION,
  SIGNAL_PATH,
  isB64,
  isId,
  type ClientSignal,
  type HostSignal,
  type Permission,
  type SignalBody,
} from '../../../shared/protocol';
import {
  SecureSignalChannel,
  deriveSessionKey,
  formatPairCode,
  hostAuthProof,
  newNonce,
  newPairSecret,
  randomBytes,
  sealDeviceSecret,
  shortFingerprint,
  verifyClientAuthProof,
  verifyPairRequest,
} from '../../../shared/secureChannel';
import type { IHostStore } from './store';
import type { ApprovalDecision, ApprovalRequest, PairStateSnapshot, PublicDevice } from './types';

export const PAIR_TTL_MS = 5 * 60 * 1000;
export const PAIR_MAX_BAD_ATTEMPTS = 5;
export const APPROVAL_TIMEOUT_MS = 60 * 1000;
export const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_CONCURRENT_SESSIONS = 4;

export interface OwnerApprover {
  requestApproval(req: ApprovalRequest): Promise<ApprovalDecision>;
}

export interface VirtualSocket {
  readonly transport: 'direct' | 'relay';
  readonly remoteAddr: string;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onMessage(cb: (raw: string) => void): void;
  onClose(cb: () => void): void;
}

export interface SignalingSession {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  perms: Permission[];
  transport: 'direct' | 'relay';
  remoteAddr: string;
  startedAt: number;
  sendBody(body: SignalBody): void;
  end(reason: string): void;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

function isPrivateLanHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]') return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (h.endsWith('.local')) return true;
  return false;
}

export function isOriginAllowed(originHeader: string | undefined, hostHeader: string | undefined): boolean {
  if (!originHeader) return true; // native clients may omit Origin
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol === 'capacitor:' && parsed.hostname === 'localhost') return true;
  if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && isPrivateLanHostname(parsed.hostname)) {
    return true;
  }
  if (hostHeader) {
    const reqHost = hostHeader.split(':')[0]?.toLowerCase();
    if (reqHost && (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.toLowerCase() === reqHost) {
      return true;
    }
  }
  return false;
}

export interface SignalingServerOptions {
  store: IHostStore;
  approver: OwnerApprover;
  webRoot?: string | null;
  hostVersion?: string;
  sessionTtlMs?: number;
  maxConnectionsPerIpPerMinute?: number;
  iceServers?: Array<{ urls: string[]; username?: string; credential?: string }>;
  getIceServers?: () => Array<{ urls: string[]; username?: string; credential?: string }>;
}

export class SignalingCore extends EventEmitter {
  private readonly store: IHostStore;
  private readonly approver: OwnerApprover;
  private readonly webRoot: string | null;
  private readonly hostVersion: string;
  private readonly sessionTtlMs: number;
  private readonly maxConnectionsPerIpPerMinute: number;
  private readonly iceServers: Array<{ urls: string[]; username?: string; credential?: string }>;
  private readonly getIceServers?: () => Array<{ urls: string[]; username?: string; credential?: string }>;

  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private boundPort = 0;
  private wsHeartbeatTimer: NodeJS.Timeout | null = null;

  private pairSecret: Uint8Array | null = null;
  private pairCode: string | null = null;
  private pairExpiresAt: number | null = null;
  private pairBadAttempts = 0;

  private readonly ipRates = new Map<string, number[]>();
  private readonly sessions = new Map<string, {
    info: SignalingSession;
    socket: VirtualSocket;
    channel: SecureSignalChannel;
    expiryTimer: NodeJS.Timeout | null;
  }>();

  constructor(opts: SignalingServerOptions) {
    super();
    this.store = opts.store;
    this.approver = opts.approver;
    this.webRoot = opts.webRoot ?? null;
    this.hostVersion = opts.hostVersion ?? '1.2.0';
    this.sessionTtlMs = opts.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.maxConnectionsPerIpPerMinute = opts.maxConnectionsPerIpPerMinute ?? 30;
    this.iceServers = opts.iceServers ?? [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    ];
    this.getIceServers = opts.getIceServers;
  }

  get port(): number {
    return this.boundPort;
  }

  generatePairCode(): PairStateSnapshot {
    const secret = newPairSecret();
    this.pairSecret = secret;
    this.pairCode = formatPairCode(secret);
    this.pairExpiresAt = Date.now() + PAIR_TTL_MS;
    this.pairBadAttempts = 0;
    const snap = this.getPairState();
    this.emit('pairState', snap);
    return snap;
  }

  clearPairCode(): void {
    this.pairSecret = null;
    this.pairCode = null;
    this.pairExpiresAt = null;
    this.pairBadAttempts = 0;
    this.emit('pairState', this.getPairState());
  }

  getPairState(): PairStateSnapshot {
    if (!this.pairSecret || !this.pairCode || !this.pairExpiresAt || Date.now() >= this.pairExpiresAt) {
      return { active: false, code: null, expiresAt: null };
    }
    return { active: true, code: this.pairCode, expiresAt: this.pairExpiresAt };
  }

  listSessions(): SignalingSession[] {
    return Array.from(this.sessions.values(), (s) => s.info);
  }

  getSession(sessionId: string): SignalingSession | null {
    return this.sessions.get(sessionId)?.info ?? null;
  }

  kickSession(sessionId: string, reason = 'owner-disconnected'): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    entry.info.end(reason);
  }

  kickDevice(deviceId: string, reason = 'device-revoked'): void {
    for (const entry of Array.from(this.sessions.values())) {
      if (entry.info.deviceId === deviceId) {
        entry.info.end(reason);
      }
    }
  }

  kickAll(reason = 'emergency-disconnect'): void {
    for (const entry of Array.from(this.sessions.values())) {
      entry.info.end(reason);
    }
  }

  private checkIpRateLimit(ip: string): boolean {
    const now = Date.now();
    const cutoff = now - 60_000;
    if (this.ipRates.size > 500) {
      for (const [k, ts] of this.ipRates) {
        const recent = ts.filter((t) => t > cutoff);
        if (recent.length === 0) this.ipRates.delete(k);
        else this.ipRates.set(k, recent);
      }
    }
    const list = (this.ipRates.get(ip) ?? []).filter((t) => t > cutoff);
    if (list.length >= this.maxConnectionsPerIpPerMinute) {
      this.ipRates.set(ip, list);
      return false;
    }
    list.push(now);
    this.ipRates.set(ip, list);
    return true;
  }

  async listen(port: number, host = '0.0.0.0'): Promise<number> {
    if (this.httpServer) {
      await this.close();
    }

    const server = http.createServer((req, res) => this.handleHttp(req, res));
    const wss = new WebSocketServer({
      noServer: true,
      maxPayload: LIMITS.maxSignalBytes,
    });

    server.on('upgrade', (req, socket, head) => {
      const reqUrl = req.url ?? '/';
      const pathname = reqUrl.split('?')[0];
      if (pathname !== SIGNAL_PATH) {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      if (!isOriginAllowed(req.headers.origin, req.headers.host)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      const ip = req.socket.remoteAddress ?? 'unknown';
      if (!this.checkIpRateLimit(ip)) {
        socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        this.attachWebSocket(ws, ip);
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });

    const addr = server.address();
    this.boundPort = typeof addr === 'object' && addr ? addr.port : port;
    this.httpServer = server;
    this.wss = wss;

    // Server-side WS ping/pong liveness reaper to clean up half-open Wi-Fi sockets promptly
    const alive = new WeakMap<WebSocket, number>();
    wss.on('connection', (ws: WebSocket) => {
      alive.set(ws, Date.now());
      ws.on('pong', () => alive.set(ws, Date.now()));
      ws.on('message', () => alive.set(ws, Date.now()));
    });
    if (this.wsHeartbeatTimer) clearInterval(this.wsHeartbeatTimer);
    this.wsHeartbeatTimer = setInterval(() => {
      if (!this.wss) return;
      const now = Date.now();
      for (const client of this.wss.clients) {
        const last = alive.get(client) ?? now;
        if (now - last > 25_000) {
          try { client.terminate(); } catch { /* ignore */ }
          continue;
        }
        if (client.readyState === client.OPEN) {
          try { client.ping(); } catch { /* ignore */ }
        }
      }
    }, 10_000);
    if (typeof this.wsHeartbeatTimer.unref === 'function') this.wsHeartbeatTimer.unref();

    return this.boundPort;
  }

  async close(): Promise<void> {
    if (this.wsHeartbeatTimer) {
      clearInterval(this.wsHeartbeatTimer);
      this.wsHeartbeatTimer = null;
    }
    this.kickAll('server-shutdown');
    if (this.wss) {
      for (const client of this.wss.clients) {
        try { client.terminate(); } catch { /* ignore */ }
      }
      await new Promise<void>((resolve) => this.wss!.close(() => resolve()));
      this.wss = null;
    }
    if (this.httpServer) {
      await new Promise<void>((resolve) => this.httpServer!.close(() => resolve()));
      this.httpServer = null;
    }
    this.boundPort = 0;
  }

  private handleHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
    const method = req.method ?? 'GET';
    const urlPath = (req.url ?? '/').split('?')[0];

    if (method === 'OPTIONS' && (urlPath === '/api/host' || urlPath === '/api/ice')) {
      const origin = req.headers.origin;
      if (origin && !isOriginAllowed(origin, req.headers.host)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const headers: Record<string, string> = {
        'Access-Control-Allow-Methods': 'GET,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      };
      if (origin) {
        headers['Access-Control-Allow-Origin'] = origin;
        headers['Vary'] = 'Origin';
      }
      res.writeHead(204, headers);
      res.end();
      return;
    }

    if (method === 'GET' && (urlPath === '/api/host' || urlPath === '/api/ice')) {
      const origin = req.headers.origin;
      if (origin && !isOriginAllowed(origin, req.headers.host)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Origin not allowed' }));
        return;
      }
      const corsHeaders: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      };
      if (origin) {
        corsHeaders['Access-Control-Allow-Origin'] = origin;
        corsHeaders['Vary'] = 'Origin';
      }

      if (urlPath === '/api/host') {
        const id = this.store.getIdentity();
        const settings = this.store.getSettings();
        res.writeHead(200, corsHeaders);
        res.end(JSON.stringify({
          hostId: id.hostId,
          hostName: id.hostName,
          hostVersion: this.hostVersion,
          protocolVersion: PROTOCOL_VERSION,
          relayEnabled: Boolean(settings.internetAccessEnabled && settings.relayUrl),
          turnConfigured: Boolean(settings.turnUrl),
        }));
        return;
      }

      res.writeHead(200, corsHeaders);
      res.end(JSON.stringify({ iceServers: this.getIceServers ? this.getIceServers() : this.iceServers }));
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && this.webRoot) {
      this.serveStatic(urlPath, res, method === 'HEAD');
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  private serveStatic(urlPath: string, res: http.ServerResponse, headOnly = false): void {
    if (!this.webRoot || !fs.existsSync(this.webRoot)) {
      res.writeHead(404);
      res.end('Web client bundle not found');
      return;
    }
    const clean = decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath).replace(/^\/+/, '');
    const resolved = path.resolve(this.webRoot, clean);
    const rootResolved = path.resolve(this.webRoot);
    if (!resolved.startsWith(rootResolved + path.sep) && resolved !== rootResolved) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    let filePath = resolved;
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      // SPA fallback
      filePath = path.join(rootResolved, 'index.html');
    }
    if (!fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const stat = fs.statSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': String(stat.size),
    });
    if (headOnly) {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  }

  private attachWebSocket(ws: WebSocket, remoteAddr: string): void {
    const msgListeners: Array<(raw: string) => void> = [];
    const closeListeners: Array<() => void> = [];

    const vs: VirtualSocket = {
      transport: 'direct',
      remoteAddr,
      send(data: string) {
        if (ws.readyState === ws.OPEN) {
          ws.send(data);
        }
      },
      close(code = 1000, reason = '') {
        try { ws.close(code, reason); } catch { /* ignore */ }
      },
      onMessage(cb) { msgListeners.push(cb); },
      onClose(cb) { closeListeners.push(cb); },
    };

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        ws.close(1003, 'binary-not-allowed');
        return;
      }
      const str = typeof data === 'string' ? data : data.toString('utf8');
      for (const cb of msgListeners) cb(str);
    });
    ws.on('close', () => {
      for (const cb of closeListeners) cb();
    });
    ws.on('error', () => {
      for (const cb of closeListeners) cb();
    });

    this.handleVirtualConnection(vs);
  }

  handleVirtualConnection(socket: VirtualSocket): void {
    type ConnState =
      | { stage: 'init' }
      | { stage: 'pair-pending' }
      | { stage: 'auth-challenge'; device: PublicDevice; secret: Uint8Array; nc: string; nh: string }
      | { stage: 'auth-pending' }
      | { stage: 'authenticated'; sessionId: string; channel: SecureSignalChannel };

    let state: ConnState = { stage: 'init' };
    let closed = false;

    const sendSignal = (msg: HostSignal): void => {
      if (closed) return;
      socket.send(JSON.stringify(msg));
    };

    const failAndClose = (msg: HostSignal, code = 1008, reason = 'rejected'): void => {
      sendSignal(msg);
      closed = true;
      socket.close(code, reason);
    };

    socket.onClose(() => {
      closed = true;
      if (state.stage === 'authenticated') {
        const sid = state.sessionId;
        const entry = this.sessions.get(sid);
        if (entry?.expiryTimer) clearTimeout(entry.expiryTimer);
        if (this.sessions.delete(sid)) {
          this.emit('sessionClose', sid, 'disconnected');
        }
      }
    });

    socket.onMessage(async (raw: string) => {
      if (closed) return;
      if (Buffer.byteLength(raw, 'utf8') > LIMITS.maxSignalBytes) {
        closed = true;
        socket.close(1009, 'payload-too-large');
        return;
      }

      let msg: ClientSignal;
      try {
        msg = JSON.parse(raw) as ClientSignal;
      } catch {
        closed = true;
        socket.close(1008, 'invalid-json');
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') {
        closed = true;
        socket.close(1008, 'invalid-message');
        return;
      }

      // ── 0. Application-level signaling heartbeat (dead-socket detection) ──
      if (msg.t === 'ping') {
        const ts = typeof (msg as { ts?: unknown }).ts === 'number' ? (msg as { ts: number }).ts : Date.now();
        sendSignal({ t: 'pong', ts });
        return;
      }

      // ── 1. Pairing ──
      if (msg.t === 'pair.req') {
        if (state.stage !== 'init') {
          failAndClose({ t: 'pair.denied', reason: 'invalid-state' });
          return;
        }
        if (
          msg.v !== PROTOCOL_VERSION ||
          !isId(msg.deviceId) ||
          typeof msg.deviceName !== 'string' ||
          msg.deviceName.length === 0 ||
          msg.deviceName.length > LIMITS.maxDeviceName ||
          typeof msg.platform !== 'string' ||
          msg.platform.length === 0 ||
          msg.platform.length > 32 ||
          !isB64(msg.nc, 128) ||
          !isB64(msg.mac, 128)
        ) {
          failAndClose({ t: 'pair.denied', reason: 'malformed-request' });
          return;
        }

        if (!this.pairSecret || !this.pairExpiresAt || Date.now() >= this.pairExpiresAt) {
          this.clearPairCode();
          failAndClose({ t: 'pair.denied', reason: 'no-active-pairing' });
          return;
        }

        if (!verifyPairRequest(this.pairSecret, msg)) {
          this.pairBadAttempts++;
          if (this.pairBadAttempts >= PAIR_MAX_BAD_ATTEMPTS) {
            this.generatePairCode();
          }
          failAndClose({ t: 'pair.denied', reason: 'invalid-code' });
          return;
        }

        // Single-use: consume pairing secret immediately
        const consumedSecret = new Uint8Array(this.pairSecret);
        this.clearPairCode();
        state = { stage: 'pair-pending' };
        sendSignal({ t: 'pair.pending' });

        const deviceSecret = randomBytes(32);
        const fingerprint = shortFingerprint(deviceSecret);
        const decision = await this.requestApprovalWithTimeout({
          id: `pair-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          kind: 'pair',
          deviceId: msg.deviceId,
          deviceName: msg.deviceName,
          platform: msg.platform,
          fingerprint,
          expiresAt: Date.now() + APPROVAL_TIMEOUT_MS,
        });

        if (closed) return;
        if (!decision.approved) {
          failAndClose({ t: 'pair.denied', reason: 'owner-denied' });
          return;
        }

        const grantUnattended = Boolean(decision.grantUnattended);
        if (grantUnattended) {
          this.store.updateSettings({ allowUnattended: true });
        }

        const identity = this.store.getIdentity();
        const saved = this.store.saveNewDevice(
          {
            deviceId: msg.deviceId,
            name: msg.deviceName,
            platform: msg.platform,
            fingerprint,
            perms: [...DEFAULT_PERMISSIONS],
            unattended: grantUnattended,
            pairedAt: Date.now(),
            lastSeen: Date.now(),
          },
          deviceSecret,
        );
        this.emit('devicesChanged', this.store.listDevices());

        const nh = newNonce();
        const box = sealDeviceSecret(consumedSecret, msg.nc, nh, identity.hostId, saved.deviceId, deviceSecret);
        sendSignal({
          t: 'pair.ok',
          hostId: identity.hostId,
          hostName: identity.hostName,
          nh,
          box,
        });
        return;
      }

      // ── 2. Auth Hello ──
      if (msg.t === 'auth.hello') {
        if (state.stage !== 'init') {
          failAndClose({ t: 'auth.fail', reason: 'invalid-state' });
          return;
        }
        if (msg.v !== PROTOCOL_VERSION || !isId(msg.deviceId) || !isB64(msg.nc, 128)) {
          failAndClose({ t: 'auth.fail', reason: 'malformed-request' });
          return;
        }

        const device = this.store.getDevice(msg.deviceId);
        const secret = this.store.getDeviceSecret(msg.deviceId);
        if (!device || !secret) {
          failAndClose({ t: 'auth.fail', reason: 'unknown-device' });
          return;
        }

        const identity = this.store.getIdentity();
        const nh = newNonce();
        state = { stage: 'auth-challenge', device, secret, nc: msg.nc, nh };
        sendSignal({
          t: 'auth.challenge',
          hostId: identity.hostId,
          hostName: identity.hostName,
          nh,
        });
        return;
      }

      // ── 3. Auth Proof ──
      if (msg.t === 'auth.proof') {
        if (state.stage !== 'auth-challenge') {
          failAndClose({ t: 'auth.fail', reason: 'invalid-state' });
          return;
        }
        if (!isB64(msg.mac, 128)) {
          failAndClose({ t: 'auth.fail', reason: 'malformed-proof' });
          return;
        }

        const { device, secret, nc, nh } = state;
        const identity = this.store.getIdentity();
        if (!verifyClientAuthProof(secret, msg.mac, device.deviceId, identity.hostId, nc, nh)) {
          failAndClose({ t: 'auth.fail', reason: 'bad-proof' });
          return;
        }

        // Re-check device wasn't revoked mid-handshake
        const freshDevice = this.store.getDevice(device.deviceId);
        if (!freshDevice) {
          failAndClose({ t: 'auth.fail', reason: 'unknown-device' });
          return;
        }

        const settings = this.store.getSettings();
        const unattendedOk = settings.allowUnattended && freshDevice.unattended;

        if (!unattendedOk) {
          state = { stage: 'auth-pending' };
          sendSignal({ t: 'auth.pending' });
          const decision = await this.requestApprovalWithTimeout({
            id: `auth-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            kind: 'session',
            deviceId: freshDevice.deviceId,
            deviceName: freshDevice.name,
            platform: freshDevice.platform,
            fingerprint: freshDevice.fingerprint,
            expiresAt: Date.now() + APPROVAL_TIMEOUT_MS,
          });
          if (closed) return;
          if (!decision.approved) {
            failAndClose({ t: 'auth.fail', reason: 'owner-denied' });
            return;
          }
          if (decision.grantUnattended) {
            this.store.updateSettings({ allowUnattended: true });
            this.store.updateDevice(freshDevice.deviceId, { unattended: true });
            this.emit('devicesChanged', this.store.listDevices());
          }
        }

        // Re-check device wasn't revoked mid-approval
        const latestDevice = this.store.getDevice(freshDevice.deviceId);
        if (!latestDevice) {
          failAndClose({ t: 'auth.fail', reason: 'unknown-device' });
          return;
        }
        // Replace any stale/half-open previous session from the exact same authenticated device
        // so rapid Wi-Fi reconnects never exhaust MAX_CONCURRENT_SESSIONS.
        for (const existing of Array.from(this.sessions.values())) {
          if (existing.info.deviceId === latestDevice.deviceId) {
            existing.info.end('replaced-by-reconnect');
          }
        }
        if (this.sessions.size >= MAX_CONCURRENT_SESSIONS) {
          failAndClose({ t: 'auth.fail', reason: 'max-sessions' });
          return;
        }

        const sk = deriveSessionKey(secret, nc, nh);
        const channel = new SecureSignalChannel(sk, 'host');
        const hostProof = hostAuthProof(secret, latestDevice.deviceId, identity.hostId, nc, nh);
        this.store.touchDevice(latestDevice.deviceId);

        const sessionId = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const expiresAt = Date.now() + this.sessionTtlMs;
        const sessionInfo: SignalingSession = {
          sessionId,
          deviceId: latestDevice.deviceId,
          deviceName: latestDevice.name,
          platform: latestDevice.platform,
          perms: [...latestDevice.perms],
          transport: socket.transport,
          remoteAddr: socket.remoteAddr,
          startedAt: Date.now(),
          sendBody: (body: SignalBody) => {
            if (closed) return;
            sendSignal(channel.seal(body));
          },
          end: (reason: string) => {
            if (closed) return;
            const entry = this.sessions.get(sessionId);
            if (entry?.expiryTimer) clearTimeout(entry.expiryTimer);
            failAndClose({ t: 'session.end', reason }, 1000, reason);
            if (this.sessions.delete(sessionId)) {
              this.emit('sessionClose', sessionId, reason);
            }
          },
        };

        const expiryTimer = setTimeout(() => {
          sessionInfo.end('session-expired');
        }, Math.max(100, this.sessionTtlMs));
        if (typeof expiryTimer.unref === 'function') expiryTimer.unref();

        state = { stage: 'authenticated', sessionId, channel };
        this.sessions.set(sessionId, { info: sessionInfo, socket, channel, expiryTimer });

        sendSignal({
          t: 'auth.ok',
          mac: hostProof,
          perms: latestDevice.perms,
          expiresAt,
        });

        this.emit('sessionOpen', sessionInfo);
        return;
      }

      // ── 4. Sealed post-auth signaling ──
      if (msg.t === 'sig') {
        if (state.stage !== 'authenticated') {
          failAndClose({ t: 'auth.fail', reason: 'not-authenticated' });
          return;
        }
        const body = state.channel.open(msg);
        if (!body) {
          const sid = state.sessionId;
          const entry = this.sessions.get(sid);
          if (entry?.expiryTimer) clearTimeout(entry.expiryTimer);
          failAndClose({ t: 'session.end', reason: 'security-error' }, 1008, 'security-error');
          if (this.sessions.delete(sid)) {
            this.emit('sessionClose', sid, 'security-error');
          }
          return;
        }
        this.emit('sessionSignal', state.sessionId, body);
        return;
      }

      closed = true;
      socket.close(1008, 'unknown-message');
    });
  }

  private requestApprovalWithTimeout(req: ApprovalRequest): Promise<{ approved: boolean; grantUnattended: boolean }> {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({ approved: false, grantUnattended: false });
        }
      }, Math.max(1000, req.expiresAt - Date.now()));

      this.approver.requestApproval(req).then(
        (res) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            if (typeof res === 'boolean') {
              resolve({ approved: res, grantUnattended: false });
            } else {
              resolve({ approved: Boolean(res?.approved), grantUnattended: Boolean(res?.grantUnattended) });
            }
          }
        },
        () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({ approved: false, grantUnattended: false });
          }
        },
      );
    });
  }
}
