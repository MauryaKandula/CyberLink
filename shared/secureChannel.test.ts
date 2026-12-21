import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newPairSecret, formatPairCode, parsePairCode, newNonce, pairRequestMac, verifyPairRequest,
  sealDeviceSecret, openDeviceSecret, randomBytes, clientAuthProof, verifyClientAuthProof,
  hostAuthProof, verifyHostAuthProof, deriveSessionKey, SecureSignalChannel, b64u, unb64u,
} from './secureChannel';
import {
  encodeRelMove, encodeAbsMove, encodeGamepad, decodeInput, validateCtrlClientMsg,
  sanitizeFileName, BLOCKED_FILE_EXT, requiredPermission,
} from './protocol';

test('pair code round-trips and tolerates formatting', () => {
  for (let i = 0; i < 50; i++) {
    const s = newPairSecret();
    const code = formatPairCode(s);
    assert.match(code, /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.deepEqual(parsePairCode(code.toLowerCase().replace(/-/g, ' ')), s);
  }
  assert.equal(parsePairCode('1234'), null);
  assert.equal(parsePairCode('UUUU-UUUU-UUUU-UUUU'), null);
});

test('pairing: valid request verifies, tampering fails, sealed secret opens only with right inputs', () => {
  const ps = newPairSecret();
  const nc = newNonce();
  const req = { deviceId: 'dev_abcdefgh', deviceName: 'S24 Ultra', platform: 'android', nc, mac: '' };
  req.mac = pairRequestMac(ps, req.deviceId, req.deviceName, req.platform, nc);
  assert.ok(verifyPairRequest(ps, req));
  assert.ok(!verifyPairRequest(ps, { ...req, deviceName: 'Evil' }));
  assert.ok(!verifyPairRequest(newPairSecret(), req));
  assert.ok(!verifyPairRequest(ps, { ...req, mac: 'not*b64' }));

  const nh = newNonce();
  const secret = randomBytes(32);
  const box = sealDeviceSecret(ps, nc, nh, 'host_12345678', req.deviceId, secret);
  assert.deepEqual(openDeviceSecret(ps, nc, nh, 'host_12345678', req.deviceId, box), secret);
  assert.equal(openDeviceSecret(newPairSecret(), nc, nh, 'host_12345678', req.deviceId, box), null);
  assert.equal(openDeviceSecret(ps, nc, nh, 'host_other000', req.deviceId, box), null);
  const raw = unb64u(box); raw[30] ^= 1;
  assert.equal(openDeviceSecret(ps, nc, nh, 'host_12345678', req.deviceId, b64u(raw)), null);
});

test('mutual auth proofs are direction-bound', () => {
  const s = randomBytes(32), nc = newNonce(), nh = newNonce();
  const c = clientAuthProof(s, 'd', 'h', nc, nh);
  const h = hostAuthProof(s, 'd', 'h', nc, nh);
  assert.ok(verifyClientAuthProof(s, c, 'd', 'h', nc, nh));
  assert.ok(verifyHostAuthProof(s, h, 'd', 'h', nc, nh));
  assert.ok(!verifyClientAuthProof(s, h, 'd', 'h', nc, nh), 'host proof must not pass as client proof');
  assert.ok(!verifyClientAuthProof(randomBytes(32), c, 'd', 'h', nc, nh));
  assert.ok(!verifyClientAuthProof(s, c, 'd', 'h', nc, newNonce()));
});

test('sealed signaling rejects tamper, replay, reflection', () => {
  const s = randomBytes(32), nc = newNonce(), nh = newNonce();
  const k = deriveSessionKey(s, nc, nh);
  const client = new SecureSignalChannel(k, 'client');
  const host = new SecureSignalChannel(k, 'host');
  const e1 = client.seal({ k: 'offer', sdp: 'v=0 fingerprint:sha-256 AA' });
  assert.deepEqual(host.open(e1), { k: 'offer', sdp: 'v=0 fingerprint:sha-256 AA' });
  assert.equal(host.open(e1), null, 'replay rejected');
  const e2 = client.seal({ k: 'offer', sdp: 'x' });
  assert.equal(host.open({ ...e2, body: e2.body.replace('x', 'y') }), null, 'tamper rejected');
  assert.equal(client.open(client.seal({ k: 'bye' })), null, 'reflection rejected');
  const wrongKey = new SecureSignalChannel(deriveSessionKey(randomBytes(32), nc, nh), 'host');
  assert.equal(wrongKey.open(client.seal({ k: 'restart' })), null);
});

test('binary input codec round-trips, clamps and rejects malformed frames', () => {
  assert.deepEqual(decodeInput(encodeRelMove(12, -7)), { op: 'rel', dx: 12, dy: -7 });
  assert.deepEqual(decodeInput(encodeRelMove(1e9, -1e9)), { op: 'rel', dx: 32767, dy: -32768 });
  const a = decodeInput(encodeAbsMove(0.5, 2));
  assert.ok(a && a.op === 'abs' && Math.abs(a.x - 0.5) < 1e-4 && a.y === 1);
  const g = { buttons: 0b101, lx: -32768, ly: 32767, rx: 0, ry: 5, lt: 255, rt: 3 };
  assert.deepEqual(decodeInput(encodeGamepad(g)), { op: 'gamepad', s: g });
  assert.equal(decodeInput(new Uint8Array([1, 2])), null);
  assert.equal(decodeInput(new Uint8Array([99, 0, 0, 0, 0])), null);
  assert.equal(decodeInput(new Uint8Array([])), null);
});

test('ctrl validation is strict and permission-mapped', () => {
  assert.deepEqual(validateCtrlClientMsg({ k: 'key', code: 'KeyA', d: true }), { k: 'key', code: 'KeyA', d: true });
  assert.equal(validateCtrlClientMsg({ k: 'key', code: 'Key A;rm', d: true }), null);
  assert.equal(validateCtrlClientMsg({ k: 'exec', cmd: 'calc' }), null);
  assert.equal(validateCtrlClientMsg({ k: 'shortcut', id: '__proto__' }), null);
  assert.equal(validateCtrlClientMsg({ k: 'text', s: 'x'.repeat(5000) }), null);
  assert.deepEqual(validateCtrlClientMsg({ k: 'wheel', dx: 0, dy: 1e9 }), { k: 'wheel', dx: 0, dy: 2400 });
  assert.equal(validateCtrlClientMsg(null), null);
  assert.equal(requiredPermission({ k: 'power', a: 'lock' }), 'power');
  assert.equal(requiredPermission({ k: 'clip', text: '' }), 'clipboard');
  assert.equal(requiredPermission({ k: 'btn', b: 'left', d: true }), 'input');
});

test('file names are sanitized and executables blocked', () => {
  assert.equal(sanitizeFileName('..\\..\\Windows\\evil.txt'), '_.._Windows_evil.txt');
  assert.equal(sanitizeFileName('../../etc/passwd'), '_.._etc_passwd');
  assert.equal(sanitizeFileName('CON.txt'), '_CON.txt');
  assert.equal(sanitizeFileName(''), null);
  assert.ok(BLOCKED_FILE_EXT.test('setup.EXE'));
  assert.ok(!BLOCKED_FILE_EXT.test('photo.jpg'));
});
