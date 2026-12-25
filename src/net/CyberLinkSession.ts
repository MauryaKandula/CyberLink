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
const GAMEPAD_KEEPALIVE_MS = 100;
const MOVE_IMMEDIATE_MS = 8;
const MAX_RECONNECT_ATTEMPTS = 10;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 8_000;
const FILE_BUFFER_HIGH_WATER = 256 * 1024;
const FILE_BUFFER_LOW_THRESHOLD = 64 * 1024;
const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

export interface SessionDeps {
  WebSocketImpl?: WebSocketConstructor;
  RTCPeerConnectionFactory?: (config: RTCConfiguration) => RTCPeerConnection;
  fetchImpl?: typeof fetch;
  requestAnimationFrameImpl?: (cb: () => void) => number;
  cancelAnimationFrameImpl?: (id: number) => void;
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
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private iceDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private connectEpoch = 0;

  // Input coalescing
  private pendingRelDx = 0;
  private pendingRelDy = 0;
  private pendingAbs: { nx: number; ny: number } | null = null;
  private moveRafId: number | null = null;
  private lastMoveSentAt = 0;

  private lastGamepad: GamepadSnapshot | null = null;
  private lastGamepadSentAt = 0;

  // Stats & RTT
  private lastStats: LiveStats | null = null;
  private lastInputRttMs: number | null = null;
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
    this.reconnectAttempts = 0;
    this.registerNetworkListeners();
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
    this.setState(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    const WsImpl =
      this.deps.WebSocketImpl ??
      (typeof globalThis.WebSocket !== 'undefined'
        ? (globalThis.WebSocket as unknown as WebSocketConstructor)
        : undefined);
    if (!WsImpl) {
      this.failTerminal('protocol', 'WebSocket implementation unavailable');
      return;
    }

    let ws: WebSocketLike | null = null;
    let activeUrl = this.host.url;
    let activePath: TransportPath = 'direct';

    try {
      ws = await this.openSocket(WsImpl, this.host.url, DIRECT_CONNECT_TIMEOUT_MS);
    } catch {
      if (this.userDisconnected || epoch !== this.connectEpoch) return;
      const allowRelay = this.options.allowRelay !== false;
      if (allowRelay && this.host.relayUrl) {
        try {
          ws = await this.openSocket(WsImpl, this.host.relayUrl, DIRECT_CONNECT_TIMEOUT_MS * 2);
          activeUrl = this.host.relayUrl;
          activePath = 'relay';
        } catch {
          ws = null;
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

    if (activePath === 'relay') {
      ws.send(JSON.stringify({ t: 'relay.client', hostId: this.host.hostId }));
    }

    this.attachSocketHandlers(ws, activeUrl, epoch);
    this.beginAuth(ws);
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
    if (msg.t === 'session.end') {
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
        this.failTerminal('auth-failed', 'Host authentication proof invalid (possible MITM)');
        return;
      }

      const sk = deriveSessionKey(this.deviceSecretBytes, this.currentNc, this.currentNh);
      this.signalChannel = new SecureSignalChannel(sk, 'client');
      this.perms = new Set(msg.perms);
      this.reconnectAttempts = 0;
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
        if (this._state === 'negotiating') {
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
        this.startPingLoop(dc);
        if (this._state === 'negotiating') {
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
        if (this._state === 'negotiating') {
          this.setState('streaming');
        }
        break;
      case 'telemetry':
        this.emit('telemetry', msg.data);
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
        this.lastInputRttMs = Math.max(0, Math.round(nowMs() - msg.ts));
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
    if (t - this.lastMoveSentAt > MOVE_IMMEDIATE_MS) {
      this.flushMoves();
      return;
    }
    if (this.moveRafId !== null) return;
    const raf =
      this.deps.requestAnimationFrameImpl ??
      (typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame.bind(globalThis)
        : (cb: () => void) => setTimeout(cb, 16) as unknown as number);
    this.moveRafId = raf(() => {
      this.moveRafId = null;
      this.flushMoves();
    });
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
            const onLow = () => {
              dc.removeEventListener('bufferedamountlow', onLow);
              resolve();
            };
            dc.addEventListener('bufferedamountlow', onLow);
            setTimeout(() => {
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

    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this.failTerminal('unreachable', `${reason} (max ${MAX_RECONNECT_ATTEMPTS} reconnect attempts exhausted)`);
      return;
    }

    this.reconnectAttempts += 1;
    const delay = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, this.reconnectAttempts - 1));
    this.setState('reconnecting');

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.userDisconnected && !this.terminalError) {
        void this.startAttempt();
      }
    }, delay);
  }

  private triggerImmediateRetry(): void {
    if (this._state !== 'reconnecting' || this.userDisconnected || this.terminalError) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    void this.startAttempt();
  }

  private registerNetworkListeners(): void {
    this.unregisterNetworkListeners();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const onOnline = () => this.triggerImmediateRetry();
      const onOffline = () => this.releaseAll();
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      this.removeOnlineListener = () => window.removeEventListener('online', onOnline);
      this.removeOfflineListener = () => window.removeEventListener('offline', onOffline);
    }
    const navConn =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & { connection?: EventTarget }).connection
        : undefined;
    if (navConn && typeof navConn.addEventListener === 'function') {
      const onChange = () => {
        if (this._state === 'reconnecting') {
          this.triggerImmediateRetry();
        } else if (this._state === 'streaming') {
          this.releaseAll();
          this.sendSealed({ k: 'restart' });
        }
      };
      navConn.addEventListener('change', onChange);
      this.removeConnectionListener = () => navConn.removeEventListener('change', onChange);
    }
    try {
      if (Capacitor.isNativePlatform()) {
        const handlePromise = App.addListener('appStateChange', (state) => {
          if (state.isActive) {
            if (this._state === 'reconnecting') {
              this.triggerImmediateRetry();
            } else if (this._state === 'streaming' && this.pc?.iceConnectionState === 'disconnected') {
              this.sendSealed({ k: 'restart' });
            }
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
    if (this.removeAppListener) {
      this.removeAppListener();
      this.removeAppListener = null;
    }
  }

  private teardownTransport(): void {
    if (this.moveRafId !== null) {
      const caf =
        this.deps.cancelAnimationFrameImpl ??
        (typeof globalThis.cancelAnimationFrame === 'function'
          ? globalThis.cancelAnimationFrame.bind(globalThis)
          : (id: number) => clearTimeout(id));
      caf(this.moveRafId);
      this.moveRafId = null;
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
