import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  FILE_CHUNK_BYTES,
  PROTOCOL_VERSION,
  type ClientSignal,
  type CtrlClientMsg,
  type CtrlHostMsg,
  type GamepadSnapshot,
  type HostSignal,
  type MediaAction,
  type MouseButton,
  type Permission,
  type PowerAction,
  type ShortcutId,
  type SignalBody,
  type StreamProfileId,
  encodeAbsMove,
  encodeGamepad,
  encodeRelMove,
} from '../../shared/protocol.ts';
import {
  SecureSignalChannel,
  clientAuthProof,
  deriveSessionKey,
  newNonce,
  unb64u,
  verifyHostAuthProof,
} from '../../shared/secureChannel.ts';
import { AdaptiveQualityController } from './adaptiveQuality.ts';
import { probeHostEndpoint } from './discovery.ts';
import { saveHost } from './hostStore.ts';
import { discoverHostById } from './lanDiscovery.ts';
import type { WebSocketConstructor, WebSocketLike } from './pairing.ts';
import type {
  ICyberLinkSession,
  LiveStats,
  SavedHost,
  SessionError,
  SessionErrorCode,
  SessionEvents,
  SessionOptions,
  SessionState,
  TransportPath,
} from './types.ts';

const DIRECT_CONNECT_TIMEOUT_MS = 3_000;
const ICE_FETCH_TIMEOUT_MS = 2_500;
const ICE_DISCONNECT_RESTART_MS = 2_000;
const STATS_INTERVAL_MS = 1_000;
const PING_INTERVAL_MS = 2_000;
const WATCHDOG_INTERVAL_MS = 1_000;
const HEARTBEAT_TIMEOUT_MS = 6_000;
const DEGRADED_RECOVERY_GRACE_MS = 3_500;
const HANDSHAKE_TIMEOUT_MS = 12_000;
const GAMEPAD_KEEPALIVE_MS = 100;
const MOVE_IMMEDIATE_MS = 4;
const MOVE_COALESCE_MS = 4;
const FAST_BACKOFF_CAP_MS = 8_000;
const IMMORTAL_POLL_MS = 12_000;
const BASE_BACKOFF_MS = 500;
const FILE_BUFFER_HIGH_WATER = 64 * 1024;
const FILE_BUFFER_LOW_THRESHOLD = 16 * 1024;
const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

export interface SessionDeps {
  WebSocketImpl?: WebSocketConstructor;
  RTCPeerConnectionFactory?: (config: RTCConfiguration) => RTCPeerConnection;
  fetchImpl?: typeof fetch;
  requestAnimationFrameImpl?: (cb: () => void) => number;
  cancelAnimationFrameImpl?: (id: number) => void;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  watchdogIntervalMs?: number;
  degradedGraceMs?: number;
  handshakeTimeoutMs?: number;
  directTimeoutMs?: number;
  discoverHostByIdImpl?: (hostId: string, timeoutMs?: number) => Promise<{ url: string } | null>;
}

type ListenerMap = {
  [K in keyof SessionEvents]: Set<(payload: SessionEvents[K]) => void>;
};

function rawToString(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
  return String(data);
}

