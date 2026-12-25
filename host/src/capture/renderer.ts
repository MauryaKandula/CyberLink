import { STREAM_PROFILES, type SignalBody, type StreamProfileId } from '../../../shared/protocol';
import type { StreamStatsSnapshot } from '../main/types';

interface CaptureStartPayload {
  sessionId: string;
  sourceId: string;
  profile: StreamProfileId;
  audio: boolean;
  maxWidth?: number;
  maxHeight?: number;
  iceServers: Array<{ urls: string[]; username?: string; credential?: string }>;
}

interface CaptureBridge {
  onStartSession(cb: (payload: CaptureStartPayload) => void): void;
  onEndSession(cb: (sessionId: string) => void): void;
  onSignal(cb: (sessionId: string, body: SignalBody) => void): void;
  onSwitchProfile(cb: (sessionId: string, profile: StreamProfileId) => void): void;
  onSwitchMonitor(cb: (sessionId: string, sourceId: string) => void): void;
  onSendCtrl(cb: (sessionId: string, json: string) => void): void;
  sendSignal(sessionId: string, body: SignalBody): void;
  sendCtrlMsg(sessionId: string, json: string): void;
  sendCtrlOpen(sessionId: string): void;
  sendInputFrame(sessionId: string, buf: ArrayBuffer): void;
  sendFileText(sessionId: string, text: string): void;
  sendFileBin(sessionId: string, buf: ArrayBuffer): void;
  sendStats(sessionId: string, stats: StreamStatsSnapshot): void;
  log(msg: string): void;
}

declare global {
  interface Window {
    cyberlinkCapture: CaptureBridge;
  }
}

const api = window.cyberlinkCapture;

interface PeerSession {
  sessionId: string;
  pc: RTCPeerConnection;
  stream: MediaStream;
  videoSender: RTCRtpSender | null;
  ctrlDc: RTCDataChannel;
  profile: StreamProfileId;
  sourceId: string;
  maxWidth?: number;
  maxHeight?: number;
  pendingIce: RTCIceCandidateInit[];
  remoteSet: boolean;
  statsTimer: number;
  statsInFlight: boolean;
  lastBytesSent: number;
  lastStatsTs: number;
  lastEncodeTime: number;
  lastFramesEncoded: number;
}

const sessions = new Map<string, PeerSession>();

function profileVideoConstraints(profileId: StreamProfileId, maxWidth?: number, maxHeight?: number) {
  const p = STREAM_PROFILES[profileId];
  const h = maxHeight ? Math.min(p.maxHeight, maxHeight) : p.maxHeight;
  const w = maxWidth ? Math.min(Math.round((h * 16) / 9), maxWidth) : Math.round((h * 16) / 9);
  return {
    maxWidth: Math.max(640, w),
    maxHeight: Math.max(360, h),
    maxFrameRate: p.fps,
  };
}

async function acquireDesktopStream(
  sourceId: string,
  profileId: StreamProfileId,
  wantAudio: boolean,
  maxWidth?: number,
  maxHeight?: number,
): Promise<MediaStream> {
  const vc = profileVideoConstraints(profileId, maxWidth, maxHeight);
  const videoMandatory: Record<string, unknown> = {
    chromeMediaSource: 'desktop',
    chromeMediaSourceId: sourceId,
    maxWidth: vc.maxWidth,
    maxHeight: vc.maxHeight,
    maxFrameRate: vc.maxFrameRate,
  };

  if (wantAudio) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { mandatory: videoMandatory } as unknown as MediaTrackConstraints,
        audio: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: sourceId,
          },
        } as unknown as MediaTrackConstraints,
      });
    } catch (err) {
      api.log(`[capture] Audio loopback unavailable, falling back to video-only: ${String(err)}`);
    }
  }

  return navigator.mediaDevices.getUserMedia({
    video: { mandatory: videoMandatory } as unknown as MediaTrackConstraints,
    audio: false,
  });
}

