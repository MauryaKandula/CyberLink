import { Capacitor, registerPlugin } from '@capacitor/core';

export interface DiscoveredLanHost {
  hostId: string;
  hostName: string;
  ip: string;
  port: number;
  hostVersion?: string;
  url: string;
}

interface LanDiscoveryPlugin {
  discover(opts?: { timeoutMs?: number; targetHostId?: string }): Promise<{ hosts: DiscoveredLanHost[] }>;
}

const LanDiscovery = registerPlugin<LanDiscoveryPlugin>('LanDiscovery');

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Broadcasts a UDP discovery probe on the local Wi-Fi subnet (port 47801).
 * Native Android only; gracefully returns [] on web/desktop browsers.
 */
export async function discoverLanHosts(timeoutMs = 500): Promise<DiscoveredLanHost[]> {
  if (!isNative()) return [];
  try {
    const res = await LanDiscovery.discover({ timeoutMs });
    return Array.isArray(res?.hosts) ? res.hosts : [];
  } catch {
    return [];
  }
}

/**
 * Attempts to locate a specific paired hostId on the local subnet after a DHCP/IP change.
 */
export async function discoverHostById(
  hostId: string,
  timeoutMs = 450,
): Promise<DiscoveredLanHost | null> {
  if (!isNative() || !hostId) return null;
  try {
    const res = await LanDiscovery.discover({ timeoutMs, targetHostId: hostId });
    const list = Array.isArray(res?.hosts) ? res.hosts : [];
    return list.find((h) => h.hostId === hostId) ?? null;
  } catch {
    return null;
  }
}