function httpOriginFromWsUrl(wsUrl: string): string | null {
  try {
    const u = new URL(wsUrl);
    const proto = u.protocol === 'wss:' ? 'https:' : u.protocol === 'ws:' ? 'http:' : null;
    if (!proto) return null;
    return `${proto}//${u.host}`;
  } catch {
    return null;
  }
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export class CyberLinkSession implements ICyberLinkSession {
  readonly host: SavedHost;
  private readonly options: SessionOptions;
  private readonly deps: SessionDeps;

  private _state: SessionState = 'idle';
  private _path: TransportPath | null = null;
  private readonly listeners: ListenerMap = {
    state: new Set(),
    error: new Set(),
    stream: new Set(),
    hello: new Set(),
    telemetry: new Set(),
    clipboard: new Set(),
    monitor: new Set(),
    profile: new Set(),
    stats: new Set(),
    denied: new Set(),
    hostUrlUpdated: new Set(),
    fileProgress: new Set(),
  };

  private ws: WebSocketLike | null = null;
  private pc: RTCPeerConnection | null = null;
  private inputDc: RTCDataChannel | null = null;
  private ctrlDc: RTCDataChannel | null = null;
  private fileDc: RTCDataChannel | null = null;

  private signalChannel: SecureSignalChannel | null = null;
  private deviceSecretBytes: Uint8Array;
  private currentNc: string | null = null;
  private currentNh: string | null = null;
  private perms: Set<Permission> | null = null;

  private pendingIceCandidates: (RTCIceCandidateInit | null)[] = [];
  private remoteDescriptionSet = false;

  private userDisconnected = false;
  private terminalError = false;
  private _reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private iceDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private signalPingTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private connectEpoch = 0;
  private stateEnteredAt = 0;
  private lastSignalPongAt = 0;
  private lastCtrlPongAt = 0;
  private degradedSinceAt = 0;
  private iceRestartSentForDegrade = false;
  private lanUpgradeInFlight = false;
  private pendingDiscoveredUrl: string | null = null;
  private replacedKickTimestamps: number[] = [];

  // Input coalescing
  private pendingRelDx = 0;
  private pendingRelDy = 0;
  private pendingAbs: { nx: number; ny: number } | null = null;
  private moveCoalesceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMoveSentAt = 0;

  private lastGamepad: GamepadSnapshot | null = null;
  private lastGamepadSentAt = 0;

  // Stats & RTT
  private lastStats: LiveStats | null = null;
  private lastInputRttMs: number | null = null;
  private lastHostStats: {
    encoderImpl: string | null;
    powerEfficientEncoder: boolean | null;
    encodeMs: number | null;
    qualityLimitationReason: string | null;
    fps: number | null;
  } | null = null;
  private statsInFlight = false;
  private prevBytesReceived = 0;
  private prevStatsTimestamp = 0;
  private prevPacketsReceived = 0;
  private prevPacketsLost = 0;

  // Pending file acks
  private pendingFileAcks = new Map<string, { resolve: () => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  // Online / app resume / network change listeners
  private removeOnlineListener: (() => void) | null = null;
  private removeOfflineListener: (() => void) | null = null;
  private removeConnectionListener: (() => void) | null = null;
  private removeVisibilityListener: (() => void) | null = null;
  private removeAppListener: (() => void) | null = null;

  // Adaptive quality controller (active when profile === 'auto')
  private adaptiveQuality: AdaptiveQualityController | null = null;
  private adaptiveEnabled = false;

  constructor(host: SavedHost, options: SessionOptions, deps: SessionDeps = {}) {
    this.host = host;
    this.options = options;
    this.deps = deps;
    this.deviceSecretBytes = unb64u(host.deviceSecret);
    if (options.profile === 'auto') {
      this.adaptiveQuality = new AdaptiveQualityController({
        initialProfile: 'balanced',
        allowOverdrive: Boolean(options.maxHeight && options.maxHeight >= 1440),
      });
      this.adaptiveEnabled = true;
    }
  }

  get state(): SessionState {
    return this._state;
  }

  get path(): TransportPath | null {
    return this._path;
  }

  get reconnectAttempt(): number {
    return this._reconnectAttempts;
  }

  on<K extends keyof SessionEvents>(ev: K, fn: (payload: SessionEvents[K]) => void): () => void {
    const set = this.listeners[ev] as Set<(payload: SessionEvents[K]) => void>;
    set.add(fn);
    return () => {
      set.delete(fn);
    };
  }

  private emit<K extends keyof SessionEvents>(ev: K, payload: SessionEvents[K]): void {
    const set = this.listeners[ev] as Set<(payload: SessionEvents[K]) => void>;
    for (const fn of set) {
      try {
        fn(payload);
      } catch {
        // Isolate listener errors
      }
    }
  }

  private setState(next: SessionState): void {
    if (this._state === next) return;
    this._state = next;
    this.stateEnteredAt = nowMs();
    if (next === 'streaming') {
      this.degradedSinceAt = 0;
      this.iceRestartSentForDegrade = false;
      this._reconnectAttempts = 0;
    }
    this.emit('state', next);
  }

  private failTerminal(code: SessionErrorCode, message: string): void {
    this.terminalError = true;
    const err: SessionError = { code, message };
    this.teardownTransport();
    this.unregisterNetworkListeners();
    this.emit('error', err);
    this.setState(code === 'host-ended' ? 'ended' : 'failed');
  }

  connect(): void {
    if (this._state !== 'idle' && this._state !== 'failed' && this._state !== 'ended') {
      return;
    }
    this.userDisconnected = false;
    this.terminalError = false;
    this._reconnectAttempts = 0;
    this.registerNetworkListeners();
    void this.startAttempt();
  }

  retryNow(): void {
    if (this.userDisconnected || this.terminalError) return;
    if (this._state === 'streaming') return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this._reconnectAttempts = 0;
    void this.startAttempt();
  }

  disconnect(reason?: string): void {
    this.userDisconnected = true;
    this.connectEpoch += 1;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.releaseAll();
    if (this.signalChannel && this.ws && this.ws.readyState === 1) {
      try {
        this.sendSealed({ k: 'bye', reason });
      } catch {
        // ignore
      }
    }
    this.teardownTransport();
    this.unregisterNetworkListeners();
    this.setState('ended');
  }

  getLastStats(): LiveStats | null {
    return this.lastStats;
  }

  // ───────────────────────── Connection & Auth ─────────────────────────

  private async startAttempt(): Promise<void> {
    const epoch = ++this.connectEpoch;
    this.teardownTransport();
    this.setState(this._reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    const WsImpl =
      this.deps.WebSocketImpl ??
      (typeof globalThis.WebSocket !== 'undefined'
        ? (globalThis.WebSocket as unknown as WebSocketConstructor)
        : undefined);
    if (!WsImpl) {
      this.failTerminal('protocol', 'WebSocket implementation unavailable');
      return;
    }

    const directTimeout = this.deps.directTimeoutMs ?? DIRECT_CONNECT_TIMEOUT_MS;
    let ws: WebSocketLike | null = null;
    let activeUrl = this.host.url;
    let activePath: TransportPath = 'direct';
    this.pendingDiscoveredUrl = null;

    try {
      ws = await this.openSocket(WsImpl, this.host.url, directTimeout);
    } catch {
      if (this.userDisconnected || epoch !== this.connectEpoch) return;

      // DHCP IP healing: probe local LAN via UDP discovery before falling back to relay.
      // SECURITY: Do NOT persist discovered URL until mutual HMAC auth succeeds (auth.ok)!
      const discoverFn = this.deps.discoverHostByIdImpl ?? discoverHostById;
      try {
        const found = await discoverFn(this.host.hostId, 450);
        if (this.userDisconnected || epoch !== this.connectEpoch) return;
        if (found && found.url && found.url !== this.host.url) {
          try {
            ws = await this.openSocket(WsImpl, found.url, directTimeout);
            activeUrl = found.url;
            activePath = 'direct';
            this.pendingDiscoveredUrl = found.url;
          } catch {
            ws = null;
          }
        }
      } catch {
        // ignore discovery error
      }

      if (!ws) {
        if (this.userDisconnected || epoch !== this.connectEpoch) return;
        const allowRelay = this.options.allowRelay !== false;
        if (allowRelay && this.host.relayUrl) {
          try {
            ws = await this.openSocket(WsImpl, this.host.relayUrl, directTimeout * 2);
            activeUrl = this.host.relayUrl;
            activePath = 'relay';
          } catch {
            ws = null;
          }
        }
      }
    }

    if (this.userDisconnected || epoch !== this.connectEpoch) {
      try { ws?.close(); } catch { /* ignore */ }
      return;
    }

    if (!ws) {
      this.scheduleReconnect('Unable to reach host via direct or relay signaling');
      return;
    }

    this.ws = ws;
    this._path = activePath;
    const tNow = nowMs();
    this.lastSignalPongAt = tNow;
    this.lastCtrlPongAt = tNow;

    if (activePath === 'relay') {
      ws.send(JSON.stringify({ t: 'relay.client', hostId: this.host.hostId }));
    }

    this.attachSocketHandlers(ws, activeUrl, epoch);
    this.startSignalHeartbeat(ws, epoch);
    this.startWatchdog(epoch);
    this.beginAuth(ws);
  }

  private startSignalHeartbeat(ws: WebSocketLike, epoch: number): void {
    if (this.signalPingTimer) clearInterval(this.signalPingTimer);
    const interval = this.deps.heartbeatIntervalMs ?? PING_INTERVAL_MS;
    this.signalPingTimer = setInterval(() => {
      if (this.userDisconnected || epoch !== this.connectEpoch || this.ws !== ws) return;
      if (ws.readyState === 1) {
        try {
          ws.send(JSON.stringify({ t: 'ping', ts: nowMs() } satisfies ClientSignal));
        } catch {
          // ignore; watchdog will catch dead socket
        }
      }
    }, interval);
  }

  private startWatchdog(epoch: number): void {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    const interval = this.deps.watchdogIntervalMs ?? WATCHDOG_INTERVAL_MS;
    const hbTimeout = this.deps.heartbeatTimeoutMs ?? HEARTBEAT_TIMEOUT_MS;
    const graceMs = this.deps.degradedGraceMs ?? DEGRADED_RECOVERY_GRACE_MS;
    const hsTimeout = this.deps.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS;

    this.watchdogTimer = setInterval(() => {
      if (this.userDisconnected || this.terminalError || epoch !== this.connectEpoch) return;
      const now = nowMs();
      const st = this._state;

      // Handshake stuck guard (exclude awaiting-approval which waits for owner)
      if (st === 'connecting' || st === 'authenticating' || st === 'negotiating') {
        if (this.stateEnteredAt > 0 && now - this.stateEnteredAt > hsTimeout) {
          this.scheduleReconnect(`Handshake timed out in state ${st}`);
        }
        return;
      }

      if (st !== 'streaming' && st !== 'degraded') return;

      const signalDead = now - this.lastSignalPongAt > hbTimeout;
      const ctrlOpen = this.ctrlDc !== null && this.ctrlDc.readyState === 'open';
      const ctrlDead = ctrlOpen && now - this.lastCtrlPongAt > hbTimeout;
      const iceDisconnected = this.pc?.iceConnectionState === 'disconnected';

      if (!signalDead && !ctrlDead && !iceDisconnected) {
        if (st === 'degraded') {
          this.setState('streaming');
        }
        return;
      }

      if (st === 'streaming') {
        this.releaseAll();
        this.degradedSinceAt = now;
        this.iceRestartSentForDegrade = false;
        this.setState('degraded');
      }

      // If signaling WS is dead (half-open Wi-Fi drop!), do not wait on ICE restart into a zombie socket!
      if (signalDead) {
        this.scheduleReconnect('Signaling heartbeat lost (half-open socket)');
        return;
      }

      // Signaling WS is alive: try one ICE restart before rebuilding transport
      if (!this.iceRestartSentForDegrade) {
        this.iceRestartSentForDegrade = true;
        this.sendSealed({ k: 'restart' });
        return;
      }

      if (now - this.degradedSinceAt > graceMs) {
        this.scheduleReconnect('Transport degraded beyond recovery grace window');
      }
    }, interval);
  }

  private openSocket(WsImpl: WebSocketConstructor, url: string, timeoutMs: number): Promise<WebSocketLike> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WebSocketLike;
      try {
        ws = new WsImpl(url);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        try { ws.close(); } catch { /* ignore */ }
        reject(new Error(`Timeout connecting to ${url}`));
      }, timeoutMs);

      const onOpen = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(ws);
      };

      const onFail = () => {
        if (settled) return;
        settled = true;
        cleanup();
        try { ws.close(); } catch { /* ignore */ }
        reject(new Error(`Failed connecting to ${url}`));
      };

      const cleanup = () => {
        clearTimeout(timer);
        ws.removeEventListener('open', onOpen);
        ws.removeEventListener('error', onFail);
        ws.removeEventListener('close', onFail);
      };

      ws.addEventListener('open', onOpen);
      ws.addEventListener('error', onFail);
      ws.addEventListener('close', onFail);
    });
  }

  private beginAuth(ws: WebSocketLike): void {
    this.setState('authenticating');
    this.currentNc = newNonce();
    this.currentNh = null;
    this.signalChannel = null;
    const hello: ClientSignal = {
      t: 'auth.hello',
      v: PROTOCOL_VERSION,
      deviceId: this.host.deviceId,
      nc: this.currentNc,
    };
    ws.send(JSON.stringify(hello));
  }

  private attachSocketHandlers(ws: WebSocketLike, signalingUrl: string, epoch: number): void {
    const onMessage = (ev: { data: unknown }) => {
      if (this.userDisconnected || epoch !== this.connectEpoch || this.ws !== ws) return;
      let msg: HostSignal;
      try {
        msg = JSON.parse(rawToString(ev.data)) as HostSignal;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      void this.handleHostSignal(msg, ws, signalingUrl, epoch);
    };

    const onClose = () => {
      if (this.userDisconnected || this.terminalError || epoch !== this.connectEpoch || this.ws !== ws) return;
      this.scheduleReconnect('Signaling connection lost');
    };

    const onError = () => {
      // close event follows error
    };

    ws.addEventListener('message', onMessage);
    ws.addEventListener('close', onClose);
    ws.addEventListener('error', onError);
  }

  private async handleHostSignal(
    msg: HostSignal,
    ws: WebSocketLike,
    signalingUrl: string,
    epoch: number
  ): Promise<void> {
    this.lastSignalPongAt = nowMs();

    if (msg.t === 'pong') {
      if (this._state === 'degraded' && this.pc?.iceConnectionState === 'connected') {
        this.setState('streaming');
      }
      return;
    }

    if (msg.t === 'session.end') {
      if (msg.reason === 'replaced-by-reconnect') {
        const now = nowMs();
        this.replacedKickTimestamps = this.replacedKickTimestamps.filter((t) => now - t < 15_000);
        this.replacedKickTimestamps.push(now);
        if (this.replacedKickTimestamps.length >= 3) {
          this.failTerminal('host-ended', 'Session opened on another device sharing this ID');
          return;
        }
        this.scheduleReconnect('Session replaced by a newer connection');
        return;
      }
      this.failTerminal('host-ended', msg.reason || 'Host ended the session');
      return;
    }

    if (msg.t === 'auth.challenge') {
      if (!this.currentNc || msg.hostId !== this.host.hostId) {
        this.failTerminal('auth-failed', 'Host identity mismatch during challenge');
        return;
      }
      this.currentNh = msg.nh;
      const mac = clientAuthProof(
        this.deviceSecretBytes,
        this.host.deviceId,
        this.host.hostId,
        this.currentNc,
        msg.nh
      );
      const proof: ClientSignal = { t: 'auth.proof', mac };
      ws.send(JSON.stringify(proof));
      return;
    }

    if (msg.t === 'auth.pending') {
      this.setState('awaiting-approval');
      return;
    }

    if (msg.t === 'auth.fail') {
      const r = msg.reason || 'Authentication failed';
      if (r === 'revoked' || r === 'unknown-device') {
        this.failTerminal('revoked', r);
      } else if (r === 'denied' || r === 'owner-denied') {
        this.failTerminal('denied', r);
      } else {
        this.failTerminal('auth-failed', r);
      }
      return;
    }

    if (msg.t === 'auth.ok') {
      if (!this.currentNc || !this.currentNh) {
        this.failTerminal('protocol', 'Unexpected auth.ok before challenge');
        return;
      }
      const validHost = verifyHostAuthProof(
        this.deviceSecretBytes,
        msg.mac,
        this.host.deviceId,
        this.host.hostId,
        this.currentNc,
        this.currentNh
      );
      if (!validHost) {
        this.pendingDiscoveredUrl = null;
        this.failTerminal('auth-failed', 'Host authentication proof invalid (possible MITM)');
        return;
      }

      // Now that mutual HMAC proof is verified, safely persist any DHCP-discovered LAN URL
      if (this.pendingDiscoveredUrl && this.pendingDiscoveredUrl !== this.host.url) {
        const verifiedUrl = this.pendingDiscoveredUrl;
        this.pendingDiscoveredUrl = null;
        this.host.url = verifiedUrl;
        void saveHost({ ...this.host }).catch(() => {});
        this.emit('hostUrlUpdated', verifiedUrl);
      }

      const sk = deriveSessionKey(this.deviceSecretBytes, this.currentNc, this.currentNh);
      this.signalChannel = new SecureSignalChannel(sk, 'client');
      this.perms = new Set(msg.perms);
      this._reconnectAttempts = 0;
      this.setState('negotiating');

      await this.startWebRtc(signalingUrl, epoch);
      return;
    }

    if (msg.t === 'sig') {
      if (!this.signalChannel) {
        this.failTerminal('protocol', 'Received sealed signal before auth');
        return;
      }
      const body = this.signalChannel.open(msg);
      if (!body) {
        this.failTerminal('auth-failed', 'Invalid sealed signal MAC or sequence (possible tamper/replay)');
        return;
      }
      await this.handleSealedBody(body, epoch);
    }
  }

  private sendSealed(body: SignalBody): void {
    if (!this.signalChannel || !this.ws || this.ws.readyState !== 1) return;
    const env = this.signalChannel.seal(body);
    this.ws.send(JSON.stringify(env));
  }

  // ───────────────────────── WebRTC & ICE ─────────────────────────

  private async fetchIceServers(signalingUrl: string): Promise<RTCIceServer[]> {
    const fetchFn = this.deps.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined);
    const origin = httpOriginFromWsUrl(signalingUrl);
    if (!fetchFn || !origin) return DEFAULT_ICE_SERVERS;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => controller?.abort(), ICE_FETCH_TIMEOUT_MS);
    try {
      const res = await fetchFn(`${origin}/api/ice`, { signal: controller?.signal });
      if (!res.ok) return DEFAULT_ICE_SERVERS;
      const data = (await res.json()) as { iceServers?: RTCIceServer[] };
      if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
        return data.iceServers;
      }
      return DEFAULT_ICE_SERVERS;
    } catch {
      return DEFAULT_ICE_SERVERS;
    } finally {
      clearTimeout(timer);
    }
  }

  private createPeerConnection(iceServers: RTCIceServer[]): RTCPeerConnection {
    if (this.deps.RTCPeerConnectionFactory) {
      return this.deps.RTCPeerConnectionFactory({ iceServers, iceCandidatePoolSize: 2 });
    }
    if (typeof globalThis.RTCPeerConnection === 'undefined') {
      throw new Error('RTCPeerConnection is not available in this environment');
    }
    return new globalThis.RTCPeerConnection({ iceServers, iceCandidatePoolSize: 2 });
  }

  private async startWebRtc(signalingUrl: string, epoch: number): Promise<void> {
    const iceServers = await this.fetchIceServers(signalingUrl);
    if (this.userDisconnected || epoch !== this.connectEpoch || !this.signalChannel) return;

    let pc: RTCPeerConnection;
    try {
      pc = this.createPeerConnection(iceServers);
    } catch (err) {
      this.failTerminal('webrtc-failed', err instanceof Error ? err.message : String(err));
      return;
    }

    this.pc = pc;
    this.remoteDescriptionSet = false;
    this.pendingIceCandidates = [];

    pc.ontrack = (ev) => {
      if (this.pc !== pc) return;
      this.applyLowLatencyReceiverSettings(pc);
      const stream = ev.streams?.[0];
      if (stream) {
        this.emit('stream', stream);
      }
    };

    pc.ondatachannel = (ev) => {
      if (this.pc !== pc) return;
      this.attachDataChannel(ev.channel);
    };

    pc.onicecandidate = (ev) => {
      if (this.pc !== pc) return;
      this.sendSealed({
        k: 'ice',
        candidate: ev.candidate ? ev.candidate.toJSON() : null,
      });
    };

    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc || this.userDisconnected || this.terminalError) return;
      const st = pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        if (this.iceDisconnectTimer) {
          clearTimeout(this.iceDisconnectTimer);
          this.iceDisconnectTimer = null;
        }
        if (this._state === 'negotiating' || this._state === 'degraded') {
          this.setState('streaming');
        }
      } else if (st === 'disconnected') {
        if (!this.iceDisconnectTimer) {
          this.iceDisconnectTimer = setTimeout(() => {
            this.iceDisconnectTimer = null;
            if (this.pc === pc && pc.iceConnectionState === 'disconnected') {
              this.sendSealed({ k: 'restart' });
            }
          }, ICE_DISCONNECT_RESTART_MS);
        }
      } else if (st === 'failed') {
        if (this.iceDisconnectTimer) {
          clearTimeout(this.iceDisconnectTimer);
          this.iceDisconnectTimer = null;
        }
        this.scheduleReconnect('ICE connection failed');
      }
    };

    this.startStatsLoop(pc);

    this.sendSealed({
      k: 'start',
      profile: this.options.profile,
      audio: this.options.audio,
      monitorId: this.options.monitorId,
      maxWidth: this.options.maxWidth,
      maxHeight: this.options.maxHeight,
    });
  }

  private applyLowLatencyReceiverSettings(pc: RTCPeerConnection): void {
    try {
      for (const receiver of pc.getReceivers()) {
        if ('jitterBufferTarget' in receiver) {
          (receiver as RTCRtpReceiver & { jitterBufferTarget: number | null }).jitterBufferTarget = 0;
        }
        if ('playoutDelayHint' in receiver) {
          (receiver as RTCRtpReceiver & { playoutDelayHint: number }).playoutDelayHint = 0;
        }
      }
    } catch {
      // Ignore unsupported receiver properties
    }
  }

  private preferH264Codec(pc: RTCPeerConnection): void {
    try {
      if (typeof RTCRtpReceiver === 'undefined' || typeof RTCRtpReceiver.getCapabilities !== 'function') {
        return;
      }
      const caps = RTCRtpReceiver.getCapabilities('video');
      if (!caps?.codecs?.length) return;
      const h264 = caps.codecs.filter((c) => c.mimeType.toLowerCase() === 'video/h264');
      if (h264.length === 0) return;
      const rest = caps.codecs.filter((c) => c.mimeType.toLowerCase() !== 'video/h264');
      const ordered = [...h264, ...rest];
      for (const transceiver of pc.getTransceivers()) {
        if (
          transceiver.receiver?.track?.kind === 'video' &&
          typeof transceiver.setCodecPreferences === 'function'
        ) {
          transceiver.setCodecPreferences(ordered);
        }
      }
    } catch {
      // Ignore browsers that restrict setCodecPreferences
    }
  }

  private async handleSealedBody(body: SignalBody, epoch: number): Promise<void> {
    if (body.k === 'bye') {
      this.failTerminal('host-ended', body.reason || 'Host closed session');
      return;
    }

    const pc = this.pc;
    if (!pc || epoch !== this.connectEpoch) return;

    if (body.k === 'offer') {
      await pc.setRemoteDescription({ type: 'offer', sdp: body.sdp });
      this.remoteDescriptionSet = true;
      this.preferH264Codec(pc);
      this.applyLowLatencyReceiverSettings(pc);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.sendSealed({ k: 'answer', sdp: answer.sdp ?? '' });

      while (this.pendingIceCandidates.length > 0) {
        const c = this.pendingIceCandidates.shift()!;
        try {
          await pc.addIceCandidate(c ?? undefined);
        } catch {
          // ignore stale candidates
        }
      }
      return;
    }

    if (body.k === 'ice') {
      const candidate = body.candidate as RTCIceCandidateInit | null;
      if (!this.remoteDescriptionSet) {
        this.pendingIceCandidates.push(candidate);
      } else {
        try {
          await pc.addIceCandidate(candidate ?? undefined);
        } catch {
          // ignore candidate errors
        }
      }
    }
  }

  // ───────────────────────── Data Channels ─────────────────────────

  private attachDataChannel(dc: RTCDataChannel): void {
    if (dc.label === 'input') {
      dc.binaryType = 'arraybuffer';
      this.inputDc = dc;
      return;
    }

    if (dc.label === 'ctrl') {
      this.ctrlDc = dc;
      dc.onopen = () => {
        if (this.ctrlDc !== dc) return;
        this.lastCtrlPongAt = nowMs();
        this.startPingLoop(dc);
        if (this._state === 'negotiating' || this._state === 'degraded') {
          this.setState('streaming');
        }
      };
      dc.onmessage = (ev) => {
        if (this.ctrlDc !== dc) return;
        let msg: CtrlHostMsg;
        try {
          msg = JSON.parse(rawToString(ev.data)) as CtrlHostMsg;
        } catch {
          return;
        }
        this.handleCtrlMessage(msg);
      };
      dc.onclose = () => {
        if (this.ctrlDc === dc && this.pingTimer) {
          clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
      };
      return;
    }

    if (dc.label === 'file') {
      dc.binaryType = 'arraybuffer';
      if ('bufferedAmountLowThreshold' in dc) {
        dc.bufferedAmountLowThreshold = FILE_BUFFER_LOW_THRESHOLD;
      }
      this.fileDc = dc;
    }
  }

  private handleCtrlMessage(msg: CtrlHostMsg): void {
    switch (msg.k) {
      case 'hello':
        this.perms = new Set(msg.perms);
        this.emit('hello', msg);
        if (this._state === 'negotiating' || this._state === 'degraded') {
          this.setState('streaming');
        }
        break;
      case 'telemetry':
        this.emit('telemetry', msg.data);
        break;
      case 'streamStats':
        this.lastHostStats = msg.data;
        break;
      case 'clip':
        this.emit('clipboard', msg.text);
        break;
      case 'monitor':
        this.emit('monitor', msg.id);
        break;
      case 'profile':
        this.emit('profile', msg.id);
        break;
      case 'pong':
        this.lastCtrlPongAt = nowMs();
        this.lastInputRttMs = Math.max(0, Math.round(nowMs() - msg.ts));
        if (this._state === 'degraded') {
          this.setState('streaming');
        }
        break;
      case 'denied':
        this.emit('denied', msg.what);
        break;
      case 'error':
        this.emit('denied', msg.message);
        break;
      case 'file.ack': {
        const pending = this.pendingFileAcks.get(msg.id);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingFileAcks.delete(msg.id);
          if (msg.ok) {
            pending.resolve();
          } else {
            pending.reject(new Error(msg.reason || 'File transfer rejected by host'));
          }
        }
        break;
      }
    }
  }

  private startPingLoop(dc: RTCDataChannel): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (dc.readyState === 'open') {
        try {
          const ping: CtrlClientMsg = { k: 'ping', ts: nowMs() };
          dc.send(JSON.stringify(ping));
        } catch {
          // ignore
        }
      }
    }, PING_INTERVAL_MS);
  }

  // ───────────────────────── Stats ─────────────────────────

  private startStatsLoop(pc: RTCPeerConnection): void {
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.prevBytesReceived = 0;
    this.prevStatsTimestamp = 0;
    this.prevPacketsReceived = 0;
    this.prevPacketsLost = 0;

    this.statsTimer = setInterval(() => {
      if (this.pc !== pc || this.userDisconnected) return;
      if ((this.listeners.stats.size === 0 && !this.adaptiveEnabled) || this.statsInFlight) return;
      void this.collectStats(pc);
    }, STATS_INTERVAL_MS);
  }

  private async collectStats(pc: RTCPeerConnection): Promise<void> {
    this.statsInFlight = true;
    try {
      const report = await pc.getStats();
      let rttMs: number | null = null;
      let fps: number | null = null;
      let bitrateKbps: number | null = null;
      let width: number | null = null;
      let height: number | null = null;
      let packetLossPct: number | null = null;
      let jitterMs: number | null = null;
      let jitterBufferMs: number | null = null;
      let decodeMs: number | null = null;
      let framesDropped: number | null = null;
      let codec: string | null = null;
      let decoderImpl: string | null = null;
      let powerEfficientDecoder: boolean | null = null;
      let candidateType: string | null = null;

      let selectedPair: Record<string, any> | null = null;

      report.forEach((stat: Record<string, any>) => {
        if (
          stat.type === 'inbound-rtp' &&
          (stat.kind === 'video' || stat.mediaType === 'video')
        ) {
          fps = typeof stat.framesPerSecond === 'number' ? Math.round(stat.framesPerSecond) : null;
          width = typeof stat.frameWidth === 'number' ? stat.frameWidth : null;
          height = typeof stat.frameHeight === 'number' ? stat.frameHeight : null;
          framesDropped = typeof stat.framesDropped === 'number' ? stat.framesDropped : null;
          jitterMs = typeof stat.jitter === 'number' ? Number((stat.jitter * 1000).toFixed(2)) : null;

          if (
            typeof stat.jitterBufferDelay === 'number' &&
            typeof stat.jitterBufferEmittedCount === 'number' &&
            stat.jitterBufferEmittedCount > 0
          ) {
            jitterBufferMs = Number(
              ((stat.jitterBufferDelay / stat.jitterBufferEmittedCount) * 1000).toFixed(2)
            );
          }

          if (
            typeof stat.totalDecodeTime === 'number' &&
            typeof stat.framesDecoded === 'number' &&
            stat.framesDecoded > 0
          ) {
            decodeMs = Number(((stat.totalDecodeTime / stat.framesDecoded) * 1000).toFixed(2));
          }

          decoderImpl = typeof stat.decoderImplementation === 'string' ? stat.decoderImplementation : null;
          powerEfficientDecoder =
            typeof stat.powerEfficientDecoder === 'boolean' ? stat.powerEfficientDecoder : null;

          if (typeof stat.codecId === 'string') {
            const codecStat = report.get(stat.codecId) as Record<string, any> | undefined;
            if (codecStat && typeof codecStat.mimeType === 'string') {
              codec = codecStat.mimeType.replace(/^video\//i, '').toUpperCase();
            }
          }

          const bytes = typeof stat.bytesReceived === 'number' ? stat.bytesReceived : 0;
          const ts = typeof stat.timestamp === 'number' ? stat.timestamp : Date.now();
          if (this.prevStatsTimestamp > 0 && ts > this.prevStatsTimestamp) {
            const dtSec = (ts - this.prevStatsTimestamp) / 1000;
            const dBytes = Math.max(0, bytes - this.prevBytesReceived);
            bitrateKbps = Math.round((dBytes * 8) / (dtSec * 1000));
          }
          this.prevBytesReceived = bytes;
          this.prevStatsTimestamp = ts;

          const pRecv = typeof stat.packetsReceived === 'number' ? stat.packetsReceived : 0;
          const pLost = typeof stat.packetsLost === 'number' ? stat.packetsLost : 0;
          const dRecv = Math.max(0, pRecv - this.prevPacketsReceived);
          const dLost = Math.max(0, pLost - this.prevPacketsLost);
          if (dRecv + dLost > 0) {
            packetLossPct = Number(((dLost / (dRecv + dLost)) * 100).toFixed(2));
          } else {
            packetLossPct = 0;
          }
          this.prevPacketsReceived = pRecv;
          this.prevPacketsLost = pLost;
        }

        if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && (stat.nominated || stat.selected)) {
          selectedPair = stat;
        }
      });

      if (selectedPair) {
        const pair = selectedPair as Record<string, any>;
        if (typeof pair.currentRoundTripTime === 'number') {
          rttMs = Number((pair.currentRoundTripTime * 1000).toFixed(1));
        }
        const candId = pair.remoteCandidateId || pair.localCandidateId;
        if (typeof candId === 'string') {
          const cand = report.get(candId) as Record<string, any> | undefined;
          if (cand && typeof cand.candidateType === 'string') {
            candidateType = cand.candidateType;
          }
        }
      }

      const live: LiveStats = {
        rttMs,
        fps,
        bitrateKbps,
        width,
        height,
        packetLossPct,
        jitterMs,
        jitterBufferMs,
        decodeMs,
        framesDropped,
        codec,
        decoderImpl,
        powerEfficientDecoder,
        encoderImpl: this.lastHostStats?.encoderImpl ?? null,
        powerEfficientEncoder: this.lastHostStats?.powerEfficientEncoder ?? null,
        encodeMs: this.lastHostStats?.encodeMs ?? null,
        qualityLimitationReason: this.lastHostStats?.qualityLimitationReason ?? null,
        hostFps: this.lastHostStats?.fps ?? null,
        candidateType,
        path: this._path ?? 'direct',
        inputRttMs: this.lastInputRttMs,
      };
      this.lastStats = live;
      this.emit('stats', live);

      if (this.adaptiveEnabled && this.adaptiveQuality && this._state === 'streaming') {
        const nextProfile = this.adaptiveQuality.observe(live);
        if (nextProfile) {
          this.sendCtrl({ k: 'profile', id: nextProfile });
        }
      }
    } catch {
      // Ignore stats collection failures during teardown
    } finally {
      this.statsInFlight = false;
    }
  }

  // ───────────────────────── Input & Control ─────────────────────────

  private canSendInput(): boolean {
    if (this._state !== 'streaming') return false;
    if (this.perms && !this.perms.has('input')) return false;
    return true;
  }

  private sendCtrl(msg: CtrlClientMsg): void {
    if (this._state !== 'streaming') return;
    if (this.ctrlDc && this.ctrlDc.readyState === 'open') {
      try {
        this.ctrlDc.send(JSON.stringify(msg));
      } catch {
        // ignore
      }
    }
  }

  private scheduleMoveFlush(): void {
    const t = nowMs();
    if (t - this.lastMoveSentAt >= MOVE_IMMEDIATE_MS) {
      this.flushMoves();
      return;
    }
    if (this.moveCoalesceTimer !== null) return;
    this.moveCoalesceTimer = setTimeout(() => {
      this.moveCoalesceTimer = null;
      this.flushMoves();
    }, MOVE_COALESCE_MS);
  }

  private flushMoves(): void {
    if (!this.inputDc || this.inputDc.readyState !== 'open' || !this.canSendInput()) {
      this.pendingRelDx = 0;
      this.pendingRelDy = 0;
      this.pendingAbs = null;
      return;
    }
    if (this.pendingRelDx !== 0 || this.pendingRelDy !== 0) {
      const dx = this.pendingRelDx;
      const dy = this.pendingRelDy;
      this.pendingRelDx = 0;
      this.pendingRelDy = 0;
      try {
        this.inputDc.send(encodeRelMove(dx, dy));
        this.lastMoveSentAt = nowMs();
      } catch {
        // ignore
      }
    }
    if (this.pendingAbs) {
      const { nx, ny } = this.pendingAbs;
      this.pendingAbs = null;
      try {
        this.inputDc.send(encodeAbsMove(nx, ny));
        this.lastMoveSentAt = nowMs();
      } catch {
        // ignore
      }
    }
  }

  relMove(dx: number, dy: number): void {
    if (!this.canSendInput()) return;
    this.pendingRelDx += dx;
    this.pendingRelDy += dy;
    this.scheduleMoveFlush();
  }

  absMove(nx: number, ny: number): void {
    if (!this.canSendInput()) return;
    this.pendingAbs = { nx, ny };
    this.scheduleMoveFlush();
  }

  button(b: MouseButton, down: boolean): void {
    if (!this.canSendInput()) return;
    this.flushMoves();
    this.sendCtrl({ k: 'btn', b, d: down });
  }

  click(b: MouseButton = 'left'): void {
    if (!this.canSendInput()) return;
    this.flushMoves();
    this.sendCtrl({ k: 'btn', b, d: true });
    this.sendCtrl({ k: 'btn', b, d: false });
  }

  wheel(dx: number, dy: number): void {
    if (!this.canSendInput()) return;
    this.sendCtrl({ k: 'wheel', dx, dy });
  }

  key(code: string, down: boolean): void {
    if (!this.canSendInput()) return;
    this.sendCtrl({ k: 'key', code, d: down });
  }

  tapKey(code: string, modifiers: string[] = []): void {
    if (!this.canSendInput()) return;
    for (const m of modifiers) this.sendCtrl({ k: 'key', code: m, d: true });
    this.sendCtrl({ k: 'key', code, d: true });
    this.sendCtrl({ k: 'key', code, d: false });
    for (let i = modifiers.length - 1; i >= 0; i--) {
      this.sendCtrl({ k: 'key', code: modifiers[i], d: false });
    }
  }

  text(s: string): void {
    if (!this.canSendInput()) return;
    this.sendCtrl({ k: 'text', s });
  }

  media(a: MediaAction): void {
    if (!this.canSendInput()) return;
    this.sendCtrl({ k: 'media', a });
  }

  shortcut(id: ShortcutId): void {
    if (!this.canSendInput()) return;
    this.sendCtrl({ k: 'shortcut', id });
  }

  gamepad(s: GamepadSnapshot): void {
    if (!this.canSendInput() || !this.inputDc || this.inputDc.readyState !== 'open') return;
    const t = nowMs();
    const prev = this.lastGamepad;
    const changed =
      !prev ||
      prev.buttons !== s.buttons ||
      prev.lx !== s.lx ||
      prev.ly !== s.ly ||
      prev.rx !== s.rx ||
      prev.ry !== s.ry ||
      prev.lt !== s.lt ||
      prev.rt !== s.rt;

    if (!changed && t - this.lastGamepadSentAt < GAMEPAD_KEEPALIVE_MS) {
      return;
    }

    try {
      this.inputDc.send(encodeGamepad(s));
      this.lastGamepad = { ...s };
      this.lastGamepadSentAt = t;
    } catch {
      // ignore
    }
  }

  releaseAll(): void {
    this.pendingRelDx = 0;
    this.pendingRelDy = 0;
    this.pendingAbs = null;
    if (this.ctrlDc && this.ctrlDc.readyState === 'open') {
      try {
        this.ctrlDc.send(JSON.stringify({ k: 'release_all' } satisfies CtrlClientMsg));
      } catch {
        // ignore
      }
    }
  }

  setClipboard(text: string): void {
    if (this._state !== 'streaming') return;
    if (this.perms && !this.perms.has('clipboard')) return;
    this.sendCtrl({ k: 'clip', text });
  }

  setMonitor(id: string): void {
    this.sendCtrl({ k: 'monitor', id });
  }

  setProfile(id: StreamProfileId): void {
    if (id === 'auto') {
      if (!this.adaptiveQuality) {
        this.adaptiveQuality = new AdaptiveQualityController({
          initialProfile: 'balanced',
          allowOverdrive: Boolean(this.options.maxHeight && this.options.maxHeight >= 1440),
        });
      } else {
        this.adaptiveQuality.reset('balanced');
      }
      this.adaptiveEnabled = true;
      this.sendCtrl({ k: 'profile', id: this.adaptiveQuality.currentProfile });
      this.emit('profile', 'auto');
      return;
    }
    this.adaptiveEnabled = false;
    this.sendCtrl({ k: 'profile', id });
  }

  power(a: PowerAction): void {
    if (this._state !== 'streaming') return;
    if (this.perms && !this.perms.has('power')) return;
    this.sendCtrl({ k: 'power', a });
  }

  async sendFile(file: File): Promise<void> {
    if (this._state !== 'streaming' || !this.fileDc || this.fileDc.readyState !== 'open') {
      throw new Error('File channel not ready');
    }
    if (this.perms && !this.perms.has('files')) {
      throw new Error('Missing files permission');
    }

    const dc = this.fileDc;
    const id = `f_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const total = file.size;

    const ackPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingFileAcks.delete(id);
        reject(new Error('Timed out waiting for file acknowledgment'));
      }, 30_000);
      this.pendingFileAcks.set(id, { resolve, reject, timer });
    });

    dc.send(JSON.stringify({ k: 'begin', id, name: file.name, size: total }));

    let offset = 0;
    try {
      while (offset < total) {
        if (dc.readyState !== 'open') {
          throw new Error('File channel closed during transfer');
        }
        if (dc.bufferedAmount > FILE_BUFFER_HIGH_WATER) {
          await new Promise<void>((resolve) => {
            let timer: ReturnType<typeof setTimeout> | null = null;
            const onLow = () => {
              if (timer) {
                clearTimeout(timer);
                timer = null;
              }
              dc.removeEventListener('bufferedamountlow', onLow);
              resolve();
            };
            dc.addEventListener('bufferedamountlow', onLow);
            timer = setTimeout(() => {
              timer = null;
              dc.removeEventListener('bufferedamountlow', onLow);
              resolve();
            }, 250);
          });
        }
        const end = Math.min(offset + FILE_CHUNK_BYTES, total);
        const buf = await file.slice(offset, end).arrayBuffer();
        dc.send(buf);
        offset = end;
        this.emit('fileProgress', { id, name: file.name, sent: offset, total, done: false });
      }
      dc.send(JSON.stringify({ k: 'end', id }));
      await ackPromise;
      this.emit('fileProgress', { id, name: file.name, sent: total, total, done: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const pending = this.pendingFileAcks.get(id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingFileAcks.delete(id);
      }
      this.emit('fileProgress', { id, name: file.name, sent: offset, total, done: true, error: message });
      throw err;
    }
  }

  // ───────────────────────── Reconnect & Teardown ─────────────────────────

  private scheduleReconnect(reason: string): void {
    if (this.userDisconnected || this.terminalError) return;
    this.releaseAll();
    this.teardownTransport();

    const maxAttempts = this.options.maxReconnectAttempts ?? Infinity;
    if (this._reconnectAttempts >= maxAttempts) {
      this.failTerminal('unreachable', `${reason} (max ${maxAttempts} reconnect attempts exhausted)`);
      return;
    }

    this._reconnectAttempts += 1;
    const delay =
      this._reconnectAttempts <= 6
        ? Math.min(FAST_BACKOFF_CAP_MS, BASE_BACKOFF_MS * Math.pow(2, this._reconnectAttempts - 1))
        : IMMORTAL_POLL_MS;
    this.setState('reconnecting');

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.userDisconnected && !this.terminalError) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          // Stay in recoverable reconnecting state until 'online' event wakes us up
          this.scheduleReconnect('Waiting for network');
          return;
        }
        void this.startAttempt();
      }
    }, delay);
  }

  private maybeUpgradeRelayToLan(): void {
    if (this.lanUpgradeInFlight || this._path !== 'relay' || this._state !== 'streaming') return;
    const WsImpl =
      this.deps.WebSocketImpl ??
      (typeof globalThis.WebSocket !== 'undefined'
        ? (globalThis.WebSocket as unknown as WebSocketConstructor)
        : undefined);
    if (!WsImpl) return;

    this.lanUpgradeInFlight = true;
    void probeHostEndpoint(this.host.url, 1200, this.deps.fetchImpl)
      .then(async (res) => {
        if (!res.online || this._path !== 'relay' || this._state !== 'streaming' || this.userDisconnected) {
          return;
        }
        // Verify direct WebSocket actually opens before tearing down the live relay session
        try {
          const probeWs = await this.openSocket(WsImpl, this.host.url, 1500);
          try { probeWs.close(1000, 'lan-probe'); } catch { /* ignore */ }
        } catch {
          return;
        }
        if (this._path === 'relay' && this._state === 'streaming' && !this.userDisconnected) {
          this._reconnectAttempts = 0;
          void this.startAttempt();
        }
      })
      .finally(() => {
        this.lanUpgradeInFlight = false;
      });
  }

  private triggerImmediateRetry(): void {
    if (this._state === 'streaming' && this._path === 'relay') {
      this.maybeUpgradeRelayToLan();
      return;
    }
    if ((this._state !== 'reconnecting' && this._state !== 'degraded') || this.userDisconnected || this.terminalError) {
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this._reconnectAttempts = 0;
    void this.startAttempt();
  }

  private registerNetworkListeners(): void {
    this.unregisterNetworkListeners();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const onOnline = () => this.triggerImmediateRetry();
      const onOffline = () => {
        this.releaseAll();
        if (this._state === 'streaming' && this._path === 'direct') {
          this.setState('degraded');
        }
      };
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      this.removeOnlineListener = () => window.removeEventListener('online', onOnline);
      this.removeOfflineListener = () => window.removeEventListener('offline', onOffline);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      const onVis = () => {
        if (document.hidden) {
          this.releaseAll();
        } else {
          this.triggerImmediateRetry();
        }
      };
      document.addEventListener('visibilitychange', onVis);
      this.removeVisibilityListener = () => document.removeEventListener('visibilitychange', onVis);
    }
    const navConn =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & { connection?: EventTarget }).connection
        : undefined;
    if (navConn && typeof navConn.addEventListener === 'function') {
      const onChange = () => {
        if (this._state === 'reconnecting' || this._state === 'degraded') {
          this.triggerImmediateRetry();
        } else if (this._state === 'streaming') {
          this.releaseAll();
          if (this._path === 'relay') {
            this.maybeUpgradeRelayToLan();
          } else {
            this.sendSealed({ k: 'restart' });
          }
        }
      };
      navConn.addEventListener('change', onChange);
      this.removeConnectionListener = () => navConn.removeEventListener('change', onChange);
    }
    try {
      if (Capacitor.isNativePlatform()) {
        const handlePromise = App.addListener('appStateChange', (state) => {
          if (state.isActive) {
            this.triggerImmediateRetry();
          } else {
            this.releaseAll();
          }
        });
        this.removeAppListener = () => {
          void handlePromise.then((h) => h.remove()).catch(() => {});
        };
      }
    } catch {
      // Ignore in non-Capacitor environments
    }
  }

  private unregisterNetworkListeners(): void {
    if (this.removeOnlineListener) {
      this.removeOnlineListener();
      this.removeOnlineListener = null;
    }
    if (this.removeOfflineListener) {
      this.removeOfflineListener();
      this.removeOfflineListener = null;
    }
    if (this.removeConnectionListener) {
      this.removeConnectionListener();
      this.removeConnectionListener = null;
    }
    if (this.removeVisibilityListener) {
      this.removeVisibilityListener();
      this.removeVisibilityListener = null;
    }
    if (this.removeAppListener) {
      this.removeAppListener();
      this.removeAppListener = null;
    }
  }

  private teardownTransport(): void {
    if (this.moveCoalesceTimer !== null) {
      clearTimeout(this.moveCoalesceTimer);
      this.moveCoalesceTimer = null;
    }
    if (this.iceDisconnectTimer) {
      clearTimeout(this.iceDisconnectTimer);
      this.iceDisconnectTimer = null;
    }
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.signalPingTimer) {
      clearInterval(this.signalPingTimer);
      this.signalPingTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    for (const [id, pending] of this.pendingFileAcks) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Session closed'));
      this.pendingFileAcks.delete(id);
    }

    try { this.inputDc?.close(); } catch { /* ignore */ }
    try { this.ctrlDc?.close(); } catch { /* ignore */ }
    try { this.fileDc?.close(); } catch { /* ignore */ }
    this.inputDc = null;
    this.ctrlDc = null;
    this.fileDc = null;

    try { this.pc?.close(); } catch { /* ignore */ }
    this.pc = null;

    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;

    this.signalChannel = null;
    this.remoteDescriptionSet = false;
    this.pendingIceCandidates = [];
  }
}
