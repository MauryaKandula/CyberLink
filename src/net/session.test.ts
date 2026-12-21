import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer, WebSocket } from 'ws';
import {
  SecureSignalChannel,
  b64u,
  deriveSessionKey,
  formatPairCode,
  hostAuthProof,
  newNonce,
  newPairSecret,
  randomBytes,
  sealDeviceSecret,
  verifyClientAuthProof,
  verifyPairRequest,
} from '../../shared/secureChannel.ts';
import type { ClientSignal, HostSignal } from '../../shared/protocol.ts';
import { CyberLinkSession } from './CyberLinkSession.ts';
import { getHost, removeHost } from './hostStore.ts';
import { pairWithHost, type WebSocketConstructor } from './pairing.ts';

function createStubPeerConnection() {
  const sentIce: unknown[] = [];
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
    addIceCandidate: async (c?: RTCIceCandidateInit) => {
      sentIce.push(c);
    },
    getStats: async () => new Map(),
    close: () => {},
  };
  return pc as unknown as RTCPeerConnection;
}

async function startTestWsServer(
  onConnection: (ws: WebSocket) => void
): Promise<{ url: string; close: () => Promise<void> }> {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
  const addr = wss.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  wss.on('connection', onConnection);
  return {
    url: `ws://127.0.0.1:${port}/signal`,
    close: () => new Promise<void>((resolve) => wss.close(() => resolve())),
  };
}

test('pairWithHost completes pairing handshake and persists SavedHost', async () => {
  const pairSecret = newPairSecret();
  const pairCode = formatPairCode(pairSecret);
  const hostId = 'host_test_001';
  const hostName = 'RIG-ALPHA';
  const deviceSecret = randomBytes(32);

  const srv = await startTestWsServer((ws) => {
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ClientSignal;
      if (msg.t === 'pair.req') {
        assert.equal(verifyPairRequest(pairSecret, msg), true);
        ws.send(JSON.stringify({ t: 'pair.pending' } satisfies HostSignal));
        const nh = newNonce();
        const box = sealDeviceSecret(pairSecret, msg.nc, nh, hostId, msg.deviceId, deviceSecret);
        ws.send(JSON.stringify({ t: 'pair.ok', hostId, hostName, nh, box } satisfies HostSignal));
      }
    });
  });

  try {
    const saved = await pairWithHost(
      { url: srv.url, pairCode, deviceName: 'Pixel 9', platform: 'android' },
      { WebSocketImpl: WebSocket as unknown as WebSocketConstructor }
    );
    assert.equal(saved.hostId, hostId);
    assert.equal(saved.hostName, hostName);
    assert.equal(saved.deviceSecret, b64u(deviceSecret));
    const stored = await getHost(hostId);
    assert.equal(stored?.deviceSecret, saved.deviceSecret);
    await removeHost(hostId);
  } finally {
    await srv.close();
  }
});

test('pairWithHost rejects wrong pairing code', async () => {
  const hostSecret = newPairSecret();
  const wrongCode = formatPairCode(newPairSecret());

  const srv = await startTestWsServer((ws) => {
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ClientSignal;
      if (msg.t === 'pair.req') {
        assert.equal(verifyPairRequest(hostSecret, msg), false);
        ws.send(JSON.stringify({ t: 'pair.denied', reason: 'invalid_code' } satisfies HostSignal));
      }
    });
  });

  try {
    await assert.rejects(
      pairWithHost(
        { url: srv.url, pairCode: wrongCode, deviceName: 'Pixel 9', platform: 'android' },
        { WebSocketImpl: WebSocket as unknown as WebSocketConstructor }
      ),
      /invalid_code/
    );
  } finally {
    await srv.close();
  }
});

