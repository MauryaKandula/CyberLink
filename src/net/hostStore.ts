import { Capacitor, registerPlugin } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { b64u, randomBytes } from '../../shared/secureChannel.ts';
import type { SavedHost } from './types.ts';

interface SecureVaultPlugin {
  get(opts: { key: string }): Promise<{ value: string | null }>;
  set(opts: { key: string; value: string }): Promise<{ encrypted: boolean }>;
  remove(opts: { key: string }): Promise<void>;
}

const SecureVault = registerPlugin<SecureVaultPlugin>('SecureVault');

const HOSTS_STORAGE_KEY = 'cyberlink.hosts.v1';
const DEVICE_ID_STORAGE_KEY = 'cyberlink.deviceId.v1';
const DEVICE_NAME_STORAGE_KEY = 'cyberlink.deviceName.v1';

const memoryStore = new Map<string, string>();

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

async function readItem(key: string): Promise<string | null> {
  if (isNative()) {
    // 1. Primary: AndroidKeyStore AES-256-GCM vault
    try {
      const vaultRes = await SecureVault.get({ key });
      if (vaultRes && typeof vaultRes.value === 'string') {
        return vaultRes.value;
      }
    } catch {
      // Plugin unavailable (e.g. older build or test); fall through to Preferences
    }

    // 2. Legacy migration: @capacitor/preferences -> SecureVault (delete plaintext only when encrypted!)
    try {
      const prefRes = await Preferences.get({ key });
      if (prefRes.value) {
        try {
          const saved = await SecureVault.set({ key, value: prefRes.value });
          if (saved?.encrypted) {
            await Preferences.remove({ key });
          }
        } catch {
          // ignore migration write failure
        }
        return prefRes.value;
      }
    } catch {
      // fall through to localStorage
    }
  }

  if (typeof globalThis.localStorage !== 'undefined') {
    try {
      const val = globalThis.localStorage.getItem(key);
      if (val && isNative()) {
        try {
          const saved = await SecureVault.set({ key, value: val });
          if (saved?.encrypted) {
            globalThis.localStorage.removeItem(key);
          }
        } catch {
          // ignore
        }
      }
      return val;
    } catch {
      return memoryStore.get(key) ?? null;
    }
  }
  return memoryStore.get(key) ?? null;
}

async function writeItem(key: string, value: string): Promise<void> {
  if (isNative()) {
    let wroteVault = false;
    try {
      await SecureVault.set({ key, value });
      wroteVault = true;
    } catch {
      // fallback to Preferences
    }
    if (!wroteVault) {
      await Preferences.set({ key, value });
    }
    // Keep legacy backup removed from plaintext prefs? Preserve only as non-destructive fallback if vault failed.
    return;
  }
  if (typeof globalThis.localStorage !== 'undefined') {
    try {
      globalThis.localStorage.setItem(key, value);
      return;
    } catch {
      // fall back to memory store
    }
  }
  memoryStore.set(key, value);
}

function isValidSavedHost(raw: unknown): raw is SavedHost {
  if (!raw || typeof raw !== 'object') return false;
  const h = raw as Partial<SavedHost>;
  return (
    typeof h.hostId === 'string' &&
    typeof h.hostName === 'string' &&
    typeof h.url === 'string' &&
    typeof h.deviceId === 'string' &&
    typeof h.deviceSecret === 'string' &&
    typeof h.pairedAt === 'number' &&
    typeof h.fingerprint === 'string'
  );
}

export async function listHosts(): Promise<SavedHost[]> {
  const raw = await readItem(HOSTS_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidSavedHost)
      .sort((a, b) => (b.lastConnectedAt ?? b.pairedAt) - (a.lastConnectedAt ?? a.pairedAt));
  } catch {
    return [];
  }
}

export async function getHost(hostId: string): Promise<SavedHost | null> {
  const hosts = await listHosts();
  return hosts.find((h) => h.hostId === hostId) ?? null;
}

export async function saveHost(host: SavedHost): Promise<void> {
  const hosts = await listHosts();
  const idx = hosts.findIndex((h) => h.hostId === host.hostId);
  if (idx >= 0) {
    hosts[idx] = { ...host };
  } else {
    hosts.push({ ...host });
  }
  await writeItem(HOSTS_STORAGE_KEY, JSON.stringify(hosts));
}

export async function removeHost(hostId: string): Promise<void> {
  const hosts = await listHosts();
  const filtered = hosts.filter((h) => h.hostId !== hostId);
  await writeItem(HOSTS_STORAGE_KEY, JSON.stringify(filtered));
}

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export async function getDeviceId(): Promise<string> {
  const existing = await readItem(DEVICE_ID_STORAGE_KEY);
  if (existing && DEVICE_ID_RE.test(existing)) {
    return existing;
  }
  // Recovery: if deviceId key was cleared or migrated separately, reuse saved host's deviceId
  // so this phone keeps its persistent trusted identity on paired PCs.
  const hosts = await listHosts();
  const recovered = hosts.find((h) => DEVICE_ID_RE.test(h.deviceId))?.deviceId;
  if (recovered) {
    await writeItem(DEVICE_ID_STORAGE_KEY, recovered);
    return recovered;
  }
  // 16 random bytes encoded in base64url -> 22 chars of [A-Za-z0-9_-]
  const id = b64u(randomBytes(16));
  await writeItem(DEVICE_ID_STORAGE_KEY, id);
  return id;
}

export function getDefaultDeviceName(): string {
  if (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string') {
    const ua = navigator.userAgent;
    if (/Android/i.test(ua)) return 'Android Device';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS Device';
    if (/Windows/i.test(ua)) return 'Windows Browser';
    if (/Mac/i.test(ua)) return 'Mac Browser';
    if (/Linux/i.test(ua)) return 'Linux Browser';
  }
  return 'CyberLink Client';
}

export async function getDeviceName(): Promise<string> {
  const saved = await readItem(DEVICE_NAME_STORAGE_KEY);
  return saved && saved.trim() ? saved.trim() : getDefaultDeviceName();
}

export async function setDeviceName(name: string): Promise<void> {
  const cleaned = name.trim().slice(0, 64);
  if (cleaned) {
    await writeItem(DEVICE_NAME_STORAGE_KEY, cleaned);
  }
}

export const hostStore = {
  list: listHosts,
  get: getHost,
  save: saveHost,
  remove: removeHost,
  getDeviceId,
  getDefaultDeviceName,
  getDeviceName,
  setDeviceName,
};
