import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { b64u, randomBytes, unb64u } from '../../../shared/secureChannel';
import { DEFAULT_HOST_PORT, DEFAULT_PERMISSIONS, type Permission } from '../../../shared/protocol';
import type { HostIdentity, HostSettings, PublicDevice, StoredDevice } from './types';

export interface IHostStore {
  getIdentity(): HostIdentity;
  getSettings(): HostSettings;
  updateSettings(patch: Partial<HostSettings>): HostSettings;
  listDevices(): PublicDevice[];
  getDevice(deviceId: string): PublicDevice | null;
  getDeviceSecret(deviceId: string): Uint8Array | null;
  saveNewDevice(device: Omit<StoredDevice, 'secretEnc'>, secret: Uint8Array): PublicDevice;
  updateDevice(deviceId: string, patch: Partial<Pick<StoredDevice, 'name' | 'perms' | 'unattended'>>): PublicDevice | null;
  touchDevice(deviceId: string): void;
  revokeDevice(deviceId: string): boolean;
}

interface PersistedData {
  version: 1;
  identity: HostIdentity;
  settings: HostSettings;
  devices: StoredDevice[];
}

export function normalizeRelayUrl(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
      if (!u.pathname || u.pathname === '/') u.pathname = '/relay';
      return u.toString();
    } catch {
      return trimmed;
    }
  }
  if (/^wss?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      if (!u.pathname || u.pathname === '/') u.pathname = '/relay';
      return u.toString();
    } catch {
      return trimmed;
    }
  }
  return `wss://${trimmed.replace(/\/+$/, '')}/relay`;
}

export function defaultSettings(homedir = os.homedir()): HostSettings {
  return {
    port: DEFAULT_HOST_PORT,
    internetAccessEnabled: false,
    relayUrl: '',
    turnUrl: '',
    turnUsername: '',
    turnCredential: '',
    allowUnattended: false,
    powerActions: {
      lock: false,
      sleep: false,
      restart: false,
      shutdown: false,
    },
    allowFiles: true,
    downloadDir: path.join(homedir, 'Downloads', 'CyberLink'),
    launchAtLogin: false,
    keepAwake: false,
    defaultProfile: 'balanced',
  };
}

/** In-memory store for Node-only unit/integration tests. */
export class MemoryHostStore implements IHostStore {
  private identity: HostIdentity;
  private settings: HostSettings;
  private devices = new Map<string, { meta: PublicDevice; secret: Uint8Array }>();

  constructor(hostName = 'TestHost') {
    this.identity = {
      hostId: b64u(randomBytes(16)),
      hostName,
      hostKey: b64u(randomBytes(32)),
    };
    this.settings = defaultSettings();
  }

  getIdentity(): HostIdentity { return { ...this.identity }; }
  getSettings(): HostSettings { return { ...this.settings, powerActions: { ...this.settings.powerActions } }; }
  updateSettings(patch: Partial<HostSettings>): HostSettings {
    const next: HostSettings = {
      ...this.settings,
      ...patch,
      powerActions: { ...this.settings.powerActions, ...(patch.powerActions ?? {}) },
    };
    next.relayUrl = normalizeRelayUrl(next.relayUrl ?? '');
    this.settings = next;
    return this.getSettings();
  }
  listDevices(): PublicDevice[] {
    return Array.from(this.devices.values(), (d) => ({ ...d.meta, perms: [...d.meta.perms] }));
  }
  getDevice(deviceId: string): PublicDevice | null {
    const d = this.devices.get(deviceId);
    return d ? { ...d.meta, perms: [...d.meta.perms] } : null;
  }
  getDeviceSecret(deviceId: string): Uint8Array | null {
    return this.devices.get(deviceId)?.secret ?? null;
  }
  saveNewDevice(device: Omit<StoredDevice, 'secretEnc'>, secret: Uint8Array): PublicDevice {
    const meta: PublicDevice = { ...device, perms: [...device.perms] };
    this.devices.set(device.deviceId, { meta, secret: new Uint8Array(secret) });
    return { ...meta, perms: [...meta.perms] };
  }
  updateDevice(deviceId: string, patch: Partial<Pick<StoredDevice, 'name' | 'perms' | 'unattended'>>): PublicDevice | null {
    const d = this.devices.get(deviceId);
    if (!d) return null;
    if (patch.name !== undefined) d.meta.name = patch.name;
    if (patch.perms !== undefined) d.meta.perms = [...patch.perms];
    if (patch.unattended !== undefined) d.meta.unattended = patch.unattended;
    return { ...d.meta, perms: [...d.meta.perms] };
  }
  touchDevice(deviceId: string): void {
    const d = this.devices.get(deviceId);
    if (d) d.meta.lastSeen = Date.now();
  }
  revokeDevice(deviceId: string): boolean {
    return this.devices.delete(deviceId);
  }
}

export interface SecretProtector {
  encrypt(plain: Uint8Array): string;
  decrypt(enc: string): Uint8Array;
}

/**
 * Persistent JSON store with atomic writes and DPAPI-backed secret encryption.
 * Pass Electron's safeStorage-based protector in main process.
 */
export class FileHostStore implements IHostStore {
  private readonly filePath: string;
  private data: PersistedData;

  constructor(
    userDataDir: string,
    private readonly protector: SecretProtector,
  ) {
    fs.mkdirSync(userDataDir, { recursive: true });
    this.filePath = path.join(userDataDir, 'cyberlink-host.json');
    this.data = this.loadOrInit();
  }