test('CyberLinkSession authenticates, reaches negotiating, and exchanges sealed offer/answer', async () => {
  const hostId = 'host_sess_001';
  const deviceId = 'dev_sess_001';
  const deviceSecret = randomBytes(32);
  let hostReceivedStart = false;
  let hostReceivedAnswer = false;

  const srv = await startTestWsServer((ws) => {
    let nc = '';
    const nh = newNonce();
    let chan: SecureSignalChannel | null = null;

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ClientSignal;
      if (msg.t === 'auth.hello') {
        nc = msg.nc;
        ws.send(JSON.stringify({ t: 'auth.challenge', hostId, hostName: 'RIG-BETA', nh } satisfies HostSignal));
      } else if (msg.t === 'auth.proof') {
        assert.equal(verifyClientAuthProof(deviceSecret, msg.mac, deviceId, hostId, nc, nh), true);
        ws.send(JSON.stringify({ t: 'auth.pending' } satisfies HostSignal));
        const mac = hostAuthProof(deviceSecret, deviceId, hostId, nc, nh);
        chan = new SecureSignalChannel(deriveSessionKey(deviceSecret, nc, nh), 'host');
        ws.send(JSON.stringify({ t: 'auth.ok', mac, perms: ['view', 'input'], expiresAt: Date.now() + 60_000 } satisfies HostSignal));
      } else if (msg.t === 'sig' && chan) {
        const body = chan.open(msg);
        assert.ok(body);
        if (body.k === 'start') {
          hostReceivedStart = true;
          ws.send(JSON.stringify(chan.seal({ k: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 AA:AA\r\n' })));
        } else if (body.k === 'answer') {
          hostReceivedAnswer = true;
        }
      }
    });
  });

  try {
    const states: string[] = [];
    const session = new CyberLinkSession(
      {
        hostId,
        hostName: 'RIG-BETA',
        url: srv.url,
        deviceId,
        deviceSecret: b64u(deviceSecret),
        pairedAt: Date.now(),
        fingerprint: 'AA:BB:CC:DD',
      },
      { profile: 'balanced', audio: true },
      {
        WebSocketImpl: WebSocket as unknown as WebSocketConstructor,
        RTCPeerConnectionFactory: () => createStubPeerConnection(),
        fetchImpl: (async () => ({ ok: false })) as unknown as typeof fetch,
      }
    );
    session.on('state', (s) => states.push(s));
    session.connect();

    await new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('Timed out waiting for answer')), 4000);
      const poll = setInterval(() => {
        if (hostReceivedStart && hostReceivedAnswer) {
          clearTimeout(deadline);
          clearInterval(poll);
          resolve();
        }
      }, 20);
    });

    assert.ok(states.includes('authenticating'));
    assert.ok(states.includes('awaiting-approval'));
    assert.ok(states.includes('negotiating'));
    session.disconnect('test_done');
    assert.equal(session.state, 'ended');
  } finally {
    await srv.close();
  }
});

test('CyberLinkSession rejects bad host proof (MITM) and revoked device without retrying', async () => {
  const hostId = 'host_mitm_001';
  const deviceId = 'dev_mitm_001';
  const deviceSecret = randomBytes(32);

  // Case 1: Bad host proof (MITM)
  let mitmConnections = 0;
  const mitmSrv = await startTestWsServer((ws) => {
    mitmConnections += 1;
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ClientSignal;
      if (msg.t === 'auth.hello') {
        ws.send(JSON.stringify({ t: 'auth.challenge', hostId, hostName: 'EVIL', nh: newNonce() } satisfies HostSignal));
      } else if (msg.t === 'auth.proof') {
        ws.send(JSON.stringify({ t: 'auth.ok', mac: 'fake_mac', perms: ['view'], expiresAt: Date.now() + 1000 } satisfies HostSignal));
      }
    });
  });

  try {
    const errors: string[] = [];
    const session = new CyberLinkSession(
      {
        hostId,
        hostName: 'EVIL',
        url: mitmSrv.url,
        deviceId,
        deviceSecret: b64u(deviceSecret),
        pairedAt: Date.now(),
        fingerprint: '00:11:22:33',
      },
      { profile: 'ghost', audio: false },
      { WebSocketImpl: WebSocket as unknown as WebSocketConstructor }
    );
    session.on('error', (e) => errors.push(e.code));
    session.connect();

    await new Promise<void>((resolve) => {
      session.on('state', (s) => {
        if (s === 'failed') resolve();
      });
    });
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(errors, ['auth-failed']);
    assert.equal(mitmConnections, 1);
  } finally {
    await mitmSrv.close();
  }

  // Case 2: Revoked device -> no retry
  let revokedConnections = 0;
  const revSrv = await startTestWsServer((ws) => {
    revokedConnections += 1;
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ClientSignal;
      if (msg.t === 'auth.hello') {
        ws.send(JSON.stringify({ t: 'auth.fail', reason: 'revoked' } satisfies HostSignal));
      }
    });
  });

  try {
    const errors: string[] = [];
    const session = new CyberLinkSession(
      {
        hostId,
        hostName: 'HOST',
        url: revSrv.url,
        deviceId,
        deviceSecret: b64u(deviceSecret),
        pairedAt: Date.now(),
        fingerprint: '00:11:22:33',
      },
      { profile: 'ghost', audio: false },
      { WebSocketImpl: WebSocket as unknown as WebSocketConstructor }
    );
    session.on('error', (e) => errors.push(e.code));
    session.connect();

    await new Promise<void>((resolve) => {
      session.on('state', (s) => {
        if (s === 'failed') resolve();
      });
    });
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(errors, ['revoked']);
    assert.equal(revokedConnections, 1);
  } finally {
    await revSrv.close();
  }
});
