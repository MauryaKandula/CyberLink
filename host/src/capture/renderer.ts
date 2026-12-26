import { STREAM_PROFILES, type CtrlHostMsg, type HostStreamStats, type SignalBody, type StreamProfileId } from '../../../shared/protocol';
import { computeCaptureDimensions, tuneVideoSdp } from '../../../shared/sdpTuning';
import type { StreamStatsSnapshot } from '../main/types';

interface CaptureStartPayload {
  sessionId: string;
  sourceId: string;
  profile: StreamProfileId;
  audio: boolean;
  maxWidth?: number;
  maxHeight?: number;
  monitorWidth?: number;
  monitorHeight?: number;
  iceServers: Array<{ urls: string[]; username?: string; credential?: string }>;
}

interface BenchLoopbackRequest {
  sourceId: string;
  monitorWidth: number;
  monitorHeight: number;
  durationSec?: number;
}

interface CaptureBridge {
  onStartSession(cb: (payload: CaptureStartPayload) => void): void;
  onEndSession(cb: (sessionId: string) => void): void;
  onSignal(cb: (sessionId: string, body: SignalBody) => void): void;
  onSwitchProfile(cb: (sessionId: string, profile: StreamProfileId) => void): void;
  onSwitchMonitor(cb: (sessionId: string, sourceId: string, monitorWidth?: number, monitorHeight?: number) => void): void;
  onSendCtrl(cb: (sessionId: string, json: string) => void): void;
  onBenchLoopback(cb: (req: BenchLoopbackRequest) => void): void;
  sendBenchResult(result: unknown): void;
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
  monitorWidth?: number;
  monitorHeight?: number;
  pendingIce: RTCIceCandidateInit[];
  remoteSet: boolean;
  needsRenegotiate: boolean;
  statsTimer: number;
  statsInFlight: boolean;
  lastBytesSent: number;
  lastStatsTs: number;
  lastEncodeTime: number;
  lastFramesEncoded: number;
}

const sessions = new Map<string, PeerSession>();
const sessionGen = new Map<string, number>();

function nextGen(sessionId: string): number {
  const g = (sessionGen.get(sessionId) ?? 0) + 1;
  sessionGen.set(sessionId, g);
  return g;
}

function attachVideoTrackEnded(sessionId: string, track: MediaStreamTrack): void {
  track.onended = () => {
    api.log(`[capture] Video track ended unexpectedly for ${sessionId} (display disconnected?)`);
    cleanupSession(sessionId);
    api.sendSignal(sessionId, { k: 'bye', reason: 'capture-ended' });
  };
}

function profileVideoConstraints(
  profileId: StreamProfileId,
  maxWidth?: number,
  maxHeight?: number,
  monitorWidth?: number,
  monitorHeight?: number,
) {
  const dim = computeCaptureDimensions(profileId, {
    clientMaxWidth: maxWidth,
    clientMaxHeight: maxHeight,
    monitorWidth,
    monitorHeight,
  });
  return {
    maxWidth: dim.width,
    maxHeight: dim.height,
    maxFrameRate: dim.fps,
  };
}

async function acquireDesktopStream(
  sourceId: string,
  profileId: StreamProfileId,
  wantAudio: boolean,
  maxWidth?: number,
  maxHeight?: number,
  monitorWidth?: number,
  monitorHeight?: number,
): Promise<MediaStream> {
  const vc = profileVideoConstraints(profileId, maxWidth, maxHeight, monitorWidth, monitorHeight);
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

function tuneForProfile(sdp: string, profileId: StreamProfileId): string {
  const effectiveId: StreamProfileId = profileId === 'auto' ? 'balanced' : profileId;
  const p = STREAM_PROFILES[effectiveId];
  const audioBitrateKbps = effectiveId === 'saver' ? 48 : effectiveId === 'ghost' ? 96 : 128;
  return tuneVideoSdp(sdp, {
    startBitrateKbps: p.startBitrateKbps,
    minBitrateKbps: p.minBitrateKbps,
    maxBitrateKbps: p.maxBitrateKbps,
    audioBitrateKbps,
  });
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
      // 'detail' keeps desktop IDE/browser text razor crisp; 'motion' favors smoothness for 120Hz/low-bw
      track.contentHint = effectiveId === 'overdrive' || effectiveId === 'ghost' ? 'motion' : 'detail';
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
    params.encodings[0].scaleResolutionDownBy = 1;
    params.encodings[0].networkPriority = 'high';
    params.encodings[0].priority = 'high';
    params.degradationPreference =
      effectiveId === 'overdrive' || effectiveId === 'ghost'
        ? 'maintain-framerate'
        : effectiveId === 'balanced' || effectiveId === 'ultra'
          ? 'maintain-resolution'
          : 'balanced';
    await sender.setParameters(params);
  } catch (err) {
    api.log(`[capture] setParameters failed: ${String(err)}`);
  }
}

