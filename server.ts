import express from 'express';
import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import os from 'os';
import dgram from 'dgram';
import net from 'net';
import { fileURLToPath } from 'url';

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

const ALLOW_LAN_BRIDGE = process.env.ALLOW_LAN_BRIDGE !== 'false';
const ALLOWED_PROTOCOL_PORTS = new Set([1978, 1979, 1980, 2008]);
const MAX_ROOMS = 200;
const MAX_TCP_SOCKETS = 20;
const MAX_PAYLOAD_BYTES = 4096;
const ROOM_ID_REGEX = /^[A-Z0-9._:-]{1,64}$/;
const SAFE_IMAGE_DATA_URL_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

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
        'NIGHTCITY OS v9.4.2 [WIFI MOUSE SERVER v6.0.8 PROTOCOL]',
        'CHANNELS: UDP:2008 (DISC) | UDP:1980 (PTR) | TCP:1978 (CMD) | HTTP:1979 (RDP)',
        'HANDSHAKE BANNER: system windows 10.0',
        'root@nightcity-deck:~# ',
      ],
      editorContent:
        'CYBERDECK 2077 // NEURAL BUFFER\n================================\n1. UDP 1980 Fast Pointer: m <dx> <dy>\n2. TCP 1978 Control: mos  1c | key [R] <KEY> d/u | utf8text\n3. HTTP 1979 Live Stream: /api/screen/stream\n',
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
    const configuredOrigin = process.env.CORS_ORIGIN?.trim();
    if (configuredOrigin) {
      const requestOrigin = req.headers.origin;
      const allowedOrigins = configuredOrigin.split(',').map((o) => o.trim());
      if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
        res.setHeader('Access-Control-Allow-Origin', requestOrigin);
        res.setHeader('Vary', 'Origin');
      }
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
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
    res.json({
      status: 'ok',
      protocol: 'wifimouse-v6.0.8-compatible',
      lanBridgeEnabled: ALLOW_LAN_BRIDGE,
      ports: { udpDiscovery: 2008, udpPointer: 1980, tcpControl: 1978, httpStream: 1979 },
      activeRooms: rooms.size,
      appUrl: process.env.APP_URL || `http://localhost:${Number(process.env.PORT) || 3000}`,
    });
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
    const targetSubnet = req.body?.broadcastIp || '255.255.255.255';
    sendRawUdp(targetSubnet, 2008, 'mouse server search');
    sendRawUdp('224.3.2.1', 2008, 'mouse server search');
    const lanIps = Array.from(new Set(getLocalLanIps()));
    res.json({
      sentPacket: 'mouse server search',
      multicastGroup: '224.3.2.1:2008',
      discoveredServers: [
        {
          ip: '192.168.0.2',
          hostname: 'DESKTOP-MK',
          rawBanner: 'BC  2DESKTOP-MK',
          osBanner: 'system windows 10.0',
          ports: { tcp: 1978, udpPointer: 1980, udpDiscovery: 2008, httpStream: 1979 },
        },
        ...lanIps
          .filter((ip) => ip !== '192.168.0.2')
          .slice(0, 2)
          .map((ip, idx) => ({
            ip,
            hostname: `CYBER-RIG-0${idx + 2}`,
            rawBanner: `BC  2CYBER-RIG-0${idx + 2}`,
            osBanner: 'system windows 10.0',
            ports: { tcp: 1978, udpPointer: 1980, udpDiscovery: 2008, httpStream: 1979 },
          })),
      ],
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
          const targetIp = msg.targetIp || '192.168.0.2';
          const port = Number(msg.port) || 1978;
          const transport = msg.transport || 'TCP';
          const rawPayload = String(msg.rawPayload || '');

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
        } else if (msg.type === 'screen:frame') {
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
    console.log(
      `CYBERDECK 2077 bridge listening on http://0.0.0.0:${PORT} (LAN bridge: ${ALLOW_LAN_BRIDGE ? 'enabled' : 'disabled'})`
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
