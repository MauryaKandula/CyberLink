import express from 'express';
import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import os from 'os';
import dgram from 'dgram';
import net from 'net';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import {
  DEFAULT_TURN_TTL_SECONDS,
  buildIceServersConfig,
  evaluateConnectionModes,
  isOriginAllowed,
  parseBooleanEnv,
  parseCorsOrigins,
} from './src/utils/networkConfig.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getLocalLanIps(): string[] {
  const nets = os.networkInterfaces();
  const results: string[] = [];
  for (const name of Object.keys(nets)) {
    const netList = nets[name];
    if (!netList) continue;
    for (const netInfo of netList) {
      if (netInfo.family === 'IPv4' && !netInfo.internal) {
        results.push(netInfo.address);
      }
    }
  }
  return results.length > 0 ? ['192.168.0.2', ...results] : ['192.168.0.2', '192.168.1.104'];
}

interface RoomState {
  roomId: string;
  cursor: {
    x: number;
    y: number;
    buttonState: 'none' | 'left' | 'right' | 'middle' | 'drag';
    lastClickType: string | null;
    lastClickAt: number;
  };
  keyboard: {
    textBuffer: string;
    lastKey: string;
    modifiers: {
      ctrl: boolean;
      alt: boolean;
      shift: boolean;
      meta: boolean;
    };
    terminalLines: string[];
    editorContent: string;
  };
  desktop: {
    activeApp: 'terminal' | 'editor' | 'files' | 'synth' | 'monitor';
    volume: number;
    muted: boolean;
    isPlayingAudio: boolean;
    activeTrackIndex: number;
    scrollOffset: number;
    contextMenu: { open: boolean; x: number; y: number };
    screenFrameDataUrl: string | null;
    isScreenSharing: boolean;
    wallpaperMode: 'grid' | 'circuit' | 'obsidian';
  };
  connectedClients: number;
}

const ALLOW_LAN_BRIDGE = parseBooleanEnv(process.env.ALLOW_LAN_BRIDGE, false);
const REQUIRE_PAIRING_AUTH = parseBooleanEnv(process.env.REQUIRE_PAIRING_AUTH, true);
const CORS_ALLOWED_ORIGINS = parseCorsOrigins(process.env.CORS_ORIGIN);
const ALLOWED_PROTOCOL_PORTS = new Set([1978, 1979, 1980, 2008]);
const MAX_ROOMS = 200;
const MAX_TCP_SOCKETS = 20;
const MAX_PAYLOAD_BYTES = 4096;
const MAX_TRANSFER_BYTES = 2 * 1024 * 1024;
const MAX_CLIPBOARD_CHARS = 65536;
const PAIRING_CODE_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const ROOM_ID_REGEX = /^[A-Z0-9._:-]{1,64}$/;
const SAFE_IMAGE_DATA_URL_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const VALID_SCOPES = new Set(['input', 'screen', 'clipboard', 'files', 'power']);

type PermissionScope = 'input' | 'screen' | 'clipboard' | 'files' | 'power';

interface PairingCodeRecord {
  code: string;
  roomId: string;
  createdAt: number;
  expiresAt: number;
}

interface PairedDeviceRecord {
  id: string;
  roomId: string;
  name: string;
  platform: string;
  scopes: PermissionScope[];
  tokenHash: string;
  approvedAt: number;
  expiresAt: number;
  lastSeenAt: number;
  revoked: boolean;
}

interface FileTransferMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  dataBase64: string;
  senderName: string;
  sentAt: number;
}

const pairingCodes = new Map<string, PairingCodeRecord>();
const pairedDevices = new Map<string, PairedDeviceRecord>();
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generatePairingCode(): string {
  const num = crypto.randomInt(100000, 1000000);
  return String(num);
}

