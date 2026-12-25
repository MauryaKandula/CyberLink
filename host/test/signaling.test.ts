import assert from 'node:assert/strict';
import test from 'node:test';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, type HostSignal, type SignalBody } from '../../shared/protocol';
import {
  SecureSignalChannel,
  clientAuthProof,
  deriveSessionKey,
  newNonce,
  openDeviceSecret,
  pairRequestMac,
  parsePairCode,
  verifyHostAuthProof,
} from '../../shared/secureChannel';
import { SignalingCore, type OwnerApprover, type SignalingSession } from '../src/main/signaling';
import { LanDiscoveryResponder } from '../src/main/discovery';
import { MemoryHostStore } from '../src/main/store';
import dgram from 'node:dgram';
import { DEFAULT_PERMISSIONS } from '../../shared/protocol';

interface TestClient {
  ws: WebSocket;
  next(): Promise<HostSignal>;
  nextClose(): Promise<number>;
  close(): void;
}

function connectClient(url: string, headers?: Record<string, string>): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    const queue: HostSignal[] = [];
    const waiters: Array<(msg: HostSignal) => void> = [];
    const errWaiters: Array<(err: Error) => void> = [];
    let closedCode: number | null = null;
    const closeWaiters: Array<(code: number) => void> = [];

    ws.on('message', (data) => {
      const parsed = JSON.parse(typeof data === 'string' ? data : data.toString('utf8')) as HostSignal;
      const w = waiters.shift();
      errWaiters.shift();
      if (w) w(parsed);
      else queue.push(parsed);
    });

    ws.on('close', (code) => {
      closedCode = code;
      for (const cw of closeWaiters.splice(0)) cw(code);
      for (const ew of errWaiters.splice(0)) ew(new Error(`WS closed (${code}) before message`));
      waiters.splice(0);
    });

    ws.on('error', (err) => {
      for (const ew of errWaiters.splice(0)) ew(err);
      waiters.splice(0);
    });

    ws.once('open', () => {
      resolve({
        ws,
        next() {
          if (queue.length > 0) return Promise.resolve(queue.shift()!);
          if (closedCode !== null) return Promise.reject(new Error(`WS closed (${closedCode}) before message`));
          return new Promise((res, rej) => {
            waiters.push(res);
            errWaiters.push(rej);
          });
        },
        nextClose() {
          if (closedCode !== null) return Promise.resolve(closedCode);
          return new Promise((res) => closeWaiters.push(res));
        },
        close() {
          ws.close();
        },
      });
    });
    ws.once('error', reject);
  });
}

