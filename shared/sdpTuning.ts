import { STREAM_PROFILES, type StreamProfileId } from './protocol.ts';

export interface SdpBitrateOptions {
  startBitrateKbps: number;
  minBitrateKbps: number;
  maxBitrateKbps: number;
  audioBitrateKbps?: number;
}

const VIDEO_CODEC_RE = /^(h264|vp8|vp9|h265|hevc|av1)$/i;

function mergeFmtpParams(existing: string, additions: Record<string, string | number>): string {
  const tokens = existing
    .split(';')
    .map((t) => t.trim())
    .filter(Boolean);
  const map = new Map<string, string>();
  const order: string[] = [];

  for (const tok of tokens) {
    const eq = tok.indexOf('=');
    if (eq > 0) {
      const k = tok.slice(0, eq).trim();
      const v = tok.slice(eq + 1).trim();
      if (!map.has(k)) order.push(k);
      map.set(k, v);
    } else if (!map.has(tok)) {
      order.push(tok);
      map.set(tok, '');
    }
  }

  for (const [k, v] of Object.entries(additions)) {
    const strVal = String(v);
    if (!map.has(k)) order.push(k);
    map.set(k, strVal);
  }

  return order
    .map((k) => {
      const v = map.get(k) ?? '';
      return v === '' ? k : `${k}=${v}`;
    })
    .join(';');
}

/**
 * Tunes WebRTC SDP for immediate low-latency streaming without corrupting
 * DTLS fingerprints, ICE credentials, or unrelated media sections.
 *
 * Apply to BOTH the outgoing offer AND incoming answer on the sender so
 * Chromium's libwebrtc BWE starts near `startBitrateKbps` instead of 300 kbps.
 */
export function tuneVideoSdp(sdp: string, opts: SdpBitrateOptions): string {
  if (!sdp || typeof sdp !== 'string') return sdp;

  const lineBreak = sdp.includes('\r\n') ? '\r\n' : '\n';
  const hadTrailingBreak = sdp.endsWith(lineBreak);
  const lines = sdp.split(/\r?\n/);
  if (hadTrailingBreak && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const maxKbps = Math.max(250, Math.round(opts.maxBitrateKbps));
  const minKbps = Math.max(100, Math.min(maxKbps, Math.round(opts.minBitrateKbps)));
  const startKbps = Math.max(minKbps, Math.min(maxKbps, Math.round(opts.startBitrateKbps)));

  // Identify media sections
  const sections: Array<{ kind: string; start: number; end: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('m=')) {
      const kind = l.slice(2).split(' ')[0] ?? '';
      if (sections.length > 0) sections[sections.length - 1].end = i;
      sections.push({ kind, start: i, end: lines.length });
    }
  }

  const out: string[] = [];
  let cursor = 0;

  for (const sec of sections) {
    while (cursor < sec.start) {
      out.push(lines[cursor++]);
    }
    const secLines = lines.slice(sec.start, sec.end);
    cursor = sec.end;

    if (sec.kind === 'video') {
      const videoPts = new Set<string>();
      const fmtpLineIndex = new Map<string, number>();

      for (let i = 0; i < secLines.length; i++) {
        const rm = /^a=rtpmap:(\d+)\s+([A-Za-z0-9-]+)\//i.exec(secLines[i]);
        if (rm && VIDEO_CODEC_RE.test(rm[2])) {
          videoPts.add(rm[1]);
        }
        const fm = /^a=fmtp:(\d+)\s+(.*)$/.exec(secLines[i]);
        if (fm) {
          fmtpLineIndex.set(fm[1], i);
        }
      }

      const bitrateAdditions = {
        'x-google-min-bitrate': minKbps,
        'x-google-start-bitrate': startKbps,
        'x-google-max-bitrate': maxKbps,
      };

      const filtered: string[] = [];
      let cLineIdx = -1;
      for (const l of secLines) {
        if (/^b=(AS|TIAS):/i.test(l)) continue;
        const fm = /^a=fmtp:(\d+)\s+(.*)$/.exec(l);
        if (fm && videoPts.has(fm[1])) {
          filtered.push(`a=fmtp:${fm[1]} ${mergeFmtpParams(fm[2], bitrateAdditions)}`);
          continue;
        }
        if (l.startsWith('c=') && cLineIdx < 0) {
          cLineIdx = filtered.length;
        }
        filtered.push(l);
      }

      // Inject b=AS & b=TIAS immediately after c= (RFC 4566 order)
      const insertAt = cLineIdx >= 0 ? cLineIdx + 1 : 1;
      filtered.splice(insertAt, 0, `b=AS:${maxKbps}`, `b=TIAS:${maxKbps * 1000}`);

      // For any video codec pt without an existing a=fmtp line, append one after its rtpmap
      const withMissingFmtp: string[] = [];
      for (const l of filtered) {
        withMissingFmtp.push(l);
        const rm = /^a=rtpmap:(\d+)\s+([A-Za-z0-9-]+)\//i.exec(l);
        if (rm && videoPts.has(rm[1]) && !fmtpLineIndex.has(rm[1])) {
          withMissingFmtp.push(`a=fmtp:${rm[1]} ${mergeFmtpParams('', bitrateAdditions)}`);
        }
      }

      out.push(...withMissingFmtp);
    } else if (sec.kind === 'audio') {
      const opusPts = new Set<string>();
      for (const l of secLines) {
        const rm = /^a=rtpmap:(\d+)\s+opus\//i.exec(l);
        if (rm) opusPts.add(rm[1]);
      }
      const audioAdditions: Record<string, string | number> = {
        minptime: 10,
        useinbandfec: 1,
      };
      if (opts.audioBitrateKbps && opts.audioBitrateKbps > 0) {
        audioAdditions.maxaveragebitrate = Math.round(opts.audioBitrateKbps * 1000);
      }
      for (const l of secLines) {
        const fm = /^a=fmtp:(\d+)\s+(.*)$/.exec(l);
        if (fm && opusPts.has(fm[1])) {
          out.push(`a=fmtp:${fm[1]} ${mergeFmtpParams(fm[2], audioAdditions)}`);
        } else {
          out.push(l);
        }
      }
    } else {
      out.push(...secLines);
    }
  }

  while (cursor < lines.length) {
    out.push(lines[cursor++]);
  }

  return out.join(lineBreak) + (hadTrailingBreak ? lineBreak : '');
}

