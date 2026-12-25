import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { DEFAULT_PERMISSIONS } from '../../shared/protocol.ts';
import { b64u, shortFingerprint } from '../../shared/secureChannel.ts';
import { createRelayServer } from '../../server.ts';
import { SignalingCore, type SignalingSession } from '../../host/src/main/signaling.ts';
import { MemoryHostStore } from '../../host/src/main/store.ts';
import { CyberLinkSession } from './CyberLinkSession.ts';
import type { WebSocketConstructor } from './pairing.ts';
import type { SavedHost, SessionError } from './types.ts';

function createStubPeerConnection() {
  let remoteDesc: RTCSessionDescriptionInit | null = null;
  let localDesc: RTCSessionDescriptionInit | null = null;
  const pc = {
    iceConnectionState: 'connected' as RTCIceConnectionState,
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
      sdp: 'v=0\r\na=fingerprint:sha-256 11:22\r\n',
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

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

test('Lifecycle stress: 100 consecutive connect/auth/offer/disconnect cycles over loopback', async () => {
  const store = new MemoryHostStore('StressPC');
  store.updateSettings({ allowUnattended: true });

  const deviceId = 'dev-stress-0001';
  const deviceSecret = new Uint8Array(32).fill(0x5a);
  store.saveNewDevice(
    {
      deviceId,
      name: 'Stress S24U',
      platform: 'android',
      fingerprint: shortFingerprint(deviceSecret),
      perms: [...DEFAULT_PERMISSIONS],
      unattended: true,
      pairedAt: Date.now(),
      lastSeen: Date.now(),
    },
    deviceSecret,
  );

  const sessions = new Map<string, SignalingSession>();
  const core = new SignalingCore({
    store,
    approver: { requestApproval: async () => false }, // must NOT be called for unattended device
    maxConnectionsPerIpPerMinute: 200,
  });
  core.on('sessionOpen', (s: SignalingSession) => sessions.set(s.sessionId, s));
  core.on('sessionClose', (sid: string) => sessions.delete(sid));
  core.on('sessionSignal', (sid: string, body) => {
    const s = sessions.get(sid);
    if (body.k === 'start' && s) {
      s.sendBody({ k: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 AA:BB\r\n' });
    }
  });

  const port = await core.listen(0, '127.0.0.1');
  const savedHost: SavedHost = {
    hostId: store.getIdentity().hostId,
    hostName: 'StressPC',
    url: `ws://127.0.0.1:${port}/signal`,
    deviceId,
    deviceSecret: b64u(deviceSecret),
    pairedAt: Date.now(),
    fingerprint: shortFingerprint(deviceSecret),
  };
  const WsCtor = WebSocket as unknown as WebSocketConstructor;
  const latenciesMs: number[] = [];

  try {
    for (let i = 0; i < 100; i++) {
      const t0 = performance.now();
      const sess = new CyberLinkSession(
        savedHost,
        { profile: 'auto', audio: false },
        {
          WebSocketImpl: WsCtor,
          RTCPeerConnectionFactory: () => createStubPeerConnection(),
          fetchImpl: (async () => ({ ok: false })) as unknown as typeof fetch,
        },
      );

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Cycle ${i} timed out`)), 4000);
        sess.on('state', (st) => {
          if (st === 'negotiating') {
            clearTimeout(timer);
            resolve();
          } else if (st === 'failed') {
            clearTimeout(timer);
            reject(new Error(`Cycle ${i} failed`));
          }
        });
        sess.connect();
      });

      latenciesMs.push(performance.now() - t0);
      sess.disconnect('cycle-done');
    }

    latenciesMs.sort((a, b) => a - b);
    const min = latenciesMs[0].toFixed(2);
    const med = percentile(latenciesMs, 50).toFixed(2);
    const p95 = percentile(latenciesMs, 95).toFixed(2);
    const max = latenciesMs[latenciesMs.length - 1].toFixed(2);
    console.log(`[bench] 100-cycle auth+negotiate latency (loopback): min=${min}ms median=${med}ms p95=${p95}ms max=${max}ms`);
    assert.equal(latenciesMs.length, 100);
  } finally {
    await core.close();
  }
});

test('Auth denial, session expiry, and relay impersonation rejection', async () => {
  const store = new MemoryHostStore('SecPC');
  const deviceId = 'dev-sec-0001';
  const deviceSecret = new Uint8Array(32).fill(0x33);
  store.saveNewDevice(
    {
      deviceId,
      name: 'SecPhone',
      platform: 'android',
      fingerprint: shortFingerprint(deviceSecret),
      perms: [...DEFAULT_PERMISSIONS],
      unattended: false,
      pairedAt: Date.now(),
      lastSeen: Date.now(),
    },
    deviceSecret,
  );

  // 1. owner-denied maps cleanly to client error code 'denied'
  const coreDeny = new SignalingCore({
    store,
    approver: { requestApproval: async () => false },
    sessionTtlMs: 200,
  });
  const denyPort = await coreDeny.listen(0, '127.0.0.1');
  const WsCtor = WebSocket as unknown as WebSocketConstructor;
  const hostObj: SavedHost = {
    hostId: store.getIdentity().hostId,
    hostName: 'SecPC',
    url: `ws://127.0.0.1:${denyPort}/signal`,
    deviceId,
    deviceSecret: b64u(deviceSecret),
    pairedAt: Date.now(),
    fingerprint: shortFingerprint(deviceSecret),
  };

  try {
    const sess = new CyberLinkSession(
      hostObj,
      { profile: 'balanced', audio: false },
      { WebSocketImpl: WsCtor, fetchImpl: (async () => ({ ok: false })) as unknown as typeof fetch },
    );
    const err = await new Promise<SessionError>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout waiting for denied')), 3000);
      sess.on('error', (e) => { clearTimeout(t); resolve(e); });
      sess.connect();
    });
    assert.equal(err.code, 'denied');
  } finally {
    await coreDeny.close();
  }

  // 2. Relay hostKey impersonation is rejected by server.ts
  const relaySrv = createRelayServer({ serveDist: false });
  await new Promise<void>((resolve) => relaySrv.httpServer.listen(0, '127.0.0.1', () => resolve()));
  const rAddr = relaySrv.httpServer.address();
  const rPort = typeof rAddr === 'object' && rAddr ? rAddr.port : 0;
  const rUrl = `ws://127.0.0.1:${rPort}/relay`;

  const legit = new WebSocket(rUrl);
  let attacker: WebSocket | null = null;
  try {
    await new Promise<void>((res, rej) => { legit.once('open', () => res()); legit.once('error', rej); });
    legit.send(JSON.stringify({ t: 'relay.host', hostId: 'host_legit_12345', hostKey: 'legit-host-key-0123456789abcdef' }));
    await new Promise((r) => setTimeout(r, 50));

    attacker = new WebSocket(rUrl);
    await new Promise<void>((res, rej) => { attacker!.once('open', () => res()); attacker!.once('error', rej); });
    const errMsg = await new Promise<string>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout waiting for relay mismatch')), 3000);
      attacker!.once('message', (data) => {
        clearTimeout(t);
        resolve(typeof data === 'string' ? data : data.toString('utf8'));
      });
      attacker!.send(JSON.stringify({ t: 'relay.host', hostId: 'host_legit_12345', hostKey: 'evil-spoof-key-0123456789abcdef' }));
    });
    assert.match(errMsg, /host_key_mismatch/);
  } finally {
    legit.close();
    attacker?.close();
    await relaySrv.close();
  }

  // 3. session-expired produces error.code === 'host-ended', message === 'session-expired', state === 'ended'
  const expStore = new MemoryHostStore('ExpPC');
  expStore.updateSettings({ allowUnattended: true });
  expStore.saveNewDevice(
    {
      deviceId,
      name: 'ExpPhone',
      platform: 'android',
      fingerprint: shortFingerprint(deviceSecret),
      perms: [...DEFAULT_PERMISSIONS],
      unattended: true,
      pairedAt: Date.now(),
      lastSeen: Date.now(),
    },
    deviceSecret,
  );
  const coreExp = new SignalingCore({
    store: expStore,
    approver: { requestApproval: async () => false },
    sessionTtlMs: 150,
  });
  const expPort = await coreExp.listen(0, '127.0.0.1');
  const expHost: SavedHost = {
    hostId: expStore.getIdentity().hostId,
    hostName: 'ExpPC',
    url: `ws://127.0.0.1:${expPort}/signal`,
    deviceId,
    deviceSecret: b64u(deviceSecret),
    pairedAt: Date.now(),
    fingerprint: shortFingerprint(deviceSecret),
  };
  try {
    const sess = new CyberLinkSession(
      expHost,
      { profile: 'balanced', audio: false },
      {
        WebSocketImpl: WsCtor,
        RTCPeerConnectionFactory: () => createStubPeerConnection(),
        fetchImpl: (async () => ({ ok: false })) as unknown as typeof fetch,
      },
    );
    const result = await new Promise<{ err: SessionError | null; state: string }>((resolve, reject) => {
      let seenErr: SessionError | null = null;
      const t = setTimeout(() => reject(new Error('timeout waiting for session-expired')), 3000);
      sess.on('error', (e) => { seenErr = e; });
      sess.on('state', (st) => {
        if (st === 'ended') {
          clearTimeout(t);
          resolve({ err: seenErr, state: st });
        }
      });
      sess.connect();
    });
    assert.equal(result.state, 'ended');
    assert.equal(result.err?.code, 'host-ended');
    assert.equal(result.err?.message, 'session-expired');
  } finally {
    await coreExp.close();
  }
});