function checkRateLimit(bucketKey: string, limit: number = 60, windowMs: number = 60_000): boolean {
  const now = Date.now();
  const entry = rateLimitBuckets.get(bucketKey);
  if (!entry || now >= entry.resetAt) {
    rateLimitBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    if (rateLimitBuckets.size > 1000) {
      for (const [k, v] of rateLimitBuckets) {
        if (now >= v.resetAt) rateLimitBuckets.delete(k);
      }
    }
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

function sanitizeSafeLabel(raw: unknown, fallback: string, maxLen: number = 48): string {
  const cleaned = String(raw || fallback)
    .replace(/[<>"'&]/g, '')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeScopesList(input: unknown): PermissionScope[] {
  if (!Array.isArray(input)) return ['input', 'screen', 'clipboard', 'files'];
  const valid = input.filter(
    (s): s is PermissionScope => typeof s === 'string' && VALID_SCOPES.has(s)
  );
  return Array.from(new Set(valid));
}

function toPublicDevice(d: PairedDeviceRecord) {
  return {
    id: d.id,
    name: d.name,
    platform: d.platform,
    scopes: d.scopes,
    approvedAt: d.approvedAt,
    expiresAt: d.expiresAt,
    lastSeenAt: d.lastSeenAt,
    revoked: d.revoked,
  };
}

function verifyDeviceToken(token: unknown, roomId: string): PairedDeviceRecord | null {
  if (typeof token !== 'string' || token.length < 16) return null;
  const targetHash = hashToken(token);
  const now = Date.now();
  for (const dev of pairedDevices.values()) {
    if (
      dev.roomId === roomId &&
      !dev.revoked &&
      dev.expiresAt > now &&
      dev.tokenHash.length === targetHash.length &&
      crypto.timingSafeEqual(Buffer.from(dev.tokenHash), Buffer.from(targetHash))
    ) {
      dev.lastSeenAt = now;
      return dev;
    }
  }
  return null;
}

function getIceServersResponse() {
  return buildIceServersConfig(process.env);
}

function isValidIpv4(ip: string): boolean {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

function isSafeLanTargetIp(ip: string): boolean {
  if (!isValidIpv4(ip)) return false;
  // Block cloud instance metadata and loopback targets
  if (ip === '169.254.169.254' || ip.startsWith('127.') || ip === '0.0.0.0') {
    return false;
  }
  return true;
}

function normalizeRoomId(roomId: string): string {
  const cleaned = String(roomId || 'IP-192-168-0-2-1978')
    .toUpperCase()
    .trim()
    .replace(/[^A-Z0-9._:-]/g, '-')
    .slice(0, 64);
  return ROOM_ID_REGEX.test(cleaned) ? cleaned : 'IP-192-168-0-2-1978';
}

function isSafeScreenDataUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4_000_000) return false;
  return SAFE_IMAGE_DATA_URL_REGEX.test(value);
}

const rooms = new Map<string, RoomState>();
const roomSockets = new Map<string, Set<WebSocket>>();

// UDP Socket for Port 1980 (Fast Pointer) & Port 2008 (Discovery)
const udpClient = dgram.createSocket('udp4');
udpClient.on('error', () => {
  // Ignore unreachable network errors in container environment
});
udpClient.on('listening', () => {
  try {
    udpClient.setBroadcast(true);
  } catch {
    // Broadcast may be restricted in sandboxed containers
  }
});
try {
  udpClient.bind();
} catch {
  // Ignore bind errors in restricted environments
}

// Pooled TCP Sockets for Port 1978 (Reliable Command & Control)
const tcpPool = new Map<string, net.Socket>();

function sendRawTcp1978(targetIp: string, port: number, payload: string) {
  if (!ALLOW_LAN_BRIDGE) return;
  if (!isSafeLanTargetIp(targetIp)) return;
  if (!Number.isInteger(port) || (!ALLOWED_PROTOCOL_PORTS.has(port) && (port < 1024 || port > 65535))) {
    return;
  }
  if (!payload || Buffer.byteLength(payload, 'utf8') > MAX_PAYLOAD_BYTES) return;

  const key = `${targetIp}:${port}`;
  let sock = tcpPool.get(key);
  if (sock && !sock.destroyed) {
    sock.write(payload);
    return;
  }
  if (tcpPool.size >= MAX_TCP_SOCKETS) {
    const oldestKey = tcpPool.keys().next().value;
    if (oldestKey) {
      tcpPool.get(oldestKey)?.destroy();
      tcpPool.delete(oldestKey);
    }
  }
  sock = new net.Socket();
  sock.setTimeout(1500);
  sock.on('error', () => {
    sock?.destroy();
    tcpPool.delete(key);
  });
  sock.on('timeout', () => {
    sock?.destroy();
    tcpPool.delete(key);
  });
  sock.on('close', () => {
    tcpPool.delete(key);
  });
  try {
    sock.connect(port, targetIp, () => {
      sock?.write(payload);
    });
    tcpPool.set(key, sock);
  } catch {
    // Ignore unreachable LAN host in container sandbox
  }
}

function sendRawUdp(targetIp: string, port: number, payload: string) {
  if (!ALLOW_LAN_BRIDGE) return;
  if (!isSafeLanTargetIp(targetIp)) return;
  if (!ALLOWED_PROTOCOL_PORTS.has(port)) return;
  if (!payload || Buffer.byteLength(payload, 'utf8') > MAX_PAYLOAD_BYTES) return;
  try {
    const buf = Buffer.from(payload, 'utf8');
    udpClient.send(buf, 0, buf.length, port, targetIp);
  } catch {
    // Ignore unreachable LAN host
  }
}

function createDefaultRoomState(roomId: string): RoomState {
  return {
    roomId,
    cursor: {
      x: 960,
      y: 540,
      buttonState: 'none',
      lastClickType: null,
      lastClickAt: Date.now(),
    },
    keyboard: {
      textBuffer: '',
      lastKey: 'READY',
      modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      terminalLines: [
        'CYBERLINK OS PREVIEW [WIFI MOUSE v6.0.8 PROTOCOL]',
        'CHANNELS: UDP:2008 (DISC) | UDP:1980 (PTR) | TCP:1978 (CMD) | HTTP:1979 (RDP)',
        'HANDSHAKE BANNER: system windows 10.0',
        'cyberlink-host:~# ',
      ],
      editorContent:
        'CYBERLINK // REMOTE BUFFER\n================================\n1. UDP 1980 Fast Pointer: m <dx> <dy>\n2. TCP 1978 Control: mos  1c | key [R] <KEY> d/u | utf8text\n3. HTTP 1979 Stream Info: /api/screen/info\n',
    },
    desktop: {
      activeApp: 'terminal',
      volume: 78,
      muted: false,
      isPlayingAudio: true,
      activeTrackIndex: 0,
      scrollOffset: 0,
      contextMenu: { open: false, x: 0, y: 0 },
      screenFrameDataUrl: null,
      isScreenSharing: false,
      wallpaperMode: 'grid',
    },
    connectedClients: 0,
  };
}

function getOrCreateRoom(roomId: string): RoomState {
  const normalized = normalizeRoomId(roomId);
  let room = rooms.get(normalized);
  if (!room) {
    if (rooms.size >= MAX_ROOMS) {
      const oldestKey = rooms.keys().next().value;
      if (oldestKey && (roomSockets.get(oldestKey)?.size || 0) === 0) {
        rooms.delete(oldestKey);
        roomSockets.delete(oldestKey);
      }
    }
    room = createDefaultRoomState(normalized);
    rooms.set(normalized, room);
  }
  return room;
}

function broadcastToRoom(roomId: string, payload: unknown, excludeSocket?: WebSocket) {
  const sockets = roomSockets.get(roomId);
  if (!sockets) return;
  const serialized = JSON.stringify(payload);
  for (const client of sockets) {
    if (client !== excludeSocket && client.readyState === WebSocket.OPEN) {
      client.send(serialized);
    }
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const requestOrigin = req.headers.origin;
    if (requestOrigin) {
      if (isOriginAllowed(requestOrigin, req.headers.host, CORS_ALLOWED_ORIGINS)) {
        res.setHeader('Access-Control-Allow-Origin', requestOrigin);
        res.setHeader('Vary', 'Origin');
      } else if (req.path.startsWith('/api/')) {
        res.status(403).json({ error: 'Cross-origin request blocked by CORS policy.' });
        return;
      }
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  const httpServer = createServer(app);
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: 5 * 1024 * 1024,
  });

  app.get('/api/health', (_req, res) => {
    const ice = getIceServersResponse();
    res.json({
      status: 'ok',
      protocol: 'wifimouse-v6.0.8-compatible',
      lanBridgeEnabled: ALLOW_LAN_BRIDGE,
      requirePairingAuth: REQUIRE_PAIRING_AUTH,
      corsMode: CORS_ALLOWED_ORIGINS.length > 0 ? 'allowlist' : 'same-origin',
      iceMode: ice.mode,
      turnEnabled: ice.turnEnabled,
      turnTtlSeconds: ice.ttlSeconds ?? (Number(process.env.TURN_TTL_SECONDS) || DEFAULT_TURN_TTL_SECONDS),
      ports: { udpDiscovery: 2008, udpPointer: 1980, tcpControl: 1978, httpStream: 1979 },
      activeRooms: rooms.size,
      activePairedDevices: Array.from(pairedDevices.values()).filter(
        (d) => !d.revoked && d.expiresAt > Date.now()
      ).length,
      appUrl: process.env.APP_URL || `http://localhost:${Number(process.env.PORT) || 3000}`,
    });
  });

  // Real connection diagnostics (no fake metrics, no leaked secrets)
  app.get('/api/diagnostics', (req, res) => {
    const ice = getIceServersResponse();
    const targetIp = String(req.query.targetIp || '').trim();
    const isPrivateLan =
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(targetIp);
    const activeDevices = Array.from(pairedDevices.values()).filter(
      (d) => !d.revoked && d.expiresAt > Date.now()
    ).length;
    res.json({
      timestamp: Date.now(),
      serverStatus: 'ok',
      requirePairingAuth: REQUIRE_PAIRING_AUTH,
      lanBridgeEnabled: ALLOW_LAN_BRIDGE,
      corsMode: CORS_ALLOWED_ORIGINS.length > 0 ? 'allowlist' : 'same-origin',
      iceMode: ice.mode,
      turnEnabled: ice.turnEnabled,
      turnTtlSeconds: ice.ttlSeconds ?? (Number(process.env.TURN_TTL_SECONDS) || DEFAULT_TURN_TTL_SECONDS),
      stunFallbackActive: ice.mode === 'public-stun-default',
      activeRooms: rooms.size,
      activePairedDevices: activeDevices,
      uptimeSeconds: Math.floor(process.uptime()),
      modes: evaluateConnectionModes({
        lanBridgeEnabled: ALLOW_LAN_BRIDGE,
        isPrivateLan,
        turnEnabled: ice.turnEnabled,
        iceMode: ice.mode,
      }),
    });
  });

  // Real host runtime telemetry (no fabricated GPU/temperature metrics)
  app.get('/api/system/telemetry', (_req, res) => {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const cpus = os.cpus();
    res.json({
      hostname: os.hostname(),
      platform: os.platform(),
      release: os.release(),
      arch: os.arch(),
      nodeVersion: process.version,
      cpuCount: cpus.length,
      cpuModel: cpus[0]?.model || 'Unknown CPU',
      loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
      memory: {
        totalBytes: totalMem,
        usedBytes: usedMem,
        freeBytes: freeMem,
        usedPercent: Number(((usedMem / totalMem) * 100).toFixed(1)),
      },
      processRssBytes: process.memoryUsage().rss,
      uptimeSeconds: Math.floor(os.uptime()),
      lanBridgeEnabled: ALLOW_LAN_BRIDGE,
      gpuTelemetryAvailable: false,
      gpuNote: 'GPU / NVENC metrics require the local Windows companion (nvidia-smi / NVML).',
      timestamp: Date.now(),
    });
  });

  app.get('/api/ice-servers', (_req, res) => {
    res.json(getIceServersResponse());
  });

  // Ephemeral 6-digit device pairing code generator (owner side)
  app.post('/api/pairing/code', (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`pair-code:${clientIp}`, 15, 60_000)) {
      res.status(429).json({ error: 'Rate limit exceeded. Try again shortly.' });
      return;
    }
    const roomId = normalizeRoomId(req.body?.roomId);
    const code = generatePairingCode();
    const now = Date.now();
    const record: PairingCodeRecord = {
      code,
      roomId,
      createdAt: now,
      expiresAt: now + PAIRING_CODE_TTL_MS,
    };
    pairingCodes.set(roomId, record);
    res.json({
      roomId,
      code,
      expiresAt: record.expiresAt,
      ttlSeconds: Math.floor(PAIRING_CODE_TTL_MS / 1000),
    });
  });

  // Owner approves a device with valid ephemeral code, returning an opaque session token
  app.post('/api/pairing/approve', (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`pair-approve:${clientIp}`, 12, 60_000)) {
      res.status(429).json({ error: 'Too many pairing attempts. Wait 60 seconds.' });
      return;
    }
    const roomId = normalizeRoomId(req.body?.roomId);
    const submittedCode = String(req.body?.code || '').trim();
    const expected = pairingCodes.get(roomId);
    const now = Date.now();

    if (!expected || expected.expiresAt <= now) {
      res.status(400).json({ error: 'Pairing code expired or not generated yet.' });
      return;
    }
    if (
      submittedCode.length !== expected.code.length ||
      !crypto.timingSafeEqual(Buffer.from(submittedCode), Buffer.from(expected.code))
    ) {
      res.status(403).json({ error: 'Invalid pairing code.' });
      return;
    }

    // Consume single-use pairing code after approval
    pairingCodes.delete(roomId);

    const token = crypto.randomBytes(24).toString('base64url');
    const deviceId = `dev-${crypto.randomBytes(6).toString('hex')}`;
    const ttlHours = Math.max(1, Math.min(72, Number(req.body?.ttlHours) || 24));
    const device: PairedDeviceRecord = {
      id: deviceId,
      roomId,
      name: sanitizeSafeLabel(req.body?.deviceName, 'Paired Mobile Device'),
      platform: sanitizeSafeLabel(req.body?.platform, 'Web / PWA', 32),
      scopes: sanitizeScopesList(req.body?.scopes),
      tokenHash: hashToken(token),
      approvedAt: now,
      expiresAt: now + ttlHours * 60 * 60 * 1000,
      lastSeenAt: now,
      revoked: false,
    };
    pairedDevices.set(deviceId, device);

    broadcastToRoom(roomId, {
      type: 'pairing:updated',
      devices: Array.from(pairedDevices.values())
        .filter((d) => d.roomId === roomId)
        .map(toPublicDevice),
    });

    res.json({
      status: 'approved',
      token,
      device: toPublicDevice(device),
    });
  });

  app.get('/api/pairing/devices', (req, res) => {
    const roomId = normalizeRoomId(String(req.query.roomId || ''));
    const list = Array.from(pairedDevices.values())
      .filter((d) => d.roomId === roomId)
      .sort((a, b) => b.approvedAt - a.approvedAt)
      .map(toPublicDevice);
    res.json({ roomId, devices: list });
  });

  app.post('/api/pairing/revoke', (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`pair-revoke:${clientIp}`, 20, 60_000)) {
      res.status(429).json({ error: 'Rate limit exceeded. Try again shortly.' });
      return;
    }
    const roomId = normalizeRoomId(req.body?.roomId);
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.slice(0, 64) : '';
    const revokeAll = Boolean(req.body?.revokeAll);

    if (revokeAll) {
      for (const dev of pairedDevices.values()) {
        if (dev.roomId === roomId) dev.revoked = true;
      }
      broadcastToRoom(roomId, { type: 'session:revoked', scope: 'all' });
    } else if (deviceId && pairedDevices.has(deviceId)) {
      const dev = pairedDevices.get(deviceId)!;
      if (dev.roomId === roomId) {
        dev.revoked = true;
        broadcastToRoom(roomId, { type: 'session:revoked', deviceId });
      }
    }

    const list = Array.from(pairedDevices.values())
      .filter((d) => d.roomId === roomId)
      .map(toPublicDevice);
    broadcastToRoom(roomId, { type: 'pairing:updated', devices: list });
    res.json({ status: 'ok', devices: list });
  });

  app.get('/api/network-info', (_req, res) => {
    const lanIps = Array.from(new Set(getLocalLanIps()));
    res.json({
      hostname: os.hostname() || 'DESKTOP-MK',
      banner: 'system windows 10.0',
      discoveryResponse: `BC  2${os.hostname() || 'DESKTOP-MK'}`,
      primaryIp: '192.168.0.2',
      lanIps,
      ports: {
        discoveryUdp: 2008,
        pointerUdp: 1980,
        controlTcp: 1978,
        streamHttp: 1979,
      },
    });
  });

  // UDP 2008 Auto-Discovery Broadcast Endpoint
  app.post('/api/discovery/search', (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`discovery:${clientIp}`, 20, 60_000)) {
      res.status(429).json({ error: 'Rate limit exceeded. Try again shortly.' });
      return;
    }
    const targetSubnet = typeof req.body?.broadcastIp === 'string' ? req.body.broadcastIp : '255.255.255.255';
    sendRawUdp(targetSubnet, 2008, 'mouse server search');
    sendRawUdp('224.3.2.1', 2008, 'mouse server search');
    const lanIps = ALLOW_LAN_BRIDGE ? Array.from(new Set(getLocalLanIps())) : [];
    res.json({
      sentPacket: 'mouse server search',
      multicastGroup: '224.3.2.1:2008',
      lanBridgeEnabled: ALLOW_LAN_BRIDGE,
      discoveredServers: ALLOW_LAN_BRIDGE
        ? lanIps.slice(0, 3).map((ip, idx) => ({
            ip,
            hostname: idx === 0 ? os.hostname() || 'HOST-PC' : `LAN-NODE-0${idx + 1}`,
            rawBanner: `BC  2${idx === 0 ? os.hostname() || 'HOST-PC' : `LAN-NODE-0${idx + 1}`}`,
            osBanner: 'system windows 10.0',
            ports: { tcp: 1978, udpPointer: 1980, udpDiscovery: 2008, httpStream: 1979 },
          }))
        : [],
      note: ALLOW_LAN_BRIDGE
        ? 'UDP 2008 broadcast sent on local network.'
        : 'LAN discovery disabled on public deployment (ALLOW_LAN_BRIDGE=false). Enter companion IP directly on a private LAN.',
    });
  });

  // HTTP 1979 Screen Resolution & Touch Injection Endpoints
  app.get('/api/screen/info', (_req, res) => {
    res.json({
      width: 1920,
      height: 1080,
      fps: 25,
      format: 'MJPEG',
      streamEndpoint: '/api/screen/stream',
    });
  });

  app.post('/api/touch/action', (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`touch:${clientIp}`, 240, 60_000)) {
      res.status(429).json({ error: 'Rate limit exceeded.' });
      return;
    }
    const { roomId = 'IP-192-168-0-2-1978', x = 960, y = 540, action = 'click' } = req.body || {};
    const room = getOrCreateRoom(roomId);
    room.cursor.x = Math.max(0, Math.min(1920, Number(x) || 0));
    room.cursor.y = Math.max(0, Math.min(1080, Number(y) || 0));
    room.cursor.lastClickType = action;
    room.cursor.lastClickAt = Date.now();
    broadcastToRoom(room.roomId, {
      type: 'cursor:clicked',
      cursor: room.cursor,
      clickType: action,
    });
    res.json({ status: 'ok', cursor: room.cursor });
  });

  app.get('/api/room/:roomId', (req, res) => {
    const room = getOrCreateRoom(req.params.roomId);
    res.json(room);
  });

  wss.on('connection', (ws) => {
    let currentRoomId = 'IP-192-168-0-2-1978';

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'room:join') {
          const targetRoom = normalizeRoomId(msg.roomId);
          const prevSet = roomSockets.get(currentRoomId);
          if (prevSet && prevSet.has(ws)) {
            prevSet.delete(ws);
            const prevRoom = getOrCreateRoom(currentRoomId);
            prevRoom.connectedClients = prevSet.size;
            broadcastToRoom(currentRoomId, {
              type: 'room:presence',
              connectedClients: prevRoom.connectedClients,
            });
          }

          currentRoomId = targetRoom;
          let set = roomSockets.get(currentRoomId);
          if (!set) {
            set = new Set();
            roomSockets.set(currentRoomId, set);
          }
          set.add(ws);
          const room = getOrCreateRoom(currentRoomId);
          room.connectedClients = set.size;

          ws.send(
            JSON.stringify({
              type: 'room:init',
              state: room,
              handshakeBanner: 'system windows 10.0\n',
            })
          );

          broadcastToRoom(
            currentRoomId,
            {
              type: 'room:presence',
              connectedClients: room.connectedClients,
            },
            ws
          );
          return;
        }

        const room = getOrCreateRoom(currentRoomId);

        // Relay raw Necta WiFi Mouse UDP/TCP protocol frames to target LAN IP
        if (msg.type === 'protocol:dispatch') {
          const targetIp = String(msg.targetIp || '192.168.0.2');
          const port = Number(msg.port) || 1978;
          const transport = msg.transport || 'TCP';
          const rawPayload = String(msg.rawPayload || '');
          const requiredScope: PermissionScope = rawPayload.startsWith('system ')
            ? 'power'
            : 'input';
          if (REQUIRE_PAIRING_AUTH || msg.sessionToken) {
            const dev = verifyDeviceToken(msg.sessionToken, currentRoomId);
            if (!dev || !dev.scopes.includes(requiredScope)) {
              ws.send(JSON.stringify({ type: 'auth:denied', action: 'protocol:dispatch', requiredScope }));
              return;
            }
          }

          if (transport === 'UDP') {
            sendRawUdp(targetIp, port, rawPayload);
          } else if (transport === 'TCP') {
            sendRawTcp1978(targetIp, port, rawPayload);
          }

          broadcastToRoom(
            currentRoomId,
            {
              type: 'protocol:dispatched',
              packet: {
                port,
                transport,
                rawPayload,
                timestamp: Date.now(),
              },
              senderId: msg.senderId,
            },
            ws
          );
          return;
        }

        if (msg.type === 'cursor:move') {
          room.cursor.x = Math.max(0, Math.min(1920, Number(msg.x) || 0));
          room.cursor.y = Math.max(0, Math.min(1080, Number(msg.y) || 0));
          if (msg.buttonState) {
            room.cursor.buttonState = msg.buttonState;
          }
          if (msg.targetIp && typeof msg.dx === 'number' && typeof msg.dy === 'number') {
            if (REQUIRE_PAIRING_AUTH || msg.sessionToken) {
              const dev = verifyDeviceToken(msg.sessionToken, currentRoomId);
              if (!dev || !dev.scopes.includes('input')) {
                ws.send(JSON.stringify({ type: 'auth:denied', action: 'cursor:move', requiredScope: 'input' }));
                return;
              }
            }
            sendRawUdp(msg.targetIp, 1980, `m ${msg.dx.toFixed(2)} ${msg.dy.toFixed(2)}\n`);
          }
          broadcastToRoom(
            currentRoomId,
            {
              type: 'cursor:moved',
              cursor: room.cursor,
              senderId: msg.senderId,
            },
            ws
          );
        } else if (msg.type === 'cursor:click') {
          if (typeof msg.x === 'number') {
            room.cursor.x = Math.max(0, Math.min(1920, msg.x));
          }
          if (typeof msg.y === 'number') {
            room.cursor.y = Math.max(0, Math.min(1080, msg.y));
          }
          room.cursor.lastClickType = msg.clickType || 'left';
          room.cursor.lastClickAt = Date.now();
          if (msg.buttonState) {
            room.cursor.buttonState = msg.buttonState;
          }
          broadcastToRoom(currentRoomId, {
            type: 'cursor:clicked',
            cursor: room.cursor,
            clickType: msg.clickType || 'left',
            senderId: msg.senderId,
          });
        } else if (msg.type === 'cursor:scroll') {
          const deltaY = Number(msg.deltaY) || 0;
          room.desktop.scrollOffset = Math.max(
            0,
            Math.min(600, room.desktop.scrollOffset + deltaY)
          );
          broadcastToRoom(currentRoomId, {
            type: 'desktop:scrolled',
            scrollOffset: room.desktop.scrollOffset,
            deltaY,
            senderId: msg.senderId,
          });
        } else if (msg.type === 'keyboard:input') {
          room.keyboard.lastKey = msg.key || '';
          if (msg.modifiers) {
            room.keyboard.modifiers = msg.modifiers;
          }
          if (Array.isArray(msg.terminalLines)) {
            room.keyboard.terminalLines = msg.terminalLines.slice(-60);
          }
          if (typeof msg.editorContent === 'string') {
            room.keyboard.editorContent = msg.editorContent;
          }
          broadcastToRoom(currentRoomId, {
            type: 'keyboard:updated',
            keyboard: room.keyboard,
            key: msg.key,
            senderId: msg.senderId,
          });
        } else if (msg.type === 'desktop:update') {
          if (msg.desktop) {
            room.desktop = {
              ...room.desktop,
              ...msg.desktop,
            };
          }
          broadcastToRoom(currentRoomId, {
            type: 'desktop:updated',
            desktop: room.desktop,
            senderId: msg.senderId,
          });
        } else if (msg.type === 'ping') {
          ws.send(
            JSON.stringify({
              type: 'pong',
              clientTs: Number(msg.clientTs) || Date.now(),
              serverTs: Date.now(),
            })
          );
        } else if (
          msg.type === 'rtc:offer' ||
          msg.type === 'rtc:answer' ||
          msg.type === 'rtc:ice-candidate'
        ) {
          broadcastToRoom(
            currentRoomId,
            {
              type: msg.type,
              sdp: msg.sdp,
              candidate: msg.candidate,
              senderId: msg.senderId,
            },
            ws
          );
        } else if (msg.type === 'clipboard:sync') {
          const text = typeof msg.text === 'string' ? msg.text.slice(0, MAX_CLIPBOARD_CHARS) : '';
          if (REQUIRE_PAIRING_AUTH || msg.sessionToken) {
            const dev = verifyDeviceToken(msg.sessionToken, currentRoomId);
            if (!dev || !dev.scopes.includes('clipboard')) {
              ws.send(JSON.stringify({ type: 'auth:denied', action: 'clipboard:sync' }));
              return;
            }
          }
          broadcastToRoom(
            currentRoomId,
            {
              type: 'clipboard:updated',
              text,
              sentAt: Date.now(),
              senderId: msg.senderId,
            },
            ws
          );
        } else if (msg.type === 'file:transfer') {
          if (REQUIRE_PAIRING_AUTH || msg.sessionToken) {
            const dev = verifyDeviceToken(msg.sessionToken, currentRoomId);
            if (!dev || !dev.scopes.includes('files')) {
              ws.send(JSON.stringify({ type: 'auth:denied', action: 'file:transfer' }));
              return;
            }
          }
          const dataBase64 = typeof msg.dataBase64 === 'string' ? msg.dataBase64 : '';
          const sizeBytes = Math.floor((dataBase64.length * 3) / 4);
          if (!dataBase64 || sizeBytes > MAX_TRANSFER_BYTES) {
            ws.send(JSON.stringify({ type: 'transfer:error', message: 'File exceeds 2 MB limit.' }));
            return;
          }
          const safeName = String(msg.name || 'file.bin')
            .replace(/[/\\]/g, '_')
            .replace(/[^a-zA-Z0-9._ -]/g, '_')
            .slice(0, 96);
          const payload: FileTransferMeta = {
            id: `ft-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            name: safeName,
            mimeType: sanitizeSafeLabel(msg.mimeType, 'application/octet-stream', 64),
            size: sizeBytes,
            dataBase64,
            senderName: sanitizeSafeLabel(msg.senderName, 'Connected Device', 32),
            sentAt: Date.now(),
          };
          broadcastToRoom(
            currentRoomId,
            {
              type: 'file:received',
              file: payload,
              senderId: msg.senderId,
            },
            ws
          );
        } else if (msg.type === 'screen:frame') {
          if (REQUIRE_PAIRING_AUTH || msg.sessionToken) {
            const dev = verifyDeviceToken(msg.sessionToken, currentRoomId);
            if (!dev || !dev.scopes.includes('screen')) {
              ws.send(JSON.stringify({ type: 'auth:denied', action: 'screen:frame' }));
              return;
            }
          }
          if (msg.frameDataUrl && !isSafeScreenDataUrl(msg.frameDataUrl)) {
            return;
          }
          room.desktop.screenFrameDataUrl = msg.frameDataUrl || null;
          room.desktop.isScreenSharing = Boolean(msg.isScreenSharing && msg.frameDataUrl);
          broadcastToRoom(
            currentRoomId,
            {
              type: 'screen:frame',
              frameDataUrl: room.desktop.screenFrameDataUrl,
              isScreenSharing: room.desktop.isScreenSharing,
            },
            ws
          );
        }
      } catch {
        // Ignore malformed packets
      }
    });

    ws.on('close', () => {
      const set = roomSockets.get(currentRoomId);
      if (set) {
        set.delete(ws);
        const room = getOrCreateRoom(currentRoomId);
        room.connectedClients = set.size;
        broadcastToRoom(currentRoomId, {
          type: 'room:presence',
          connectedClients: room.connectedClients,
        });
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    const ice = getIceServersResponse();
    console.log(
      `CYBERLINK bridge listening on http://0.0.0.0:${PORT} (LAN bridge: ${
        ALLOW_LAN_BRIDGE ? 'enabled' : 'disabled'
      }, CORS: ${CORS_ALLOWED_ORIGINS.length > 0 ? 'allowlist' : 'same-origin'}, ICE: ${ice.mode})`
    );
  });

  const shutdown = () => {
    for (const sock of tcpPool.values()) {
      sock.destroy();
    }
    tcpPool.clear();
    try {
      udpClient.close();
    } catch {
      // Already closed
    }
    wss.close();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer();
