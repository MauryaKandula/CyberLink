import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasPermission,
  sanitizeScopes,
  sanitizeDeviceName,
  sanitizeFilename,
  isSessionExpired,
  isPrivateLanAddress,
  selectBestTransport,
  selectAdaptiveProfile,
  validateMacroButton,
  formatBytes,
  parsePairingHash,
} from './astraEngine';
import {
  DEFAULT_TURN_TTL_SECONDS,
  buildIceServersConfig,
  evaluateConnectionModes,
  generateEphemeralTurnCredentials,
  isOriginAllowed,
  parseBooleanEnv,
  parseCorsOrigins,
} from './networkConfig';

test('permission and scope helpers enforce least-privilege access', () => {
  assert.equal(hasPermission(['input', 'screen'], 'input'), true);
  assert.equal(hasPermission(['input', 'screen'], 'power'), false);
  assert.deepEqual(sanitizeScopes(['input', 'power', 'bogus'], false), ['input']);
  assert.deepEqual(sanitizeScopes(['input', 'input', 'files'], true), ['input', 'files']);
});

test('sanitizers neutralize unsafe names and path traversal characters', () => {
  assert.equal(sanitizeDeviceName('<script>S24 Ultra</script>'), 'scriptS24 Ultra/script');
  assert.equal(sanitizeFilename('../../etc/passwd'), '.._.._etc_passwd');
  assert.equal(sanitizeDeviceName('   '), 'Remote Device');
});

test('session expiry and transport selector choose optimal real path', () => {
  assert.equal(isSessionExpired(Date.now() - 1000), true);
  assert.equal(isSessionExpired(Date.now() + 60000), false);

  assert.equal(isPrivateLanAddress('192.168.0.2'), true);
  assert.equal(isPrivateLanAddress('10.20.30.40'), true);
  assert.equal(isPrivateLanAddress('172.16.5.1'), true);
  assert.equal(isPrivateLanAddress('8.8.8.8'), false);

  assert.equal(
    selectBestTransport({
      webrtcConnected: true,
      lanBridgeEnabled: true,
      wsConnected: true,
      isPrivateLanIp: true,
    }).transport,
    'webrtc-p2p'
  );
  assert.equal(
    selectBestTransport({
      webrtcConnected: false,
      lanBridgeEnabled: true,
      wsConnected: true,
      isPrivateLanIp: true,
    }).transport,
    'lan-direct'
  );
  assert.equal(
    selectBestTransport({
      webrtcConnected: false,
      lanBridgeEnabled: false,
      wsConnected: true,
      isPrivateLanIp: true,
    }).transport,
    'encrypted-relay'
  );
  assert.equal(
    selectBestTransport({
      webrtcConnected: false,
      lanBridgeEnabled: false,
      wsConnected: false,
      isPrivateLanIp: false,
    }).transport,
    'local-preview'
  );
});

test('adaptive streaming quality profile responds to real RTT and loss', () => {
  assert.equal(selectAdaptiveProfile('auto', 12, 0.1).id, 'ultra');
  assert.equal(selectAdaptiveProfile('auto', 45, 0.5).id, 'balanced');
  assert.equal(selectAdaptiveProfile('auto', 160, 1).id, 'battery');
  assert.equal(selectAdaptiveProfile('auto', 25, 6).id, 'battery');
  assert.equal(selectAdaptiveProfile('battery', 5, 0).id, 'battery');
});

test('custom command deck validator and byte formatter behave accurately', () => {
  assert.equal(validateMacroButton({ label: '', payload: 'WIN+D' }), null);
  const valid = validateMacroButton({
    label: 'Lock Rig',
    commandType: 'shortcut',
    payload: 'WIN+L',
    accent: 'amber',
  });
  assert.ok(valid);
  assert.equal(valid.label, 'Lock Rig');
  assert.equal(valid.commandType, 'shortcut');

  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.00 MB');
});