  private loadOrInit(): PersistedData {
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedData>;
        const defaults = defaultSettings();
        const loaded: PersistedData = {
          version: 1,
          identity: {
            hostId: raw.identity?.hostId || b64u(randomBytes(16)),
            hostName: raw.identity?.hostName || os.hostname(),
            hostKey: raw.identity?.hostKey || b64u(randomBytes(32)),
          },
          settings: {
            ...defaults,
            ...(raw.settings ?? {}),
            relayUrl: normalizeRelayUrl(raw.settings?.relayUrl ?? ''),
            internetAccessEnabled:
              typeof raw.settings?.internetAccessEnabled === 'boolean'
                ? raw.settings.internetAccessEnabled
                : Boolean(raw.settings?.relayUrl?.trim()),
            keepAwake: Boolean(raw.settings?.keepAwake),
            powerActions: {
              ...defaults.powerActions,
              ...(raw.settings?.powerActions ?? {}),
            },
          },
          devices: Array.isArray(raw.devices) ? raw.devices : [],
        };
        this.writeAtomic(loaded);
        return loaded;
      } catch {
        // Corrupt file fallback: back up and reinitialize
        try {
          fs.copyFileSync(this.filePath, `${this.filePath}.corrupt.${Date.now()}`);
        } catch { /* ignore */ }
      }
    }

    const fresh: PersistedData = {
      version: 1,
      identity: {
        hostId: b64u(randomBytes(16)),
        hostName: os.hostname(),
        hostKey: b64u(randomBytes(32)),
      },
      settings: defaultSettings(),
      devices: [],
    };
    this.writeAtomic(fresh);
    return fresh;
  }

  private writeAtomic(payload: PersistedData): void {
    const tmp = `${this.filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  private save(): void {
    this.writeAtomic(this.data);
  }

  private toPublic(d: StoredDevice): PublicDevice {
    const { secretEnc: _omit, ...rest } = d;
    return { ...rest, perms: [...rest.perms] };
  }

  getIdentity(): HostIdentity {
    return { ...this.data.identity };
  }

  getSettings(): HostSettings {
    return {
      ...this.data.settings,
      powerActions: { ...this.data.settings.powerActions },
    };
  }

  updateSettings(patch: Partial<HostSettings>): HostSettings {
    const next: HostSettings = {
      ...this.data.settings,
      ...patch,
      powerActions: {
        ...this.data.settings.powerActions,
        ...(patch.powerActions ?? {}),
      },
    };
    if (typeof next.port !== 'number' || !Number.isInteger(next.port) || next.port < 1024 || next.port > 65535) {
      next.port = this.data.settings.port;
    }
    next.internetAccessEnabled = Boolean(next.internetAccessEnabled);
    next.keepAwake = Boolean(next.keepAwake);
    next.relayUrl = normalizeRelayUrl(next.relayUrl ?? '');
    next.turnUrl = (next.turnUrl ?? '').trim();
    next.turnUsername = (next.turnUsername ?? '').trim();
    next.turnCredential = (next.turnCredential ?? '').trim();
    this.data.settings = next;
    this.save();
    return this.getSettings();
  }

  listDevices(): PublicDevice[] {
    return this.data.devices.map((d) => this.toPublic(d));
  }

  getDevice(deviceId: string): PublicDevice | null {
    const d = this.data.devices.find((x) => x.deviceId === deviceId);
    return d ? this.toPublic(d) : null;
  }

  getDeviceSecret(deviceId: string): Uint8Array | null {
    const d = this.data.devices.find((x) => x.deviceId === deviceId);
    if (!d) return null;
    try {
      return this.protector.decrypt(d.secretEnc);
    } catch {
      return null;
    }
  }

  saveNewDevice(device: Omit<StoredDevice, 'secretEnc'>, secret: Uint8Array): PublicDevice {
    const secretEnc = this.protector.encrypt(secret);
    const entry: StoredDevice = {
      ...device,
      perms: device.perms.length > 0 ? [...device.perms] : [...DEFAULT_PERMISSIONS],
      secretEnc,
    };
    const idx = this.data.devices.findIndex((x) => x.deviceId === device.deviceId);
    if (idx >= 0) {
      this.data.devices[idx] = entry;
    } else {
      this.data.devices.push(entry);
    }
    this.save();
    return this.toPublic(entry);
  }

  updateDevice(
    deviceId: string,
    patch: Partial<Pick<StoredDevice, 'name' | 'perms' | 'unattended'>>,
  ): PublicDevice | null {
    const d = this.data.devices.find((x) => x.deviceId === deviceId);
    if (!d) return null;
    if (patch.name !== undefined) d.name = patch.name;
    if (patch.perms !== undefined) d.perms = [...patch.perms] as Permission[];
    if (patch.unattended !== undefined) d.unattended = Boolean(patch.unattended);
    this.save();
    return this.toPublic(d);
  }

  touchDevice(deviceId: string): void {
    const d = this.data.devices.find((x) => x.deviceId === deviceId);
    if (!d) return;
    d.lastSeen = Date.now();
    this.save();
  }

  revokeDevice(deviceId: string): boolean {
    const before = this.data.devices.length;
    this.data.devices = this.data.devices.filter((x) => x.deviceId !== deviceId);
    if (this.data.devices.length === before) return false;
    this.save();
    return true;
  }
}

export function createSafeStorageProtector(safeStorage: {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(buf: Buffer): string;
}): SecretProtector {
  return {
    encrypt(plain: Uint8Array): string {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Windows DPAPI safeStorage is not available');
      }
      return safeStorage.encryptString(b64u(plain)).toString('base64');
    },
    decrypt(enc: string): Uint8Array {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Windows DPAPI safeStorage is not available');
      }
      const b64uStr = safeStorage.decryptString(Buffer.from(enc, 'base64'));
      return unb64u(b64uStr);
    },
  };
}
