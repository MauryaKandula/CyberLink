import { desktopCapturer, screen } from 'electron';
import type { MonitorInfo } from '../../../shared/protocol';
import type { Bounds } from './input';

export interface HostMonitor extends MonitorInfo {
  sourceId: string;
  physicalBounds: Bounds;
}

export async function listHostMonitors(): Promise<HostMonitor[]> {
  const displays = screen.getAllDisplays();
  const primaryId = screen.getPrimaryDisplay().id;
  let sources: Electron.DesktopCapturerSource[] = [];
  try {
    sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1, height: 1 },
    });
  } catch (err) {
    console.error('[monitors] desktopCapturer.getSources failed:', err);
  }

  return displays.map((d, idx) => {
    const phys = screen.dipToScreenRect(null, d.bounds);
    const match =
      sources.find((s) => s.display_id && String(s.display_id) === String(d.id)) ??
      sources[idx] ??
      sources[0];

    return {
      id: String(d.id),
      name: d.label || `Display ${idx + 1}${d.id === primaryId ? ' (Primary)' : ''}`,
      width: phys.width,
      height: phys.height,
      scale: d.scaleFactor || 1,
      primary: d.id === primaryId,
      sourceId: match?.id ?? `screen:${idx}:0`,
      physicalBounds: {
        x: phys.x,
        y: phys.y,
        width: phys.width,
        height: phys.height,
      },
    };
  });
}