test('SignalingCore: full pair + auth + sealed offer exchange and negative security tests', async () => {
  const store = new MemoryHostStore('TestPC');
  let allowNext = true;
  const approver: OwnerApprover = {
    async requestApproval() {
      return allowNext;
    },
  };

  const core = new SignalingCore({ store, approver });
  const port = await core.listen(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/signal`;

  try {
    // 1. HTTP endpoints
    const hostRes = await fetch(`${baseUrl}/api/host`);
    assert.equal(hostRes.status, 200);
    const hostInfo = (await hostRes.json()) as { hostId: string; hostName: string; protocolVersion: number };
    assert.equal(hostInfo.hostName, 'TestPC');
    assert.equal(hostInfo.protocolVersion, PROTOCOL_VERSION);

    const iceRes = await fetch(`${baseUrl}/api/ice`);
    assert.equal(iceRes.status, 200);
    const iceInfo = (await iceRes.json()) as { iceServers: Array<{ urls: string[] }> };
    assert.ok(Array.isArray(iceInfo.iceServers) && iceInfo.iceServers.length > 0);

    // 2. Generate pair code & test wrong pair code + 5-attempt rotation
    const pair1 = core.generatePairCode();
    assert.ok(pair1.active && pair1.code);
    const oldCode = pair1.code!;

    for (let i = 0; i < 5; i++) {
      const cBad = await connectClient(wsUrl);
      const wrongSecret = new Uint8Array(10).fill(i + 1);
      const nc = newNonce();
      const mac = pairRequestMac(wrongSecret, 'dev-attacker-1', 'Evil', 'android', nc);
      cBad.ws.send(JSON.stringify({
        t: 'pair.req',
        v: PROTOCOL_VERSION,
        deviceId: 'dev-attacker-1',
        deviceName: 'Evil',
        platform: 'android',
        nc,
        mac,
      }));
      const reply = await cBad.next();
      assert.equal(reply.t, 'pair.denied');
      cBad.close();
    }

    // After 5 bad attempts, the old pair code must have rotated
    const pairAfter = core.getPairState();
    assert.ok(pairAfter.active && pairAfter.code && pairAfter.code !== oldCode);

    // 3. Successful pairing with the current code
    const pairSecret = parsePairCode(pairAfter.code!)!;
    assert.ok(pairSecret);
    const deviceId = 'dev-phone-001';
    const ncPair = newNonce();
    const cPair = await connectClient(wsUrl, { Origin: 'capacitor://localhost' });
    cPair.ws.send(JSON.stringify({
      t: 'pair.req',
      v: PROTOCOL_VERSION,
      deviceId,
      deviceName: 'Pixel 9',
      platform: 'android',
      nc: ncPair,
      mac: pairRequestMac(pairSecret, deviceId, 'Pixel 9', 'android', ncPair),
    }));
    assert.equal((await cPair.next()).t, 'pair.pending');
    const pairOk = await cPair.next();
    assert.equal(pairOk.t, 'pair.ok');
    if (pairOk.t !== 'pair.ok') throw new Error('Expected pair.ok');

    const deviceSecret = openDeviceSecret(pairSecret, ncPair, pairOk.nh, pairOk.hostId, deviceId, pairOk.box);
    assert.ok(deviceSecret && deviceSecret.length === 32);
    cPair.close();

    // 4. Replayed pair secret must fail (single-use)
    const cReplay = await connectClient(wsUrl);
    const ncRep = newNonce();
    cReplay.ws.send(JSON.stringify({
      t: 'pair.req',
      v: PROTOCOL_VERSION,
      deviceId: 'dev-replay-1',
      deviceName: 'Replay',
      platform: 'android',
      nc: ncRep,
      mac: pairRequestMac(pairSecret, 'dev-replay-1', 'Replay', 'android', ncRep),
    }));
    const repReply = await cReplay.next();
    assert.equal(repReply.t, 'pair.denied');
    cReplay.close();

    // 5. Full auth + sealed offer exchange
    const hostReceivedBodies: SignalBody[] = [];
    let activeHostSession: SignalingSession | null = null;
    core.on('sessionOpen', (s: SignalingSession) => {
      activeHostSession = s;
    });
    core.on('sessionSignal', (_sid: string, body: SignalBody) => {
      hostReceivedBodies.push(body);
      if (body.k === 'start' && activeHostSession) {
        activeHostSession.sendBody({ k: 'offer', sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' });
      }
    });

    const cAuth = await connectClient(wsUrl);
    const ncAuth = newNonce();
    cAuth.ws.send(JSON.stringify({ t: 'auth.hello', v: PROTOCOL_VERSION, deviceId, nc: ncAuth }));
    const challenge = await cAuth.next();
    assert.equal(challenge.t, 'auth.challenge');
    if (challenge.t !== 'auth.challenge') throw new Error('Expected auth.challenge');

    cAuth.ws.send(JSON.stringify({
      t: 'auth.proof',
      mac: clientAuthProof(deviceSecret!, deviceId, challenge.hostId, ncAuth, challenge.nh),
    }));
    assert.equal((await cAuth.next()).t, 'auth.pending');
    const authOk = await cAuth.next();
    assert.equal(authOk.t, 'auth.ok');
    if (authOk.t !== 'auth.ok') throw new Error('Expected auth.ok');
    assert.ok(verifyHostAuthProof(deviceSecret!, authOk.mac, deviceId, challenge.hostId, ncAuth, challenge.nh));

    const sk = deriveSessionKey(deviceSecret!, ncAuth, challenge.nh);
    const clientChan = new SecureSignalChannel(sk, 'client');

    cAuth.ws.send(JSON.stringify(clientChan.seal({ k: 'start', profile: 'balanced', audio: true })));
    const offerEnv = await cAuth.next();
    const offerBody = clientChan.open(offerEnv);
    assert.ok(offerBody && offerBody.k === 'offer');
    assert.equal(hostReceivedBodies[0]?.k, 'start');

    // 6. Bad MAC on sealed envelope drops the session
    const badEnv = clientChan.seal({ k: 'restart' });
    badEnv.mac = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    cAuth.ws.send(JSON.stringify(badEnv));
    const endMsg = await cAuth.next();
    assert.equal(endMsg.t, 'session.end');
    if (endMsg.t === 'session.end') assert.equal(endMsg.reason, 'security-error');
    cAuth.close();

    // 7. Oversized payload (> 64 KiB) is rejected
    const cBig = await connectClient(wsUrl);
    cBig.ws.send('x'.repeat(70 * 1024));
    const closedCode = await cBig.nextClose();
    assert.equal(closedCode, 1009);

    // 8. Evil Origin rejected with 403
    await assert.rejects(
      () => connectClient(wsUrl, { Origin: 'https://evil.example.com' }),
      /403/,
    );

    // 9. Revoked device rejected on auth.hello
    assert.equal(store.revokeDevice(deviceId), true);
    const cRevoked = await connectClient(wsUrl);
    cRevoked.ws.send(JSON.stringify({ t: 'auth.hello', v: PROTOCOL_VERSION, deviceId, nc: newNonce() }));
    const revReply = await cRevoked.next();
    assert.equal(revReply.t, 'auth.fail');
    if (revReply.t === 'auth.fail') assert.equal(revReply.reason, 'unknown-device');
    cRevoked.close();

    // 10. Evil Origin rejected with 403 on HTTP /api/host and /api/ice
    const evilHostRes = await fetch(`${baseUrl}/api/host`, { headers: { Origin: 'https://evil.example.com' } });
    assert.equal(evilHostRes.status, 403);
    const lanHostRes = await fetch(`${baseUrl}/api/host`, { headers: { Origin: 'http://192.168.1.50:47800' } });
    assert.equal(lanHostRes.status, 200);
    assert.equal(lanHostRes.headers.get('access-control-allow-origin'), 'http://192.168.1.50:47800');

    // 11. Application-level ping/pong heartbeat
    const cPing = await connectClient(wsUrl);
    cPing.ws.send(JSON.stringify({ t: 'ping', ts: 12345 }));
    const pong = await cPing.next();
    assert.equal(pong.t, 'pong');
    if (pong.t === 'pong') assert.equal(pong.ts, 12345);
    cPing.close();
  } finally {
    await core.close();
  }
});

test('SignalingCore: DEFAULT_PERMISSIONS excludes clipboard/files/power, opt-in unattended & session TTL expiry', async () => {
  assert.deepEqual(DEFAULT_PERMISSIONS, ['view', 'input', 'audio']);

  const store = new MemoryHostStore('TrustPC');
  const approver: OwnerApprover = {
    async requestApproval(req) {
      return req.kind === 'pair' ? { approved: true, grantUnattended: true } : false;
    },
  };
  const core = new SignalingCore({ store, approver, hostVersion: '1.1.0', sessionTtlMs: 250 });
  const port = await core.listen(0, '127.0.0.1');
  const wsUrl = `ws://127.0.0.1:${port}/signal`;

  try {
    // Pair with opt-in unattended consent
    const pair = core.generatePairCode();
    const pairSecret = parsePairCode(pair.code!)!;
    const deviceId = 'dev-unatt-001';
    const ncPair = newNonce();
    const cPair = await connectClient(wsUrl);
    cPair.ws.send(JSON.stringify({
      t: 'pair.req',
      v: PROTOCOL_VERSION,
      deviceId,
      deviceName: 'Trusted S24U',
      platform: 'android',
      nc: ncPair,
      mac: pairRequestMac(pairSecret, deviceId, 'Trusted S24U', 'android', ncPair),
    }));
    assert.equal((await cPair.next()).t, 'pair.pending');
    const pairOk = await cPair.next();
    assert.equal(pairOk.t, 'pair.ok');
    if (pairOk.t !== 'pair.ok') throw new Error('Expected pair.ok');
    const secret = openDeviceSecret(pairSecret, ncPair, pairOk.nh, pairOk.hostId, deviceId, pairOk.box)!;
    cPair.close();

    assert.equal(store.getSettings().allowUnattended, true);
    assert.equal(store.getDevice(deviceId)?.unattended, true);
    assert.deepEqual(store.getDevice(deviceId)?.perms, ['view', 'input', 'audio']);

    // Reconnect WITHOUT triggering approval prompt (approver returns false for session!)
    const cAuth = await connectClient(wsUrl);
    const ncAuth = newNonce();
    cAuth.ws.send(JSON.stringify({ t: 'auth.hello', v: PROTOCOL_VERSION, deviceId, nc: ncAuth }));
    const ch = await cAuth.next();
    assert.equal(ch.t, 'auth.challenge');
    if (ch.t !== 'auth.challenge') throw new Error('Expected challenge');
    cAuth.ws.send(JSON.stringify({
      t: 'auth.proof',
      mac: clientAuthProof(secret, deviceId, ch.hostId, ncAuth, ch.nh),
    }));
    const ok = await cAuth.next();
    assert.equal(ok.t, 'auth.ok');

    // Wait for session TTL expiry
    const expired = await cAuth.next();
    assert.equal(expired.t, 'session.end');
    if (expired.t === 'session.end') assert.equal(expired.reason, 'session-expired');
    cAuth.close();
  } finally {
    await core.close();
  }
});

test('LanDiscoveryResponder: replies unicast to cl.discover without secrets', async () => {
  const responder = new LanDiscoveryResponder({
    port: 0,
    getInfo: () => ({ hostId: 'host_disc_1234', hostName: 'AMMUAPPU', signalPort: 47800, hostVersion: '1.1.0' }),
  });
  const port = await responder.start();
  assert.ok(port > 0);

  const client = dgram.createSocket('udp4');
  try {
    const reply = await new Promise<string>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('UDP discovery timeout')), 2000);
      client.once('message', (buf) => {
        clearTimeout(t);
        resolve(buf.toString('utf8'));
      });
      const probe = Buffer.from(JSON.stringify({ t: 'cl.discover', v: PROTOCOL_VERSION }), 'utf8');
      client.send(probe, port, '127.0.0.1');
    });
    const parsed = JSON.parse(reply) as Record<string, unknown>;
    assert.equal(parsed.t, 'cl.announce');
    assert.equal(parsed.hostId, 'host_disc_1234');
    assert.equal(parsed.hostName, 'AMMUAPPU');
    assert.equal(parsed.port, 47800);
    assert.equal(parsed.hostVersion, '1.1.0');
    assert.equal(parsed.hostKey, undefined);
  } finally {
    client.close();
    await responder.close();
  }
});

test('MemoryHostStore: normalizeRelayUrl normalizes https/wss/bare hosts and preserves empty string', () => {
  const store = new MemoryHostStore('RelayNormPC');
  assert.equal(store.updateSettings({ relayUrl: 'https://relay.example.com' }).relayUrl, 'wss://relay.example.com/relay');
  assert.equal(store.updateSettings({ relayUrl: 'wss://relay.example.com' }).relayUrl, 'wss://relay.example.com/relay');
  assert.equal(store.updateSettings({ relayUrl: 'http://192.168.1.5:8787' }).relayUrl, 'ws://192.168.1.5:8787/relay');
  assert.equal(store.updateSettings({ relayUrl: 'relay.example.com' }).relayUrl, 'wss://relay.example.com/relay');
  assert.equal(store.updateSettings({ relayUrl: 'wss://relay.example.com/custom' }).relayUrl, 'wss://relay.example.com/custom');
  assert.equal(store.updateSettings({ relayUrl: '' }).relayUrl, '');
});
