export interface NormalizedPoint {
  nx: number;
  ny: number;
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Applies ballistic trackpad acceleration to a raw pointer delta.
 * Returns integer/sub-pixel deltas suitable for ICyberLinkSession.relMove().
 */
export function applyTrackpadAcceleration(
  deltaX: number,
  deltaY: number,
  sensitivity: number = 1.5,
  accelerationEnabled: boolean = true
): { dx: number; dy: number } {
  const safeSens = Math.max(0.2, Math.min(5.0, sensitivity));
  const magnitude = Math.hypot(deltaX, deltaY);
  const accelMultiplier = accelerationEnabled
    ? 1 + Math.min(1.8, magnitude * 0.045)
    : 1;

  return {
    dx: deltaX * safeSens * accelMultiplier,
    dy: deltaY * safeSens * accelMultiplier,
  };
}

/**
 * Maps a client-space touch/pen coordinate onto normalized [0..1] desktop
 * coordinates inside a <video> rendered with `object-fit: contain`.
 * Because `getBoundingClientRect()` already incorporates CSS transforms on the
 * video or its wrapper, this works identically at 1x and under pinch-zoom/pan.
 */
export function mapLetterboxedPoint(
  clientX: number,
  clientY: number,
  videoRect: RectLike,
  videoWidth: number,
  videoHeight: number
): NormalizedPoint | null {
  if (videoRect.width <= 0 || videoRect.height <= 0) return null;

  let contentX = videoRect.left;
  let contentY = videoRect.top;
  let contentW = videoRect.width;
  let contentH = videoRect.height;

  if (videoWidth > 0 && videoHeight > 0) {
    const containerAspect = videoRect.width / videoRect.height;
    const videoAspect = videoWidth / videoHeight;
    if (videoAspect > containerAspect) {
      contentW = videoRect.width;
      contentH = videoRect.width / videoAspect;
      contentY = videoRect.top + (videoRect.height - contentH) / 2;
    } else {
      contentH = videoRect.height;
      contentW = videoRect.height * videoAspect;
      contentX = videoRect.left + (videoRect.width - contentW) / 2;
    }
  }

  const nx = Math.max(0, Math.min(1, (clientX - contentX) / contentW));
  const ny = Math.max(0, Math.min(1, (clientY - contentY) / contentH));
  return { nx, ny };
}

/**
 * Auto-formats a pairing code as XXXX-XXXX-XXXX-XXXX (up to 16 alphanumeric chars).
 */
export function formatPairCode(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 16);
  const parts: string[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    parts.push(clean.slice(i, i + 4));
  }
  return parts.join('-');
}

/**
 * Normalizes a user-entered host IP or WebSocket URL into a signaling ws(s):// URL.
 */
export function normalizeHostSignalUrl(input: string, defaultPort: number = 47800): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
      if (!u.pathname || u.pathname === '/') u.pathname = '/signal';
      return u.toString();
    } catch {
      return '';
    }
  }
  if (/^wss?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      if (!u.pathname || u.pathname === '/') u.pathname = '/signal';
      return u.toString();
    } catch {
      return trimmed;
    }
  }
  const hasPort = /:\d+$/.test(trimmed);
  const hostPort = hasPort ? trimmed : `${trimmed}:${defaultPort}`;
  return `ws://${hostPort}/signal`;
}
