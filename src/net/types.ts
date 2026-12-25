/**
 * Contract between the client networking layer (src/net/*, owned by NEXUS)
 * and the UI layer (src/components/*, src/App.tsx, owned by OBSIDIAN/SPECTRE).
 * Changing this file requires orchestrator approval.
 */
import type {
  CtrlHostMsg, GamepadSnapshot, HostTelemetry, MediaAction, MonitorInfo, MouseButton,
  Permission, PowerAction, ShortcutId, StreamProfileId,
} from '../../shared/protocol';

export type { GamepadSnapshot, HostTelemetry, MediaAction, MonitorInfo, MouseButton, Permission, PowerAction, ShortcutId, StreamProfileId };

/** A host this device has been paired with. Persisted by hostStore. */
export interface SavedHost {
  hostId: string;
  hostName: string;
  /** Direct signaling URL, e.g. ws://192.168.1.20:47800/signal */
  url: string;
  /** Optional rendezvous relay signaling URL, e.g. wss://relay.example.com/relay */
  relayUrl?: string;
  deviceId: string;
  /** base64url 32-byte device secret. Never sent over the wire after pairing. */
  deviceSecret: string;
  pairedAt: number;
  lastConnectedAt?: number;
  fingerprint: string;
}

export type SessionState =
  | 'idle'
  | 'connecting'          // opening signaling socket (direct, then relay)
  | 'authenticating'      // mutual HMAC challenge
  | 'awaiting-approval'   // host owner must click Allow on the PC
  | 'negotiating'         // SDP/ICE exchange
  | 'streaming'           // media + data channels up
  | 'degraded'            // link hiccup detected, probing / ICE-restarting
  | 'reconnecting'        // transient failure, auto-retrying (immortal by default)
  | 'failed'              // terminal: see SessionError
  | 'ended';              // closed by user or host

export type SessionErrorCode =
  | 'unreachable' | 'auth-failed' | 'revoked' | 'denied' | 'timeout' | 'protocol' | 'webrtc-failed' | 'host-ended';

export interface SessionError { code: SessionErrorCode; message: string }

export type TransportPath = 'direct' | 'relay';

export interface LiveStats {
  rttMs: number | null;            // ICE candidate-pair currentRoundTripTime
  fps: number | null;              // inbound-rtp framesPerSecond
  bitrateKbps: number | null;      // computed from bytesReceived delta
  width: number | null;
  height: number | null;
  packetLossPct: number | null;
  jitterMs: number | null;
  jitterBufferMs: number | null;   // jitterBufferDelay / jitterBufferEmittedCount
  decodeMs: number | null;         // totalDecodeTime / framesDecoded
  framesDropped: number | null;
  codec: string | null;            // e.g. "H264", "VP9"
  decoderImpl: string | null;      // e.g. "MediaCodec" / "ExternalDecoder" / "libvpx"
  powerEfficientDecoder: boolean | null;
  encoderImpl?: string | null;
  powerEfficientEncoder?: boolean | null;
  encodeMs?: number | null;
  qualityLimitationReason?: string | null;
  hostFps?: number | null;
  candidateType: string | null;    // host | srflx | relay
  path: TransportPath;
  inputRttMs: number | null;       // ctrl channel ping/pong round trip
}

export interface SessionOptions {
  profile: StreamProfileId;
  audio: boolean;
  monitorId?: string;
  /** Allow fallback to configured relay URL when direct LAN is unreachable. Default: true. */
  allowRelay?: boolean;
  /** Optional cap to the client display size (device pixels). */
  maxWidth?: number;
  maxHeight?: number;
  /** Max automatic reconnect attempts for transient drops. Default: Infinity (Connection Immortality). */
  maxReconnectAttempts?: number;
}

export interface SessionEvents {
  state: SessionState;
  error: SessionError;
  stream: MediaStream;
  hello: Extract<CtrlHostMsg, { k: 'hello' }>;
  telemetry: HostTelemetry;
  clipboard: string;
  monitor: string;
  profile: StreamProfileId;
  stats: LiveStats;
  denied: string;
  hostUrlUpdated: string;
  fileProgress: { id: string; name: string; sent: number; total: number; done: boolean; error?: string };
}

export interface PairOptions {
  /** ws(s)://host:port/signal (or relay url + hostId) */
  url: string;
  pairCode: string;
  deviceName: string;
  platform: string;
  relayUrl?: string;
  hostIdForRelay?: string;
}

/** Parsed contents of a pairing QR / deep link. */
export interface PairLink {
  url: string;
  pairCode: string;
  hostName?: string;
  hostId?: string;
  relayUrl?: string;
}

export interface ICyberLinkSession {
  readonly host: SavedHost;
  readonly state: SessionState;
  readonly path: TransportPath | null;
  readonly reconnectAttempt: number;
  on<K extends keyof SessionEvents>(ev: K, fn: (payload: SessionEvents[K]) => void): () => void;
  connect(): void;
  retryNow(): void;
  disconnect(reason?: string): void;

  // input (no-ops unless streaming and permitted)
  relMove(dx: number, dy: number): void;   // coalesced to one frame per rAF internally
  absMove(nx: number, ny: number): void;   // normalized 0..1 inside active monitor
  button(b: MouseButton, down: boolean): void;
  click(b?: MouseButton): void;
  wheel(dx: number, dy: number): void;     // 120 units = one notch
  key(code: string, down: boolean): void;  // KeyboardEvent.code
  tapKey(code: string, modifiers?: string[]): void;
  text(s: string): void;
  media(a: MediaAction): void;
  shortcut(id: ShortcutId): void;
  gamepad(s: GamepadSnapshot): void;
  releaseAll(): void;

  // control
  setClipboard(text: string): void;
  setMonitor(id: string): void;
  setProfile(id: StreamProfileId): void;
  power(a: PowerAction): void;
  sendFile(file: File): Promise<void>;
  getLastStats(): LiveStats | null;
}
