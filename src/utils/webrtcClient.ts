/**
 * CyberLink WebRTC Peer & DataChannel Client
 *
 * Implements real browser RTCPeerConnection signaling over the CyberLink WebSocket
 * relay for hardware-accelerated H.264/VP9/AV1 screen streaming (where supported
 * by the host/browser GPU) and low-latency unreliable input channels.
 *
 * Note: Returns honest live stats from RTCPeerConnection.getStats() — zero fake metrics.
 */

export interface WebRtcLiveStats {
  connectionState: RTCPeerConnectionState;
  fps: number | null;
  width: number | null;
  height: number | null;
  rttMs: number | null;
  bitrateKbps: number | null;
  codec: string | null;
  packetLossPct: number | null;
}

export interface WebRtcSignalMessage {
  type: 'rtc:offer' | 'rtc:answer' | 'rtc:ice-candidate';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface WebRtcCallbacks {
  onSignal: (signal: WebRtcSignalMessage) => void;
  onRemoteStream?: (stream: MediaStream | null) => void;
  onStateChange?: (state: RTCPeerConnectionState) => void;
  onDataChannelMessage?: (payload: string, channel: 'input' | 'control') => void;
  onStats?: (stats: WebRtcLiveStats) => void;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

export class CyberLinkWebRtcClient {
  private pc: RTCPeerConnection | null = null;
  private inputChannel: RTCDataChannel | null = null;
  private controlChannel: RTCDataChannel | null = null;
  private statsTimer: number | null = null;
  private lastBytes: number = 0;
  private lastStatsTs: number = 0;
  private callbacks: WebRtcCallbacks;
  private iceServers: RTCIceServer[];

  constructor(callbacks: WebRtcCallbacks, iceServers?: RTCIceServer[]) {
    this.callbacks = callbacks;
    this.iceServers = iceServers && iceServers.length > 0 ? iceServers : DEFAULT_ICE_SERVERS;
  }

  updateIceServers(iceServers: RTCIceServer[]) {
    if (Array.isArray(iceServers) && iceServers.length > 0) {
      this.iceServers = iceServers;
    }
  }

  private ensurePeer(): RTCPeerConnection {
    if (this.pc) return this.pc;

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 4,
    });

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.callbacks.onSignal({
          type: 'rtc:ice-candidate',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onicecandidateerror = () => {
      // Ignore unreachable STUN/TURN candidate probes in restricted networks
    };

    pc.ontrack = (event) => {
      const stream = event.streams?.[0] || null;
      this.callbacks.onRemoteStream?.(stream);
    };

    pc.ondatachannel = (event) => {
      this.attachChannel(event.channel);
    };

    pc.onconnectionstatechange = () => {
      this.callbacks.onStateChange?.(pc.connectionState);
      if (pc.connectionState === 'connected') {
        this.startStatsPolling();
      } else if (
        pc.connectionState === 'disconnected' ||
        pc.connectionState === 'failed' ||
        pc.connectionState === 'closed'
      ) {
        this.stopStatsPolling();
      }
    };

    this.pc = pc;
    return pc;
  }

  private attachChannel(channel: RTCDataChannel) {
    const kind: 'input' | 'control' = channel.label === 'input' ? 'input' : 'control';
    if (kind === 'input') this.inputChannel = channel;
    else this.controlChannel = channel;

    channel.onmessage = (e) => {
      if (typeof e.data === 'string') {
        this.callbacks.onDataChannelMessage?.(e.data, kind);
      }
    };
  }

  async startHostBroadcast(
    stream: MediaStream,
    maxBitrateKbps: number = 15000
  ): Promise<void> {
    const pc = this.ensurePeer();

    // Unreliable ordered=false channel for ultra-low-latency pointer deltas
    const inputCh = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
    this.attachChannel(inputCh);

    // Reliable ordered channel for keys, clicks, clipboard, control events
    const controlCh = pc.createDataChannel('control', { ordered: true });
    this.attachChannel(controlCh);

    for (const track of stream.getTracks()) {
      const sender = pc.addTrack(track, stream);
      if (track.kind === 'video') {
        try {
          track.contentHint = 'motion';
          const params = sender.getParameters();
          if (params.encodings && params.encodings.length > 0) {
            params.encodings[0].maxBitrate = maxBitrateKbps * 1000;
            await sender.setParameters(params);
          }
        } catch {
          // Some browsers ignore setParameters prior to negotiation
        }
      }
    }

    const offer = await pc.createOffer({
      offerToReceiveAudio: false,
      offerToReceiveVideo: false,
    });
    await pc.setLocalDescription(offer);
    this.callbacks.onSignal({ type: 'rtc:offer', sdp: offer });
  }

  async handleSignal(signal: WebRtcSignalMessage): Promise<void> {
    const pc = this.ensurePeer();
    if (signal.type === 'rtc:offer' && signal.sdp) {
      await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.callbacks.onSignal({ type: 'rtc:answer', sdp: answer });
    } else if (signal.type === 'rtc:answer' && signal.sdp) {
      await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
    } else if (signal.type === 'rtc:ice-candidate' && signal.candidate) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
      } catch {
        // Ignore stale candidates from prior negotiation
      }
    }
  }