export interface CaptureDimensionOptions {
  clientMaxWidth?: number;
  clientMaxHeight?: number;
  monitorWidth?: number;
  monitorHeight?: number;
}

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

/**
 * Computes optimal desktop capture constraints for a profile while:
 * 1. Normalizing phone client bounds to landscape (fixes portrait crusher bug!).
 * 2. Preserving native monitor aspect ratio (including 16:10 like 1920x1200).
 * 3. Avoiding unnecessary downscaling blur when monitor <= profile ceiling.
 */
export function computeCaptureDimensions(
  profileId: StreamProfileId,
  opts: CaptureDimensionOptions = {},
): { width: number; height: number; fps: number } {
  const effectiveId: StreamProfileId = profileId === 'auto' ? 'balanced' : profileId;
  const p = STREAM_PROFILES[effectiveId];

  const monW = opts.monitorWidth && opts.monitorWidth > 0 ? opts.monitorWidth : 1920;
  const monH = opts.monitorHeight && opts.monitorHeight > 0 ? opts.monitorHeight : 1080;
  const aspect = monW / monH;

  // Normalize client dimensions to landscape so a portrait phone never crushes capture width
  const clientLong =
    opts.clientMaxWidth && opts.clientMaxHeight
      ? Math.max(opts.clientMaxWidth, opts.clientMaxHeight)
      : opts.clientMaxWidth || 0;
  const clientShort =
    opts.clientMaxWidth && opts.clientMaxHeight
      ? Math.min(opts.clientMaxWidth, opts.clientMaxHeight)
      : opts.clientMaxHeight || 0;

  // For 16:10 monitors (e.g. 1920x1200), allow native 1:1 height on >=1080p profiles to prevent scaling blur
  let capH: number = p.maxHeight;
  if (p.maxHeight === 1080 && monW <= 1920 && monH <= 1200) {
    capH = Math.max(capH, monH);
  }

  let targetH = Math.min(monH, capH);
  let targetW = Math.round(targetH * aspect);

  // Respect client cap ONLY if client explicitly reports a smaller landscape display (>=1080p profiles keep full 1080p floor)
  if (clientLong >= 1280 && clientShort >= 720 && p.maxHeight < 1080) {
    if (targetH > clientShort) {
      targetH = Math.min(targetH, clientShort);
      targetW = Math.round(targetH * aspect);
    }
    if (targetW > clientLong) {
      targetW = clientLong;
      targetH = Math.round(targetW / aspect);
    }
  }

  return {
    width: Math.max(640, even(targetW)),
    height: Math.max(360, even(targetH)),
    fps: p.fps,
  };
}
