import type { Permission, PowerAction, StreamProfileId } from '../../../shared/protocol';

export interface IceServerConfig {
  urls: string[];
  username?: string;
  credential?: string;
}

export interface HostSettings {
  port: number;
  internetAccessEnabled: boolean;
  relayUrl: string;
  turnUrl?: string;
  turnUsername?: string;
  turnCredential?: string;
  allowUnattended: boolean;
  powerActions: Record<PowerAction, boolean>;
  allowFiles: boolean;
  downloadDir: string;
  launchAtLogin: boolean;
  keepAwake: boolean;
  defaultProfile: StreamProfileId;
}

export type ApprovalDecision = boolean | { approved: boolean; grantUnattended?: boolean };

export interface StoredDevice {
  deviceId: string;
  name: string;
  platform: string;
  fingerprint: string;
  perms: Permission[];
  unattended: boolean;
  pairedAt: number;
  lastSeen: number;
  /** DPAPI-encrypted (or base64 in memory-only test store) 32-byte device secret */
  secretEnc: string;
}

export type PublicDevice = Omit<StoredDevice, 'secretEnc'>;

export interface HostIdentity {
  hostId: string;
  hostName: string;
  hostKey: string;
}

export interface ApprovalRequest {
  id: string;
  kind: 'pair' | 'session';
  deviceId: string;
  deviceName: string;
  platform: string;
  fingerprint: string;
  expiresAt: number;
}

export interface StreamStatsSnapshot {
  encoderImplementation: string | null;
  powerEfficientEncoder: boolean | null;
  fps: number | null;
  bitrateKbps: number | null;
  width: number | null;
  height: number | null;
  encodeMs: number | null;
  qualityLimitationReason: string | null;
  framesDropped: number | null;
}

export interface ActiveSessionInfo {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  perms: Permission[];
  transport: 'direct' | 'relay';
  remoteAddr: string;
  startedAt: number;
  profile: StreamProfileId;
  monitorId: string;
  stats: StreamStatsSnapshot | null;
}

export interface PairStateSnapshot {
  active: boolean;
  code: string | null;
  expiresAt: number | null;
}

export interface LanAddress {
  name: string;
  address: string;
  primary: boolean;
}