function cleanupSession(sessionId: string): void {
  nextGen(sessionId);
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
  const myGen = sessionGen.get(payload.sessionId) ?? 0;

  try {
    const stream = await acquireDesktopStream(
      payload.sourceId,
      payload.profile,
      payload.audio,
      payload.maxWidth,
      payload.maxHeight,
      payload.monitorWidth,
      payload.monitorHeight,
    );

    // Abort cleanly if session was ended/restarted while capture was initializing
    if ((sessionGen.get(payload.sessionId) ?? 0) !== myGen) {
      for (const t of stream.getTracks()) {
        try { t.stop(); } catch { /* ignore */ }
      }
      return;
    }

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      const settings = videoTrack.getSettings();
      api.log(
        `[capture] Stream acquired for ${payload.sessionId}: ${settings.width}x${settings.height} @ ${settings.frameRate}fps`,
      );
      attachVideoTrackEnded(payload.sessionId, videoTrack);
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
      monitorWidth: payload.monitorWidth,
      monitorHeight: payload.monitorHeight,
      pendingIce: [],
      remoteSet: false,
      needsRenegotiate: false,
      lastBytesSent: 0,
      lastStatsTs: 0,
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
              const now = typeof stat.timestamp === 'number' ? stat.timestamp : performance.now();
              const dt = ps.lastStatsTs > 0 && now > ps.lastStatsTs ? (now - ps.lastStatsTs) / 1000 : 0;
              const bytes = Number(stat.bytesSent ?? 0);
              const bitrateKbps = dt > 0 && ps.lastBytesSent > 0 ? Math.round(((bytes - ps.lastBytesSent) * 8) / dt / 1000) : null;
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
            const sObj = snap as StreamStatsSnapshot;
            if (ctrlDc.readyState === 'open') {
              const hostStats: HostStreamStats = {
                encoderImpl: sObj.encoderImplementation,
                powerEfficientEncoder: sObj.powerEfficientEncoder,
                encodeMs: sObj.encodeMs,
                qualityLimitationReason: sObj.qualityLimitationReason,
                fps: sObj.fps,
                bitrateKbps: sObj.bitrateKbps,
                width: sObj.width,
                height: sObj.height,
                framesDropped: sObj.framesDropped,
              };
              const msg: CtrlHostMsg = { k: 'streamStats', data: hostStats };
              try { ctrlDc.send(JSON.stringify(msg)); } catch { /* ignore */ }
            }
          }
        } catch { /* ignore */ } finally {
          ps.statsInFlight = false;
        }
      }, 2000),
    };

    sessions.set(payload.sessionId, ps);

    const rawOffer = await pc.createOffer();
    if ((sessionGen.get(payload.sessionId) ?? 0) !== myGen) {
      cleanupSession(payload.sessionId);
      return;
    }
    const tunedOfferSdp = rawOffer.sdp ? tuneForProfile(rawOffer.sdp, payload.profile) : '';
    await pc.setLocalDescription({ type: 'offer', sdp: tunedOfferSdp });
    if ((sessionGen.get(payload.sessionId) ?? 0) !== myGen) {
      cleanupSession(payload.sessionId);
      return;
    }
    await applyProfileToSender(videoSender, videoTrack, payload.profile);
    if (tunedOfferSdp) {
      const hasH264 = /H264/i.test(tunedOfferSdp);
      api.log(`[capture] Created tuned offer for ${payload.sessionId} (H264=${hasH264}, profile=${payload.profile})`);
      api.sendSignal(payload.sessionId, { k: 'offer', sdp: tunedOfferSdp });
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
    const tunedAnswerSdp = tuneForProfile(body.sdp, s.profile);
    await s.pc.setRemoteDescription({ type: 'answer', sdp: tunedAnswerSdp });
    s.remoteSet = true;
    for (const c of s.pendingIce) {
      try { await s.pc.addIceCandidate(c); } catch { /* ignore */ }
    }
    s.pendingIce = [];
    if (s.needsRenegotiate && s.pc.signalingState === 'stable') {
      s.needsRenegotiate = false;
      try {
        const rawOffer = await s.pc.createOffer();
        const tunedSdp = rawOffer.sdp ? tuneForProfile(rawOffer.sdp, s.profile) : '';
        await s.pc.setLocalDescription({ type: 'offer', sdp: tunedSdp });
        if (tunedSdp) api.sendSignal(sessionId, { k: 'offer', sdp: tunedSdp });
      } catch (err) {
        api.log(`[capture] Deferred profile renegotiation failed: ${String(err)}`);
      }
    }
  } else if (body.k === 'ice') {
    if (!body.candidate) return;
    if (!s.remoteSet) {
      s.pendingIce.push(body.candidate as RTCIceCandidateInit);
    } else {
      try { await s.pc.addIceCandidate(body.candidate as RTCIceCandidateInit); } catch { /* ignore */ }
    }
  } else if (body.k === 'restart') {
    try {
      const rawOffer = await s.pc.createOffer({ iceRestart: true });
      const tunedSdp = rawOffer.sdp ? tuneForProfile(rawOffer.sdp, s.profile) : '';
      await s.pc.setLocalDescription({ type: 'offer', sdp: tunedSdp });
      if (tunedSdp) api.sendSignal(sessionId, { k: 'offer', sdp: tunedSdp });
    } catch (err) {
      api.log(`[capture] ICE restart failed: ${String(err)}`);
    }
  }
});

