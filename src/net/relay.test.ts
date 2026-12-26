import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createRelayServer } from '../../server.ts';

function nextMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const onMsg = (raw: Buffer | string) => {
      cleanup();
      resolve(JSON.parse(raw.toString()) as Record<string, unknown>);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('Socket closed before message'));
    };
    const cleanup = () => {
      ws.off('message', onMsg);
      ws.off('close', onClose);
    };
    ws.on('message', onMsg);
    ws.on('close', onClose);
  });
}

function waitOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) return Promise.resolve();
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });
}

function waitClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

test('relay forwards messages, enforces TOFU hostKey, propagates closes, and enforces 64 KiB limit', async () => {
  const srv = createRelayServer({ serveDist: false });
  await new Promise<void>((resolve) => srv.httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const httpBase = `http://127.0.0.1:${port}`;
  const relayUrl = `ws://127.0.0.1:${port}/relay`;

  const hostId = 'host_relay_test_1';
  const hostKey = 'secret-host-key-0123456789abcdef';

  try {
    // 1. HTTP health & ICE endpoints
    const healthRes = await fetch(`${httpBase}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { status: string; protocol: string };
    assert.equal(health.status, 'ok');
    assert.equal(health.protocol, 'cyberlink-relay-v1');

    const iceRes = await fetch(`${httpBase}/api/ice`);
    assert.equal(iceRes.status, 200);
    const ice = (await iceRes.json()) as { iceServers: unknown[] };
    assert.ok(Array.isArray(ice.iceServers) && ice.iceServers.length > 0);

    // 2. Host registers
    const hostWs = new WebSocket(relayUrl);
    await waitOpen(hostWs);
    hostWs.send(JSON.stringify({ t: 'relay.host', hostId, hostKey }));
    await new Promise((r) => setTimeout(r, 40));

    // 3. Different key for online hostId is rejected (TOFU)
    const evilHostWs = new WebSocket(relayUrl);
    await waitOpen(evilHostWs);
    const evilMsgPromise = nextMessage(evilHostWs);
    const evilClosePromise = waitClose(evilHostWs);
    evilHostWs.send(JSON.stringify({ t: 'relay.host', hostId, hostKey: 'different-host-key-0123456789' }));
    const evilErr = await evilMsgPromise;
    assert.equal(evilErr.t, 'relay.error');
    assert.equal(evilErr.reason, 'host_key_mismatch');
    const evilClosed = await evilClosePromise;
    assert.equal(evilClosed.code, 1008);

    // 4. Client connects and forwards messages both ways
    const clientWs = new WebSocket(relayUrl);
    await waitOpen(clientWs);
    const hostOpenPromise = nextMessage(hostWs);
    clientWs.send(JSON.stringify({ t: 'relay.client', hostId }));
    const openMsg = await hostOpenPromise;
    assert.equal(openMsg.t, 'relay.open');
    const connId = openMsg.connId as string;
    assert.ok(typeof connId === 'string' && connId.length > 5);

    const hostForwardedPromise = nextMessage(hostWs);
    clientWs.send(JSON.stringify({ t: 'auth.hello', v: 1, deviceId: 'dev_12345678', nc: 'abc' }));
    const forwarded = await hostForwardedPromise;
    assert.equal(forwarded.t, 'relay.msg');
    assert.equal(forwarded.connId, connId);
    assert.deepEqual(forwarded.m, { t: 'auth.hello', v: 1, deviceId: 'dev_12345678', nc: 'abc' });

    const clientRecvPromise = nextMessage(clientWs);
    hostWs.send(JSON.stringify({ t: 'relay.msg', connId, m: { t: 'auth.challenge', hostId } }));
    const clientRecv = await clientRecvPromise;
    assert.deepEqual(clientRecv, { t: 'auth.challenge', hostId });

    // 5. Host reconnects with same key -> replaces old socket and cleanly closes stale clients (1001)
    const hostWs2 = new WebSocket(relayUrl);
    await waitOpen(hostWs2);
    const oldHostClosedPromise = waitClose(hostWs);
    const staleClientClosedPromise = waitClose(clientWs);
    hostWs2.send(JSON.stringify({ t: 'relay.host', hostId, hostKey }));
    await oldHostClosedPromise;
    const staleClose = await staleClientClosedPromise;
    assert.equal(staleClose.code, 1001);

    // 5b. Fresh client connects cleanly to the reconnected host
    const clientWs2 = new WebSocket(relayUrl);
    await waitOpen(clientWs2);
    const host2OpenPromise = nextMessage(hostWs2);
    clientWs2.send(JSON.stringify({ t: 'relay.client', hostId }));
    const openMsg2 = await host2OpenPromise;
    assert.equal(openMsg2.t, 'relay.open');
    const connId2 = openMsg2.connId as string;

    const host2Forwarded = nextMessage(hostWs2);
    clientWs2.send(JSON.stringify({ ping: 123 }));
    const fwd2 = await host2Forwarded;
    assert.deepEqual(fwd2, { t: 'relay.msg', connId: connId2, m: { ping: 123 } });

    // 6. Frame size limit (> 64 KiB rejected)
    const oversizedClient = new WebSocket(relayUrl);
    await waitOpen(oversizedClient);
    oversizedClient.send(JSON.stringify({ t: 'relay.client', hostId }));
    await nextMessage(hostWs2); // relay.open
    const oversizedClosed = waitClose(oversizedClient);
    oversizedClient.send(JSON.stringify({ blob: 'x'.repeat(70 * 1024) }));
    const overResult = await oversizedClosed;
    assert.equal(overResult.code, 1009);

    // 7. Close propagation (host -> client)
    const clientClosedByHost = waitClose(clientWs2);
    hostWs2.send(JSON.stringify({ t: 'relay.close', connId: connId2 }));
    await clientClosedByHost;

    hostWs2.close();
  } finally {
    await srv.close();
  }
});