function preferH264Codec(pc: RTCPeerConnection): void {
  const caps = RTCRtpSender.getCapabilities('video');
  if (!caps) return;
  const h264All = caps.codecs.filter((c) => c.mimeType.toLowerCase() === 'video/h264');
  const h264Rank = (c: { sdpFmtpLine?: string }): number => {
    const f = (c.sdpFmtpLine ?? '').toLowerCase();
    if (f.includes('profile-level-id=42e0')) return 0; // Constrained Baseline (lowest decode latency, widest HW support)
    if (f.includes('profile-level-id=4d00')) return 1; // Main
    if (f.includes('profile-level-id=6400')) return 2; // High
    return 3;
  };
  const h264 = [...h264All].sort((a, b) => h264Rank(a) - h264Rank(b));
  const vp9 = caps.codecs.filter((c) => c.mimeType.toLowerCase() === 'video/vp9');
  const vp8 = caps.codecs.filter((c) => c.mimeType.toLowerCase() === 'video/vp8');
  const rest = caps.codecs.filter((c) => {
    const m = c.mimeType.toLowerCase();
    return m !== 'video/h264' && m !== 'video/vp9' && m !== 'video/vp8';
  });
  const ordered = [...h264, ...vp9, ...vp8, ...rest];
  for (const t of pc.getTransceivers()) {
    if (t.sender.track?.kind === 'video' && typeof t.setCodecPreferences === 'function') {
      try {
        t.setCodecPreferences(ordered);
      } catch (err) {
        api.log(`[capture] setCodecPreferences failed: ${String(err)}`);
      }
    }
  }
}

async function applyProfileToSender(
  sender: RTCRtpSender | null,
  track: MediaStreamTrack | undefined,
  profileId: StreamProfileId,
): Promise<void> {
  const effectiveId: StreamProfileId = profileId === 'auto' ? 'balanced' : profileId;
  const p = STREAM_PROFILES[effectiveId];
  if (track) {
    try {
      track.contentHint = effectiveId === 'ultra' || effectiveId === 'saver' ? 'detail' : 'motion';
    } catch { /* ignore */ }
  }
  if (!sender) return;
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].maxBitrate = p.maxBitrateKbps * 1000;
    params.encodings[0].maxFramerate = p.fps;
    params.degradationPreference =
      effectiveId === 'overdrive' || effectiveId === 'balanced' || effectiveId === 'ghost'
        ? 'maintain-framerate'
        : effectiveId === 'saver' || effectiveId === 'ultra'
          ? 'maintain-resolution'
          : 'balanced';
    await sender.setParameters(params);
  } catch (err) {
    api.log(`[capture] setParameters failed: ${String(err)}`);
  }
}

function cleanupSession(sessionId: string): void {
  const s = sessions.get(sessionId);
  if (!s) return;
  sessions.delete(sessionId);
  clearInterval(s.statsTimer);
  try { s.pc.close(); } catch { /* ignore */ }
  for (const t of s.stream.getTracks()) {
    try { t.stop(); } catch { /* ignore */ }
  }
}

