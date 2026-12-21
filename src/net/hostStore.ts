import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { b64u, randomBytes } from '../../shared/secureChannel.ts';
import type { SavedHost } from './types.ts';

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
    const res = await Preferences.get({ key });
    return res.value ?? null;
  }
  if (typeof globalThis.localStorage !== 'undefined') {
    try {
      return globalThis.localStorage.getItem(key);
    } catch {
      return memoryStore.get(key) ?? null;
    }
  }
  return memoryStore.get(key) ?? null;
}

async function writeItem(key: string, value: string): Promise<void> {
  if (isNative()) {
    await Preferences.set({ key, value });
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
    return parsed.filter(isValidSavedHost).sort((a, b) => (b.lastConnectedAt ?? b.pairedAt) - (a.lastConnectedAt ?? a.pairedAt));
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
