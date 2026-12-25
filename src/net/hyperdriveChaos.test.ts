import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket, WebSocketServer } from 'ws';
import { DEFAULT_PERMISSIONS, PROTOCOL_VERSION, type ClientSignal, type HostSignal } from '../../shared/protocol.ts';
import { b64u, newNonce, parsePairCode, pairRequestMac, openDeviceSecret, shortFingerprint, clientAuthProof } from '../../shared/secureChannel.ts';
import { SignalingCore, type OwnerApprover, type SignalingSession } from '../../host/src/main/signaling.ts';
import { MemoryHostStore } from '../../host/src/main/store.ts';
import { CyberLinkSession } from './CyberLinkSession.ts';
import type { WebSocketConstructor } from './pairing.ts';
import type { SavedHost } from './types.ts';

function createStubPeerConnection(initialIce: RTCIceConnectionState = 'connected') {
  let remoteDesc: RTCSessionDescriptionInit | null = null;
  let localDesc: RTCSessionDescriptionInit | null = null;
  const pc = {
    iceConnectionState: initialIce,
    ontrack: null as ((ev: unknown) => void) | null,
    ondatachannel: null as ((ev: unknown) => void) | null,
    onicecandidate: null as ((ev: unknown) => void) | null,
    oniceconnectionstatechange: null as (() => void) | null,
    getReceivers: () => [],
    getTransceivers: () => [],
    setRemoteDescription: async (desc: RTCSessionDescriptionInit) => { remoteDesc = desc; },
    get remoteDescription() { return remoteDesc; },
    createAnswer: async (): Promise<RTCSessionDescriptionInit> => ({
      type: 'answer',
      sdp: 'v=0\r\na=fingerprint:sha-256 11:22\r\n',
    }),
    setLocalDescription: async (desc: RTCSessionDescriptionInit) => { localDesc = desc; },
    get localDescription() { return localDesc; },
    addIceCandidate: async () => {},
    getStats: async () => new Map(),
    close: () => {},
  };
  return pc as unknown as RTCPeerConnection;
}