api.onStartSession(async (payload) => {
  cleanupSession(payload.sessionId);

  try {
    const stream = await acquireDesktopStream(
      payload.sourceId,
      payload.profile,
      payload.audio,
      payload.maxWidth,
      payload.maxHeight,
    );

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      const settings = videoTrack.getSettings();
      api.log(
        `[capture] Stream acquired for ${payload.sessionId}: ${settings.width}x${settings.height} @ ${settings.frameRate}fps`,
      );
      videoTrack.onended = () => {
        api.log(`[capture] Video track ended unexpectedly for ${payload.sessionId} (display disconnected?)`);
        cleanupSession(payload.sessionId);
        api.sendSignal(payload.sessionId, { k: 'bye', reason: 'capture-ended' });
      };
    }

    const pc = new RTCPeerConnection({ iceServers: payload.iceServers });

    // Data channels (host is offerer)
    const inputDc = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
    inputDc.binaryType = 'arraybuffer';
    inputDc.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        api.sendInputFrame(payload.sessionId, ev.data);
      } else if (ArrayBuffer.isView(ev.data)) {
        const view = ev.data as ArrayBufferView;
        const copy = new Uint8Array(view.byteLength);
        copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
        api.sendInputFrame(payload.sessionId, copy.buffer);
      }
    };

    const ctrlDc = pc.createDataChannel('ctrl', { ordered: true });
    ctrlDc.onopen = () => {
      api.sendCtrlOpen(payload.sessionId);
    };
    ctrlDc.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        api.sendCtrlMsg(payload.sessionId, ev.data);
      }
    };

    const fileDc = pc.createDataChannel('file', { ordered: true });
    fileDc.binaryType = 'arraybuffer';
    fileDc.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        api.sendFileText(payload.sessionId, ev.data);
      } else if (ev.data instanceof ArrayBuffer) {
        api.sendFileBin(payload.sessionId, ev.data);
      }
    };

    let videoSender: RTCRtpSender | null = null;
    for (const track of stream.getTracks()) {
      const sender = pc.addTrack(track, stream);
      if (track.kind === 'video') {
        videoSender = sender;
      }
    }

    preferH264Codec(pc);
    await applyProfileToSender(videoSender, videoTrack, payload.profile);

    pc.onicecandidate = (ev) => {
      api.sendSignal(payload.sessionId, {
        k: 'ice',
        candidate: ev.candidate ? ev.candidate.toJSON() : null,
      });
    };

    pc.oniceconnectionstatechange = () => {
      api.log(`[capture] ICE state (${payload.sessionId}): ${pc.iceConnectionState}`);
    };

    const ps: PeerSession = {
      sessionId: payload.sessionId,
      pc,
      stream,
      videoSender,
      ctrlDc,
      profile: payload.profile,
      sourceId: payload.sourceId,
      maxWidth: payload.maxWidth,
      maxHeight: payload.maxHeight,
      pendingIce: [],
      remoteSet: false,
      lastBytesSent: 0,
      lastStatsTs: Date.now(),
      lastEncodeTime: 0,
      lastFramesEncoded: 0,
      statsInFlight: false,
      statsTimer: window.setInterval(async () => {
        if (pc.connectionState === 'closed' || ps.statsInFlight) return;
        ps.statsInFlight = true;
        try {
          const report = await pc.getStats();
          let snap: StreamStatsSnapshot | null = null;
          report.forEach((stat) => {
            if (stat.type === 'outbound-rtp' && stat.kind === 'video') {
              const now = Date.now();
              const dt = Math.max(0.1, (now - ps.lastStatsTs) / 1000);
              const bytes = Number(stat.bytesSent ?? 0);
              const bitrateKbps = ps.lastBytesSent > 0 ? Math.round(((bytes - ps.lastBytesSent) * 8) / dt / 1000) : null;
              ps.lastBytesSent = bytes;
              ps.lastStatsTs = now;

              const totalEnc = typeof stat.totalEncodeTime === 'number' ? stat.totalEncodeTime : 0;
              const framesEnc = typeof stat.framesEncoded === 'number' ? stat.framesEncoded : 0;
              let encodeMs: number | null = null;
              if (framesEnc > ps.lastFramesEncoded && totalEnc >= ps.lastEncodeTime) {
                encodeMs = Number((((totalEnc - ps.lastEncodeTime) / (framesEnc - ps.lastFramesEncoded)) * 1000).toFixed(2));
              }
              ps.lastEncodeTime = totalEnc;
              ps.lastFramesEncoded = framesEnc;

              snap = {
                encoderImplementation: (stat.encoderImplementation as string | undefined) ?? null,
                powerEfficientEncoder:
                  typeof stat.powerEfficientEncoder === 'boolean' ? stat.powerEfficientEncoder : null,
                fps: typeof stat.framesPerSecond === 'number' ? Math.round(stat.framesPerSecond) : null,
                bitrateKbps,
                width: typeof stat.frameWidth === 'number' ? stat.frameWidth : null,
                height: typeof stat.frameHeight === 'number' ? stat.frameHeight : null,
                encodeMs,
                qualityLimitationReason:
                  typeof stat.qualityLimitationReason === 'string' ? stat.qualityLimitationReason : null,
                framesDropped: typeof stat.framesDropped === 'number' ? stat.framesDropped : null,
              };
            }
          });
          if (snap) {
            api.sendStats(payload.sessionId, snap);
          }
        } catch { /* ignore */ } finally {
          ps.statsInFlight = false;
        }
      }, 2000),
    };

    sessions.set(payload.sessionId, ps);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await applyProfileToSender(videoSender, videoTrack, payload.profile);
    if (offer.sdp) {
      const hasH264 = /H264/i.test(offer.sdp);
      api.log(`[capture] Created offer for ${payload.sessionId} (H264=${hasH264})`);
      api.sendSignal(payload.sessionId, { k: 'offer', sdp: offer.sdp });
    }
  } catch (err) {
    api.log(`[capture] Failed to start session ${payload.sessionId}: ${String(err)}`);
    api.sendSignal(payload.sessionId, { k: 'bye', reason: 'capture-failed' });
  }
});