api.onSwitchProfile(async (sessionId, profileId) => {
  const s = sessions.get(sessionId);
  if (!s) return;
  const prevProfile = s.profile;
  s.profile = profileId;
  const videoTrack = s.stream.getVideoTracks()[0];
  await applyProfileToSender(s.videoSender, videoTrack, profileId);
  if (videoTrack) {
    const vc = profileVideoConstraints(profileId, s.maxWidth, s.maxHeight, s.monitorWidth, s.monitorHeight);
    try {
      await videoTrack.applyConstraints({
        width: { max: vc.maxWidth },
        height: { max: vc.maxHeight },
        frameRate: { max: vc.maxFrameRate },
      });
    } catch { /* desktop track may ignore applyConstraints */ }
  }
  // Renegotiate SDP when bitrate envelope changes significantly
  const prevMax = STREAM_PROFILES[prevProfile === 'auto' ? 'balanced' : prevProfile].maxBitrateKbps;
  const nextMax = STREAM_PROFILES[profileId === 'auto' ? 'balanced' : profileId].maxBitrateKbps;
  if (prevMax !== nextMax) {
    if (s.pc.signalingState === 'stable' && s.remoteSet) {
      s.needsRenegotiate = false;
      try {
        const rawOffer = await s.pc.createOffer();
        const tunedSdp = rawOffer.sdp ? tuneForProfile(rawOffer.sdp, profileId) : '';
        await s.pc.setLocalDescription({ type: 'offer', sdp: tunedSdp });
        if (tunedSdp) api.sendSignal(sessionId, { k: 'offer', sdp: tunedSdp });
      } catch (err) {
        api.log(`[capture] Profile renegotiation failed: ${String(err)}`);
      }
    } else {
      s.needsRenegotiate = true;
    }
  }
});