test('Hyperdrive Chaos: half-open zombie socket detected by watchdog and auto-reconnected', async () => {
  const store = new MemoryHostStore('ZombiePC');
  store.updateSettings({ allowUnattended: true });
  const deviceId = 'dev-zombie-0001';
  const deviceSecret = new Uint8Array(32).fill(0x71);
  store.saveNewDevice(
    {
      deviceId,
      name: 'S24U',
      platform: 'android',
      fingerprint: shortFingerprint(deviceSecret),
      perms: [...DEFAULT_PERMISSIONS],
      unattended: true,
      pairedAt: Date.now(),
      lastSeen: Date.now(),
    },
    deviceSecret,
  );

  let connCount = 0;
  let dropPongs = true; // First connection stops replying to pings (simulating Wi-Fi drop)
  const sessions = new Map<string, SignalingSession>();
  const core = new SignalingCore({
    store,
    approver: { requestApproval: async () => false },
    maxConnectionsPerIpPerMinute: 100,
  });
  core.on('sessionOpen', (s: SignalingSession) => {
    connCount += 1;
    sessions.set(s.sessionId, s);
  });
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
    hostName: 'ZombiePC',
    url: `ws://127.0.0.1:${port}/signal`,
    deviceId,
    deviceSecret: b64u(deviceSecret),
    pairedAt: Date.now(),
    fingerprint: shortFingerprint(deviceSecret),
  };

  // Wrapper WS that swallows 'pong' messages on connection #1 to simulate half-open Wi-Fi drop
  let wsInstanceCount = 0;
  const BaseWs = WebSocket as unknown as WebSocketConstructor;
  class BlackholeWs {
    private inner: WebSocket;
    private isBlackhole: boolean;
    constructor(url: string) {
      wsInstanceCount += 1;
      this.isBlackhole = dropPongs && wsInstanceCount === 1;
      this.inner = new WebSocket(url);
    }
    get readyState() { return this.inner.readyState; }
    send(d: string | ArrayBuffer | Uint8Array) { this.inner.send(d); }
    close(code?: number, reason?: string) { this.inner.close(code, reason); }
    addEventListener(type: string, fn: (ev: any) => void) {
      if (type === 'message' && this.isBlackhole) {
        const wrapped = (ev: any) => {
          const s = typeof ev.data === 'string' ? ev.data : ev.data.toString('utf8');
          if (s.includes('"t":"pong"')) return; // drop pong!
          fn(ev);
        };
        (fn as any).__wrapped = wrapped;
        this.inner.addEventListener(type as any, wrapped as any);
        return;
      }
      this.inner.addEventListener(type as any, fn as any);
    }
    removeEventListener(type: string, fn: (ev: any) => void) {
      this.inner.removeEventListener(type as any, ((fn as any).__wrapped ?? fn) as any);
    }
  }
  void BaseWs;

  const states: string[] = [];
  const sess = new CyberLinkSession(
    savedHost,
    { profile: 'balanced', audio: false },
    {
      WebSocketImpl: BlackholeWs as unknown as WebSocketConstructor,
      RTCPeerConnectionFactory: () => {
        const pc = createStubPeerConnection('connected');
        setTimeout(() => pc.oniceconnectionstatechange?.(new Event('iceconnectionstatechange')), 30);
        return pc;
      },
      fetchImpl: (async () => ({ ok: false })) as unknown as typeof fetch,
      heartbeatIntervalMs: 120,
      heartbeatTimeoutMs: 320,
      watchdogIntervalMs: 100,
    },
  );
  sess.on('state', (s) => states.push(s));

  try {
    sess.connect();
    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error(`Timeout; states=${states.join('->')}`)), 4500);
      const poll = setInterval(() => {
        if (connCount >= 2 && sess.state === 'streaming') {
          clearTimeout(deadline);
          clearInterval(poll);
          resolve();
        }
      }, 30);
    });

    assert.ok(states.includes('degraded'), `expected degraded state, saw ${states.join('->')}`);
    assert.ok(states.includes('reconnecting'), `expected reconnecting state, saw ${states.join('->')}`);
    assert.equal(sess.state, 'streaming');
    assert.equal(core.listSessions().length, 1); // old zombie session replaced!
  } finally {
    dropPongs = false;
    sess.disconnect('test-done');
    await core.close();
  }
});