  sendInput(payload: string): boolean {
    if (this.inputChannel && this.inputChannel.readyState === 'open') {
      this.inputChannel.send(payload);
      return true;
    }
    return false;
  }

  sendControl(payload: string): boolean {
    if (this.controlChannel && this.controlChannel.readyState === 'open') {
      this.controlChannel.send(payload);
      return true;
    }
    return false;
  }

  async restartIce(): Promise<void> {
    if (!this.pc) return;
    try {
      const offer = await this.pc.createOffer({ iceRestart: true });
      await this.pc.setLocalDescription(offer);
      this.callbacks.onSignal({ type: 'rtc:offer', sdp: offer });
    } catch {
      // Peer not ready for restart
    }
  }

  private startStatsPolling() {
    this.stopStatsPolling();
    this.statsTimer = window.setInterval(async () => {
      if (!this.pc) return;
      try {
        const report = await this.pc.getStats();
        let fps: number | null = null;
        let width: number | null = null;
        let height: number | null = null;
        let rttMs: number | null = null;
        let bitrateKbps: number | null = null;
        let codec: string | null = null;
        let packetLossPct: number | null = null;
        const codecs = new Map<string, string>();

        report.forEach((stat) => {
          if (stat.type === 'codec' && stat.mimeType) {
            codecs.set(stat.id, String(stat.mimeType));
          }
          if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
            if (typeof stat.framesPerSecond === 'number') fps = Math.round(stat.framesPerSecond);
            if (typeof stat.frameWidth === 'number') width = stat.frameWidth;
            if (typeof stat.frameHeight === 'number') height = stat.frameHeight;
            if (stat.codecId) codec = codecs.get(stat.codecId) || null;
            const lost = Number(stat.packetsLost) || 0;
            const recv = Number(stat.packetsReceived) || 0;
            if (lost + recv > 0) {
              packetLossPct = Number(((lost / (lost + recv)) * 100).toFixed(2));
            }
            const bytes = Number(stat.bytesReceived) || 0;
            const now = Number(stat.timestamp) || Date.now();
            if (this.lastStatsTs > 0 && now > this.lastStatsTs && bytes >= this.lastBytes) {
              bitrateKbps = Math.round(((bytes - this.lastBytes) * 8) / (now - this.lastStatsTs));
            }
            this.lastBytes = bytes;
            this.lastStatsTs = now;
          }
          if (stat.type === 'candidate-pair' && stat.state === 'succeeded') {
            if (typeof stat.currentRoundTripTime === 'number') {
              rttMs = Math.round(stat.currentRoundTripTime * 1000);
            }
          }
        });

        this.callbacks.onStats?.({
          connectionState: this.pc.connectionState,
          fps,
          width,
          height,
          rttMs,
          bitrateKbps,
          codec,
          packetLossPct,
        });
      } catch {
        // Ignore transient getStats errors
      }
    }, 1000);
  }

  private stopStatsPolling() {
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  close() {
    this.stopStatsPolling();
    this.inputChannel?.close();
    this.controlChannel?.close();
    this.pc?.close();
    this.inputChannel = null;
    this.controlChannel = null;
    this.pc = null;
    this.lastBytes = 0;
    this.lastStatsTs = 0;
  }
}
