import express from 'express';
import { createServer as createHttpServer, type Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { isId } from './shared/protocol.ts';
import {
  DEFAULT_TURN_TTL_SECONDS,
  buildIceServersConfig,
  isOriginAllowed,
  parseBooleanEnv,
  parseCorsOrigins,
} from './src/utils/networkConfig.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_RELAY_FRAME_BYTES = 64 * 1024;
const MAX_HOSTS = 500;
const MAX_CLIENTS_PER_HOST = 8;
const WS_CONN_RATE_LIMIT = 30;
const WS_CONN_RATE_WINDOW_MS = 60_000;
const WS_MSG_RATE_LIMIT = 200;
const WS_MSG_RATE_WINDOW_MS = 1_000;
const WS_IDLE_TIMEOUT_MS = 30_000;
const WS_PING_INTERVAL_MS = 15_000;

interface HostEntry {
  hostId: string;
  keyHash: Buffer;
  ws: WebSocket;
  clients: Map<string, WebSocket>;
}

interface RelayServerOptions {
  attachVite?: boolean;
  serveDist?: boolean;
  idleTimeoutMs?: number;
  pingIntervalMs?: number;
}

export interface RelayServerInstance {
  app: express.Express;
  httpServer: HttpServer;
  wss: WebSocketServer;
  close: () => Promise<void>;
}

function sha256Buf(input: string): Buffer {
  return crypto.createHash('sha256').update(input, 'utf8').digest();
}

function safeJsonSend(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function createRelayServer(options: RelayServerOptions = {}): RelayServerInstance {
  if (process.env.ALLOW_LAN_BRIDGE !== undefined) {
    const deprecated = parseBooleanEnv(process.env.ALLOW_LAN_BRIDGE, false);
    console.warn(
      `[DEPRECATION] ALLOW_LAN_BRIDGE (${deprecated}) is removed in CyberLink v2; LAN connections go directly to the host on port 47800.`
    );
  }

  const corsAllowedOrigins = parseCorsOrigins(process.env.CORS_ORIGIN);
  const idleTimeoutMs = options.idleTimeoutMs ?? WS_IDLE_TIMEOUT_MS;
  const pingIntervalMs = options.pingIntervalMs ?? WS_PING_INTERVAL_MS;

  const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();
  function checkRateLimit(key: string, limit: number, windowMs: number): boolean {
    const now = Date.now();
    const entry = rateLimitBuckets.get(key);
    if (!entry || now >= entry.resetAt) {
      rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
      if (rateLimitBuckets.size > 2000) {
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

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const requestOrigin = req.headers.origin;
    if (requestOrigin) {
      if (isOriginAllowed(requestOrigin, req.headers.host, corsAllowedOrigins)) {
        res.setHeader('Access-Control-Allow-Origin', requestOrigin);
        res.setHeader('Vary', 'Origin');
      } else if (req.path.startsWith('/api/')) {
        res.status(403).json({ error: 'Cross-origin request blocked by CORS policy.' });
        return;
      }
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  const hosts = new Map<string, HostEntry>();

  app.get('/api/health', (_req, res) => {
    const ice = buildIceServersConfig(process.env);
    let totalClients = 0;
    for (const h of hosts.values()) totalClients += h.clients.size;
    res.json({
      status: 'ok',
      protocol: 'cyberlink-relay-v1',
      corsMode: corsAllowedOrigins.length > 0 ? 'allowlist' : 'same-origin',
      iceMode: ice.mode,
      turnEnabled: ice.turnEnabled,
      turnTtlSeconds: ice.ttlSeconds ?? (Number(process.env.TURN_TTL_SECONDS) || DEFAULT_TURN_TTL_SECONDS),
      onlineHosts: hosts.size,
      totalRelayClients: totalClients,
      appUrl: process.env.APP_URL || `http://localhost:${Number(process.env.PORT) || 3000}`,
    });
  });

  app.get('/api/ice', (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`ice:${clientIp}`, 60, 60_000)) {
      res.status(429).json({ error: 'Rate limit exceeded.' });
      return;
    }
    res.json(buildIceServersConfig(process.env));
  });

  const httpServer = createHttpServer(app);
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/relay',
    maxPayload: MAX_RELAY_FRAME_BYTES,
    verifyClient: (info, done) => {
      const origin = info.origin || info.req.headers.origin;
      if (!isOriginAllowed(origin, info.req.headers.host, corsAllowedOrigins)) {
        done(false, 403, 'Origin not allowed');
        return;
      }
      const ip = info.req.socket.remoteAddress || 'unknown';
      if (!checkRateLimit(`ws-conn:${ip}`, WS_CONN_RATE_LIMIT, WS_CONN_RATE_WINDOW_MS)) {
        done(false, 429, 'Connection rate limit exceeded');
        return;
      }
      done(true);
    },
  });

  const lastActivity = new WeakMap<WebSocket, number>();
  const pingInterval = setInterval(() => {
    const now = Date.now();
    for (const client of wss.clients) {
      const last = lastActivity.get(client) ?? now;
      if (now - last > idleTimeoutMs) {
        client.terminate();
        continue;
      }
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.ping();
        } catch {
          // ignore
        }
      }
    }
  }, pingIntervalMs);
  pingInterval.unref();

  wss.on('connection', (ws: WebSocket) => {
    lastActivity.set(ws, Date.now());
    ws.on('error', () => {
      // Prevent unhandled error event on oversized/malformed frames
    });

    let role: 'unregistered' | 'host' | 'client' = 'unregistered';
    let hostEntry: HostEntry | null = null;
    let clientConnId: string | null = null;
    let clientHostId: string | null = null;
    let msgCount = 0;
    let msgWindowStart = Date.now();

    ws.on('pong', () => {
      lastActivity.set(ws, Date.now());
    });

    ws.on('message', (raw: RawData, isBinary: boolean) => {
      lastActivity.set(ws, Date.now());

      const now = Date.now();
      if (now - msgWindowStart >= WS_MSG_RATE_WINDOW_MS) {
        msgWindowStart = now;
        msgCount = 0;
      }
      msgCount += 1;
      if (msgCount > WS_MSG_RATE_LIMIT) {
        safeJsonSend(ws, { t: 'relay.error', reason: 'rate_limit' });
        ws.close(1008, 'Message rate limit exceeded');
        return;
      }

      if (isBinary) {
        ws.close(1003, 'Binary frames not supported on relay');
        return;
      }

      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      if (Buffer.byteLength(text, 'utf8') > MAX_RELAY_FRAME_BYTES) {
        ws.close(1009, 'Frame too large');
        return;
      }

      let msg: Record<string, unknown>;
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object') return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      if (role === 'unregistered') {
        if (msg.t === 'relay.host') {
          const hostId = msg.hostId;
          const hostKey = msg.hostKey;
          if (!isId(hostId) || typeof hostKey !== 'string' || hostKey.length < 16 || hostKey.length > 512) {
            safeJsonSend(ws, { t: 'relay.error', reason: 'invalid_host_registration' });
            ws.close(1008, 'Invalid host registration');
            return;
          }

          const keyHash = sha256Buf(hostKey);
          const existing = hosts.get(hostId);
          if (existing) {
            if (!crypto.timingSafeEqual(existing.keyHash, keyHash)) {
              safeJsonSend(ws, { t: 'relay.error', reason: 'host_key_mismatch' });
              ws.close(1008, 'Host key mismatch');
              return;
            }
            const oldWs = existing.ws;
            // Cleanly close and clear stale clients tied to the old host socket
            // so orphaned clients never hang waiting on dead connIds.
            for (const clientWs of existing.clients.values()) {
              if (clientWs.readyState === WebSocket.OPEN) {
                try { clientWs.close(1001, 'Host reconnected'); } catch { /* ignore */ }
              }
            }
            existing.clients.clear();
            existing.ws = ws;
            role = 'host';
            hostEntry = existing;
            if (oldWs !== ws && oldWs.readyState === WebSocket.OPEN) {
              oldWs.close(1000, 'Replaced by reconnected host');
            }
            return;
          }

          if (hosts.size >= MAX_HOSTS) {
            safeJsonSend(ws, { t: 'relay.error', reason: 'relay_full' });
            ws.close(1013, 'Relay host capacity reached');
            return;
          }

          const entry: HostEntry = {
            hostId,
            keyHash,
            ws,
            clients: new Map(),
          };
          hosts.set(hostId, entry);
          role = 'host';
          hostEntry = entry;
          return;
        }

        if (msg.t === 'relay.client') {
          const hostId = msg.hostId;
          if (!isId(hostId)) {
            safeJsonSend(ws, { t: 'relay.error', reason: 'invalid_host_id' });
            ws.close(1008, 'Invalid hostId');
            return;
          }
          const target = hosts.get(hostId);
          if (!target || target.ws.readyState !== WebSocket.OPEN) {
            safeJsonSend(ws, { t: 'relay.error', reason: 'host_offline' });
            ws.close(1008, 'Host offline');
            return;
          }
          if (target.clients.size >= MAX_CLIENTS_PER_HOST) {
            safeJsonSend(ws, { t: 'relay.error', reason: 'too_many_clients' });
            ws.close(1013, 'Too many clients for host');
            return;
          }

          const connId = crypto.randomBytes(12).toString('base64url');
          target.clients.set(connId, ws);
          role = 'client';
          clientConnId = connId;
          clientHostId = hostId;
          safeJsonSend(target.ws, { t: 'relay.open', connId });
          return;
        }

        ws.close(1008, 'Must register as relay.host or relay.client');
        return;
      }

      if (role === 'host' && hostEntry) {
        if (msg.t === 'relay.msg' && typeof msg.connId === 'string' && 'm' in msg) {
          const targetClient = hostEntry.clients.get(msg.connId);
          if (targetClient) {
            safeJsonSend(targetClient, msg.m);
          }
          return;
        }
        if (msg.t === 'relay.close' && typeof msg.connId === 'string') {
          const targetClient = hostEntry.clients.get(msg.connId);
          hostEntry.clients.delete(msg.connId);
          if (targetClient && targetClient.readyState === WebSocket.OPEN) {
            targetClient.close(1000, 'Closed by host');
          }
          return;
        }
        return;
      }

      if (role === 'client' && clientHostId && clientConnId) {
        const targetHost = hosts.get(clientHostId);
        if (!targetHost || targetHost.ws.readyState !== WebSocket.OPEN) {
          ws.close(1001, 'Host disconnected');
          return;
        }
        if (msg.t === 'relay.close' && msg.connId === clientConnId) {
          targetHost.clients.delete(clientConnId);
          safeJsonSend(targetHost.ws, { t: 'relay.close', connId: clientConnId });
          ws.close(1000, 'Closed by client');
          return;
        }
        safeJsonSend(targetHost.ws, { t: 'relay.msg', connId: clientConnId, m: msg });
      }
    });

    ws.on('close', () => {
      if (role === 'host' && hostEntry) {
        if (hostEntry.ws === ws) {
          hosts.delete(hostEntry.hostId);
          for (const clientWs of hostEntry.clients.values()) {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.close(1001, 'Host disconnected');
            }
          }
          hostEntry.clients.clear();
        }
      } else if (role === 'client' && clientHostId && clientConnId) {
        const targetHost = hosts.get(clientHostId);
        if (targetHost && targetHost.clients.has(clientConnId)) {
          targetHost.clients.delete(clientConnId);
          safeJsonSend(targetHost.ws, { t: 'relay.close', connId: clientConnId });
        }
      }
    });
  });

  if (options.serveDist !== false && process.env.NODE_ENV === 'production') {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const close = () =>
    new Promise<void>((resolve) => {
      clearInterval(pingInterval);
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore
        }
      }
      wss.close(() => {
        httpServer.close(() => resolve());
      });
    });

  return { app, httpServer, wss, close };
}

async function startMain() {
  const srv = createRelayServer();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    srv.app.use(vite.middlewares);
  }

  const PORT = Number(process.env.PORT) || 3000;
  srv.httpServer.listen(PORT, '0.0.0.0', () => {
    const ice = buildIceServersConfig(process.env);
    console.log(
      `CYBERLINK relay listening on http://0.0.0.0:${PORT} (ICE: ${ice.mode}, TURN: ${ice.turnEnabled})`
    );
  });

  const shutdown = () => {
    void srv.close().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  void startMain();
}