api.onEndSession((sessionId) => {
  cleanupSession(sessionId);
});

api.onSignal(async (sessionId, body) => {
  const s = sessions.get(sessionId);
  if (!s) return;

  if (body.k === 'answer') {
    await s.pc.setRemoteDescription({ type: 'answer', sdp: body.sdp });
    s.remoteSet = true;
    for (const c of s.pendingIce) {
      try { await s.pc.addIceCandidate(c); } catch { /* ignore */ }
    }
    s.pendingIce = [];
  } else if (body.k === 'ice') {
    if (!body.candidate) return;
    if (!s.remoteSet) {
      s.pendingIce.push(body.candidate as RTCIceCandidateInit);
    } else {
      try { await s.pc.addIceCandidate(body.candidate as RTCIceCandidateInit); } catch { /* ignore */ }
    }
  } else if (body.k === 'restart') {
    try {
      const offer = await s.pc.createOffer({ iceRestart: true });
      await s.pc.setLocalDescription(offer);
      if (offer.sdp) api.sendSignal(sessionId, { k: 'offer', sdp: offer.sdp });
    } catch (err) {
      api.log(`[capture] ICE restart failed: ${String(err)}`);
    }
  }
});

api.onSwitchProfile(async (sessionId, profileId) => {
  const s = sessions.get(sessionId);
  if (!s) return;
  s.profile = profileId;
  const videoTrack = s.stream.getVideoTracks()[0];
  await applyProfileToSender(s.videoSender, videoTrack, profileId);
  if (videoTrack) {
    const vc = profileVideoConstraints(profileId, s.maxWidth, s.maxHeight);
    try {
      await videoTrack.applyConstraints({
        width: { max: vc.maxWidth },
        height: { max: vc.maxHeight },
        frameRate: { max: vc.maxFrameRate },
      });
    } catch { /* desktop track may ignore applyConstraints */ }
  }
});

api.onSwitchMonitor(async (sessionId, sourceId) => {
  const s = sessions.get(sessionId);
  if (!s || !s.videoSender) return;
  try {
    const newStream = await acquireDesktopStream(sourceId, s.profile, false, s.maxWidth, s.maxHeight);
    const newTrack = newStream.getVideoTracks()[0];
    if (!newTrack) return;
    const oldTrack = s.stream.getVideoTracks()[0];
    await s.videoSender.replaceTrack(newTrack);
    if (oldTrack) {
      s.stream.removeTrack(oldTrack);
      oldTrack.stop();
    }
    s.stream.addTrack(newTrack);
    s.sourceId = sourceId;
    await applyProfileToSender(s.videoSender, newTrack, s.profile);
  } catch (err) {
    api.log(`[capture] Switch monitor failed: ${String(err)}`);
  }
});

api.onSendCtrl((sessionId, json) => {
  const s = sessions.get(sessionId);
  if (!s || s.ctrlDc.readyState !== 'open') return;
  try {
    s.ctrlDc.send(json);
  } catch { /* ignore */ }
});