test('CORS_ORIGIN stays optional with secure same-origin defaults and rejects wildcards', () => {
  assert.deepEqual(parseCorsOrigins(undefined), []);
  assert.deepEqual(parseCorsOrigins(' * , https://app.example.com/ '), ['https://app.example.com']);
  assert.equal(isOriginAllowed(undefined, 'localhost:3000', []), true);
  assert.equal(isOriginAllowed('http://localhost:3000', 'localhost:3000', []), true);
  assert.equal(isOriginAllowed('https://evil.example.com', 'localhost:3000', []), false);
  assert.equal(
    isOriginAllowed('https://app.example.com', 'api.example.com', ['https://app.example.com']),
    true
  );
  assert.equal(parseBooleanEnv(undefined, false), false);
  assert.equal(parseBooleanEnv('true', false), true);
  assert.equal(parseBooleanEnv('false', true), false);
});

test('ICE_SERVERS defaults to Google STUN and supports static & ephemeral authenticated TURN', () => {
  const stunDefault = buildIceServersConfig({});
  assert.equal(stunDefault.mode, 'public-stun-default');
  assert.equal(stunDefault.turnEnabled, false);
  assert.ok(JSON.stringify(stunDefault.iceServers).includes('stun.l.google.com:19302'));

  const staticTurn = buildIceServersConfig({
    TURN_URLS: 'turns:turn.example.com:5349?transport=tcp',
    TURN_USERNAME: 'demo-user',
    TURN_CREDENTIAL: 'demo-pass',
  });
  assert.equal(staticTurn.mode, 'authenticated-turn');
  assert.equal(staticTurn.turnEnabled, true);
  assert.equal(staticTurn.iceServers[1].username, 'demo-user');

  const ephemeral = buildIceServersConfig(
    {
      TURN_URLS: 'turns:turn.example.com:5349',
      TURN_SHARED_SECRET: 'test-only-secret',
      TURN_TTL_SECONDS: '1800',
    },
    1700000000
  );
  assert.equal(ephemeral.mode, 'ephemeral-turn');
  assert.equal(ephemeral.turnEnabled, true);
  assert.equal(ephemeral.ttlSeconds, 1800);
  const expected = generateEphemeralTurnCredentials('test-only-secret', 1800, 'cyberlink', 1700000000);
  assert.equal(ephemeral.iceServers[1].username, expected.username);
  assert.equal(ephemeral.iceServers[1].credential, expected.credential);

  const customJson = buildIceServersConfig({
    ICE_SERVERS: JSON.stringify([{ urls: 'turns:custom.turn.local:5349', username: 'u', credential: 'c' }]),
  });
  assert.equal(customJson.mode, 'custom-json');
  assert.equal(customJson.turnEnabled, true);
});

test('connection modes degrade gracefully without TURN and parse QR pairing hash securely', () => {
  assert.equal(DEFAULT_TURN_TTL_SECONDS, 3600);
  const degraded = evaluateConnectionModes({
    lanBridgeEnabled: false,
    isPrivateLan: true,
    turnEnabled: false,
    iceMode: 'public-stun-default',
  });
  assert.equal(degraded.length, 3);
  assert.equal(degraded[0].id, 'local-lan');
  assert.equal(degraded[0].available, false);
  assert.equal(degraded[1].id, 'direct-p2p');
  assert.equal(degraded[1].available, true);
  assert.equal(degraded[2].id, 'turn-relay');
  assert.equal(degraded[2].available, false);

  const full = evaluateConnectionModes({
    lanBridgeEnabled: true,
    isPrivateLan: true,
    turnEnabled: true,
    iceMode: 'ephemeral-turn',
  });
  assert.equal(full[0].available, true);
  assert.equal(full[1].available, true);
  assert.equal(full[2].available, true);

  assert.deepEqual(parsePairingHash('#pair=ip-192-168-0-2-1978&code=482910'), {
    roomId: 'IP-192-168-0-2-1978',
    code: '482910',
  });
  assert.equal(parsePairingHash('#pair=ROOM&code=bad'), null);
  assert.equal(parsePairingHash(''), null);
});


