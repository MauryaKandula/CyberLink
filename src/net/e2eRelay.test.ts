import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createRelayServer } from '../../server.ts';
import { SignalingCore, type SignalingSession } from '../../host/src/main/signaling.ts';
import { MemoryHostStore } from '../../host/src/main/store.ts';
import { RelayClient } from '../../host/src/main/relay.ts';
import type { SignalBody } from '../../shared/protocol.ts';
import { pairWithHost, type WebSocketConstructor } from './pairing.ts';
import { CyberLinkSession } from './CyberLinkSession.ts';
import { removeHost } from './hostStore.ts';

function createStubPeerConnection() {
  let remoteDesc: RTCSessionDescriptionInit | null = null;
  let localDesc: RTCSessionDescriptionInit | null = null;
  const pc = {
    iceConnectionState: 'new' as RTCIceConnectionState,
    ontrack: null as ((ev: unknown) => void) | null,
    ondatachannel: null as ((ev: unknown) => void) | null,
    onicecandidate: null as ((ev: unknown) => void) | null,
    oniceconnectionstatechange: null as (() => void) | null,
    getReceivers: () => [],
    getTransceivers: () => [],
    setRemoteDescription: async (desc: RTCSessionDescriptionInit) => {
      remoteDesc = desc;
    },
    get remoteDescription() {
      return remoteDesc;
    },
    createAnswer: async (): Promise<RTCSessionDescriptionInit> => ({
      type: 'answer',
      sdp: 'v=0\r\na=fingerprint:sha-256 BB:BB\r\n',
    }),
    setLocalDescription: async (desc: RTCSessionDescriptionInit) => {
      localDesc = desc;
    },
    get localDescription() {
      return localDesc;
    },
    addIceCandidate: async () => {},
    getStats: async () => new Map(),
    close: () => {},
  };
  return pc as unknown as RTCPeerConnection;
}

test('E2E relay: real pairWithHost + CyberLinkSession <-> server.ts /relay <-> RelayClient + SignalingCore', async () => {
  const relaySrv = createRelayServer({ serveDist: false });
  await new Promise<void>((resolve) => relaySrv.httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = relaySrv.httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const relayUrl = `ws://127.0.0.1:${port}/relay`;

  const store = new MemoryHostStore('E2E-RIG');
  const sessions = new Map<string, SignalingSession>();
  let hostSawStart = false;
  let hostSawAnswer = '';

  const signaling = new SignalingCore({
    store,
    approver: { requestApproval: async () => true },
    webRoot: null,
    iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
  });

  signaling.on('sessionOpen', (session: SignalingSession) => {
    sessions.set(session.sessionId, session);
  });
  signaling.on('sessionSignal', (sessionId: string, body: SignalBody) => {
    const sess = sessions.get(sessionId);
    if (body.k === 'start' && sess) {
      hostSawStart = true;
      sess.sendBody({ k: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 AA:AA\r\n' });
    } else if (body.k === 'answer') {
      hostSawAnswer = body.sdp;
    }
  });

  const relayClient = new RelayClient(signaling, () => store.getIdentity());
  relayClient.configure(relayUrl);

  // Wait for RelayClient to register hostId on server.ts
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('RelayClient connect timeout')), 4000);
    const check = () => {
      if (relayClient.status === 'connected') {
        clearTimeout(t);
        resolve();
      }
    };
    relayClient.on('status', check);
    check();
  });

  const { code } = signaling.generatePairCode();
  assert.ok(code);
  const hostId = store.getIdentity().hostId;
  const WsCtor = WebSocket as unknown as WebSocketConstructor;

  let savedHostId = '';
  try {
    // 1. Pair over relay (using unreachable direct URL to force relay path)
    const saved = await pairWithHost(
      {
        url: 'ws://127.0.0.1:1/signal',
        relayUrl,
        hostIdForRelay: hostId,
        pairCode: code,
        deviceName: 'E2E S24 Ultra',
        platform: 'android',
      },
      { WebSocketImpl: WsCtor },
    );
    savedHostId = saved.hostId;
    assert.equal(saved.hostId, hostId);
    assert.equal(saved.relayUrl, relayUrl);

    // 2. Connect CyberLinkSession over relay, complete mutual HMAC auth + sealed offer/answer
    const session = new CyberLinkSession(
      saved,
      { profile: 'balanced', audio: true },
      {
        WebSocketImpl: WsCtor,
        RTCPeerConnectionFactory: () => createStubPeerConnection(),
        fetchImpl: (async () => ({ ok: false })) as unknown as typeof fetch,
      },
    );

    const states: string[] = [];
    session.on('state', (s) => states.push(s));
    session.connect();

    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Timeout waiting for answer. States: ${states.join(',')}`)), 6000);
      const poll = setInterval(() => {
        if (hostSawStart && hostSawAnswer.includes('BB:BB')) {
          clearTimeout(t);
          clearInterval(poll);
          resolve();
        }
      }, 20);
    });

    assert.equal(session.path, 'relay');
    assert.ok(states.includes('negotiating'));
    session.disconnect('test-done');
    signaling.kickAll('test-done');
  } finally {
    if (savedHostId) await removeHost(savedHostId);
    relayClient.stop();
    await signaling.close();
    await relaySrv.close();
  }
});