api.onSwitchMonitor(async (sessionId, sourceId, monitorWidth, monitorHeight) => {
  const s = sessions.get(sessionId);
  if (!s || !s.videoSender) return;
  try {
    const nextMonW = monitorWidth ?? s.monitorWidth;
    const nextMonH = monitorHeight ?? s.monitorHeight;
    const newStream = await acquireDesktopStream(
      sourceId,
      s.profile,
      false,
      s.maxWidth,
      s.maxHeight,
      nextMonW,
      nextMonH,
    );
    const newTrack = newStream.getVideoTracks()[0];
    if (!newTrack) {
      for (const t of newStream.getTracks()) {
        try { t.stop(); } catch { /* ignore */ }
      }
      return;
    }
    attachVideoTrackEnded(sessionId, newTrack);
    const oldTrack = s.stream.getVideoTracks()[0];
    await s.videoSender.replaceTrack(newTrack);
    if (oldTrack) {
      oldTrack.onended = null;
      s.stream.removeTrack(oldTrack);
      oldTrack.stop();
    }
    s.stream.addTrack(newTrack);
    s.sourceId = sourceId;
    s.monitorWidth = nextMonW;
    s.monitorHeight = nextMonH;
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

api.onBenchLoopback(async (req) => {
  const durationSec = Math.max(3, Math.min(180, req.durationSec ?? 5));
  async function runProfile(profileId: StreamProfileId) {
    const stream = await acquireDesktopStream(
      req.sourceId,
      profileId,
      false,
      1920,
      1080,
      req.monitorWidth,
      req.monitorHeight,
    );
    const track = stream.getVideoTracks()[0];
    const trackSettings = track?.getSettings?.() ?? {};
    const pc1 = new RTCPeerConnection({ iceServers: [] });
    const pc2 = new RTCPeerConnection({ iceServers: [] });
    pc1.onicecandidate = (e) => e.candidate && void pc2.addIceCandidate(e.candidate).catch(() => {});
    pc2.onicecandidate = (e) => e.candidate && void pc1.addIceCandidate(e.candidate).catch(() => {});
    const vid = document.createElement('video');
    vid.autoplay = true;
    vid.muted = true;
    vid.playsInline = true;
    pc2.ontrack = (e) => {
      vid.srcObject = e.streams[0];
      void vid.play().catch(() => {});
      for (const r of pc2.getReceivers()) {
        if ('jitterBufferTarget' in r) {
          (r as RTCRtpReceiver & { jitterBufferTarget: number | null }).jitterBufferTarget = 0;
        }
        if ('playoutDelayHint' in r) {
          (r as RTCRtpReceiver & { playoutDelayHint: number }).playoutDelayHint = 0;
        }
      }
    };

    const sender = pc1.addTrack(track, stream);
    preferH264Codec(pc1);
    await applyProfileToSender(sender, track, profileId);
    const offer = await pc1.createOffer();
    const tunedOffer = offer.sdp ? tuneForProfile(offer.sdp, profileId) : '';
    await pc1.setLocalDescription({ type: 'offer', sdp: tunedOffer });
    await pc2.setRemoteDescription({ type: 'offer', sdp: tunedOffer });
    const answer = await pc2.createAnswer();
    await pc2.setLocalDescription(answer);
    const tunedAnswer = answer.sdp ? tuneForProfile(answer.sdp, profileId) : '';
    await pc1.setRemoteDescription({ type: 'answer', sdp: tunedAnswer });

    let prevBytes = 0;
    let prevTs = 0;
    let prevEncTime = 0;
    let prevFramesEnc = 0;
    let outStats: Record<string, unknown> | null = null;
    let inStats: Record<string, unknown> | null = null;
    let rttMs: number | null = null;

    for (let i = 0; i < durationSec; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const [s1, s2] = await Promise.all([pc1.getStats(), pc2.getStats()]);
      s1.forEach((st) => {
        if (st.type === 'outbound-rtp' && st.kind === 'video') {
          const dt = prevTs ? Math.max(0.1, (st.timestamp - prevTs) / 1000) : 1;
          const bytes = Number(st.bytesSent ?? 0);
          const br = prevBytes ? Math.round(((bytes - prevBytes) * 8) / dt / 1000) : null;
          const tEnc = Number(st.totalEncodeTime ?? 0);
          const fEnc = Number(st.framesEncoded ?? 0);
          const encMs = fEnc > prevFramesEnc && tEnc >= prevEncTime
            ? Number((((tEnc - prevEncTime) / (fEnc - prevFramesEnc)) * 1000).toFixed(2))
            : null;
          prevBytes = bytes;
          prevTs = st.timestamp || 0;
          prevEncTime = tEnc;
          prevFramesEnc = fEnc;
          outStats = {
            encoderImplementation: st.encoderImplementation ?? null,
            powerEfficientEncoder: typeof st.powerEfficientEncoder === 'boolean' ? st.powerEfficientEncoder : null,
            width: st.frameWidth ?? null,
            height: st.frameHeight ?? null,
            fps: st.framesPerSecond ?? null,
            bitrateKbps: br,
            encodeMs: encMs,
            framesEncoded: fEnc,
            framesDropped: st.framesDropped ?? 0,
            qualityLimitationReason: st.qualityLimitationReason ?? null,
          };
        }
        if (st.type === 'candidate-pair' && st.state === 'succeeded' && (st.nominated || st.selected)) {
          rttMs = typeof st.currentRoundTripTime === 'number'
            ? Number((st.currentRoundTripTime * 1000).toFixed(2))
            : null;
        }
      });
      s2.forEach((st) => {
        if (st.type === 'inbound-rtp' && st.kind === 'video') {
          const fDec = Number(st.framesDecoded ?? 0);
          const tDec = Number(st.totalDecodeTime ?? 0);
          const jbDelay = Number(st.jitterBufferDelay ?? 0);
          const jbEmit = Number(st.jitterBufferEmittedCount ?? 0);
          inStats = {
            decoderImplementation: st.decoderImplementation ?? null,
            powerEfficientDecoder: typeof st.powerEfficientDecoder === 'boolean' ? st.powerEfficientDecoder : null,
            width: st.frameWidth ?? null,
            height: st.frameHeight ?? null,
            fps: st.framesPerSecond ?? null,
            framesDecoded: fDec,
            framesDropped: st.framesDropped ?? 0,
            decodeMs: fDec > 0 ? Number(((tDec / fDec) * 1000).toFixed(2)) : null,
            jitterBufferMs: jbEmit > 0 ? Number(((jbDelay / jbEmit) * 1000).toFixed(2)) : null,
          };
        }
      });
    }

    pc1.close();
    pc2.close();
    track?.stop();
    vid.srcObject = null;
    return { profileId, trackSettings, out: outStats, in: inStats, rttMs };
  }

  try {
    const balanced = await runProfile('balanced');
    const overdrive = await runProfile('overdrive');
    api.sendBenchResult({ ok: true, results: [balanced, overdrive] });
  } catch (err) {
    api.sendBenchResult({ ok: false, error: String(err) });
  }
});