test('Hyperdrive Chaos: sustained outage stays immortal in reconnecting and recovers via retryNow()', async () => {
  const store = new MemoryHostStore('OutagePC');
  store.updateSettings({ allowUnattended: true });
  const deviceId = 'dev-outage-0001';
  const deviceSecret = new Uint8Array(32).fill(0x42);
  store.saveNewDevice(
    {
      deviceId,
      name: 'S24U',
      platform: 'android',
      fingerprint: shortFingerprint(deviceSecret),
      perms: [...DEFAULT_PERMISSIONS],
      unattended: true,
      pairedAt: Date.now(),
      lastSeen: Date.now(),
    },
    deviceSecret,
  );

  let rejectOpens = true;
  const core = new SignalingCore({ store, approver: { requestApproval: async () => false } });
  const port = await core.listen(0, '127.0.0.1');

  class FlakyWs {
    private inner: WebSocket | null = null;
    private listeners = new Map<string, Array<(ev: any) => void>>();
    readyState = 0;
    constructor(url: string) {
      if (rejectOpens) {
        setTimeout(() => {
          this.readyState = 3;
          this.emit('error', {});
          this.emit('close', {});
        }, 10);
      } else {
        this.inner = new WebSocket(url);
        this.inner.on('open', () => { this.readyState = 1; this.emit('open', {}); });
        this.inner.on('message', (data) => this.emit('message', { data }));
        this.inner.on('close', () => { this.readyState = 3; this.emit('close', {}); });
        this.inner.on('error', (e) => this.emit('error', e));
      }
    }
    private emit(t: string, ev: any) {
      for (const fn of this.listeners.get(t) ?? []) fn(ev);
    }
    send(d: any) { this.inner?.send(d); }
    close(c?: number, r?: string) { this.readyState = 3; this.inner?.close(c, r); }
    addEventListener(t: string, fn: (ev: any) => void) {
      if (!this.listeners.has(t)) this.listeners.set(t, []);
      this.listeners.get(t)!.push(fn);
    }
    removeEventListener(t: string, fn: (ev: any) => void) {
      const arr = this.listeners.get(t);
      if (arr) this.listeners.set(t, arr.filter((x) => x !== fn));
    }
  }

  const sess = new CyberLinkSession(
    {
      hostId: store.getIdentity().hostId,
      hostName: 'OutagePC',
      url: `ws://127.0.0.1:${port}/signal`,
      deviceId,
      deviceSecret: b64u(deviceSecret),
      pairedAt: Date.now(),
      fingerprint: shortFingerprint(deviceSecret),
    },
    { profile: 'balanced', audio: false }, // default maxReconnectAttempts = Infinity!
    {
      WebSocketImpl: FlakyWs as unknown as WebSocketConstructor,
      RTCPeerConnectionFactory: () => createStubPeerConnection('connected'),
      fetchImpl: (async () => ({ ok: false })) as unknown as typeof fetch,
      directTimeoutMs: 120,
    },
  );

  try {
    sess.connect();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(sess.state, 'reconnecting');
    assert.ok(sess.reconnectAttempt >= 1);

    // Network comes back! retryNow() recovers immediately
    rejectOpens = false;
    sess.retryNow();
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Did not recover; state=${sess.state}`)), 2500);
      sess.on('state', (s) => {
        if (s === 'negotiating' || s === 'streaming') {
          clearTimeout(t);
          resolve();
        }
      });
    });
    assert.equal(sess.reconnectAttempt, 0);
  } finally {
    sess.disconnect('test-done');
    await core.close();
  }
});

test('Hyperdrive Chaos: 10x rapid reconnects replace stale same-device session (no max-sessions)', async () => {
  const store = new MemoryHostStore('RapidPC');
  store.updateSettings({ allowUnattended: true });
  const deviceId = 'dev-rapid-0001';
  const deviceSecret = new Uint8Array(32).fill(0x55);
  store.saveNewDevice(
    {
      deviceId,
      name: 'S24U',
      platform: 'android',
      fingerprint: shortFingerprint(deviceSecret),
      perms: [...DEFAULT_PERMISSIONS],
      unattended: true,
      pairedAt: Date.now(),
      lastSeen: Date.now(),
    },
    deviceSecret,
  );

  const core = new SignalingCore({ store, approver: { requestApproval: async () => false }, maxConnectionsPerIpPerMinute: 100 });
  const port = await core.listen(0, '127.0.0.1');
  const url = `ws://127.0.0.1:${port}/signal`;
  const openSockets: WebSocket[] = [];

  try {
    for (let i = 0; i < 10; i++) {
      const ws = new WebSocket(url);
      openSockets.push(ws);
      await new Promise<void>((res, rej) => { ws.once('open', () => res()); ws.once('error', rej); });
      const nc = newNonce();
      const gotOk = await new Promise<boolean>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout on reconnect ${i}`)), 2000);
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString('utf8')) as HostSignal;
          if (msg.t === 'auth.challenge') {
            ws.send(JSON.stringify({
              t: 'auth.proof',
              mac: clientAuthProof(deviceSecret, deviceId, msg.hostId, nc, msg.nh),
            } satisfies ClientSignal));
          } else if (msg.t === 'auth.ok') {
            clearTimeout(t);
            resolve(true);
          } else if (msg.t === 'auth.fail') {
            clearTimeout(t);
            reject(new Error(`Unexpected auth.fail on attempt ${i}: ${msg.reason}`));
          }
        });
        ws.send(JSON.stringify({ t: 'auth.hello', v: PROTOCOL_VERSION, deviceId, nc } satisfies ClientSignal));
      });
      assert.equal(gotOk, true);
      assert.equal(core.listSessions().length, 1);
    }
  } finally {
    for (const s of openSockets) try { s.close(); } catch { /* ignore */ }
    await core.close();
  }
});

test('Hyperdrive Trust: granting trust on a session approval persists unattended access for future reconnects', async () => {
  const store = new MemoryHostStore('TrustLoopPC');
  let approvalsSeen = 0;
  const approver: OwnerApprover = {
    async requestApproval(req) {
      approvalsSeen += 1;
      if (req.kind === 'pair') {
        // Pair WITHOUT checking trust initially (reproduces user's exact bug!)
        return { approved: true, grantUnattended: false };
      }
      if (approvalsSeen === 2) {
        // First reconnect: owner clicks "Trust & Allow"
        return { approved: true, grantUnattended: true };
      }
      throw new Error('Approval prompt must NOT fire again after Trust & Allow!');
    },
  };
  const core = new SignalingCore({ store, approver });
  const port = await core.listen(0, '127.0.0.1');
  const url = `ws://127.0.0.1:${port}/signal`;

  const pair = core.generatePairCode();
  const pairSecret = parsePairCode(pair.code!)!;
  const deviceId = 'dev-trustloop-01';
  const ncPair = newNonce();

  try {
    // 1. Pair without unattended
    const ws1 = new WebSocket(url);
    await new Promise<void>((res, rej) => { ws1.once('open', () => res()); ws1.once('error', rej); });
    const secret = await new Promise<Uint8Array>((resolve, reject) => {
      ws1.on('message', (data) => {
        const msg = JSON.parse(data.toString('utf8')) as HostSignal;
        if (msg.t === 'pair.ok') {
          const s = openDeviceSecret(pairSecret, ncPair, msg.nh, msg.hostId, deviceId, msg.box);
          if (s) resolve(s); else reject(new Error('decrypt failed'));
        }
      });
      ws1.send(JSON.stringify({
        t: 'pair.req',
        v: PROTOCOL_VERSION,
        deviceId,
        deviceName: 'S24U',
        platform: 'android',
        nc: ncPair,
        mac: pairRequestMac(pairSecret, deviceId, 'S24U', 'android', ncPair),
      } satisfies ClientSignal));
    });
    ws1.close();
    assert.equal(store.getDevice(deviceId)?.unattended, false);

    // 2. First reconnect -> owner clicks "Trust & Allow"
    const doAuth = async () => {
      const ws = new WebSocket(url);
      await new Promise<void>((res, rej) => { ws.once('open', () => res()); ws.once('error', rej); });
      const nc = newNonce();
      let sawPending = false;
      await new Promise<void>((resolve, reject) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString('utf8')) as HostSignal;
          if (msg.t === 'auth.challenge') {
            ws.send(JSON.stringify({ t: 'auth.proof', mac: clientAuthProof(secret, deviceId, msg.hostId, nc, msg.nh) }));
          } else if (msg.t === 'auth.pending') {
            sawPending = true;
          } else if (msg.t === 'auth.ok') {
            resolve();
          } else if (msg.t === 'auth.fail') {
            reject(new Error(`auth.fail: ${msg.reason}`));
          }
        });
        ws.send(JSON.stringify({ t: 'auth.hello', v: PROTOCOL_VERSION, deviceId, nc }));
      });
      ws.close();
      return sawPending;
    };

    const firstReconnectPending = await doAuth();
    assert.equal(firstReconnectPending, true);
    assert.equal(store.getDevice(deviceId)?.unattended, true);
    assert.equal(store.getSettings().allowUnattended, true);

    // 3. Reopen app -> ZERO approval prompt!
    const secondReconnectPending = await doAuth();
    assert.equal(secondReconnectPending, false);
    assert.equal(approvalsSeen, 2);
  } finally {
    await core.close();
  }
});

// Keep unused import clean
void WebSocketServer;
