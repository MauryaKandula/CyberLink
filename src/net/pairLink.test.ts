import test from 'node:test';
import assert from 'node:assert/strict';
import { b64u, formatPairCode, newPairSecret, utf8 } from '../../shared/secureChannel.ts';
import { normalizeManualHostUrl, parsePairLink } from './pairLink.ts';

test('parsePairLink decodes #pair= fragment, full URL, and cyberlink://pair?d= deep link', () => {
  const code = formatPairCode(newPairSecret());
  const payload = {
    u: 'ws://192.168.1.42:47800/signal',
    c: code,
    n: 'DESKTOP-CYBER',
    h: 'host_12345678',
    r: 'wss://relay.cyberlink.dev/relay',
  };
  const encoded = b64u(utf8.encode(JSON.stringify(payload)));

  const fromHash = parsePairLink(`#pair=${encoded}`);
  assert.deepEqual(fromHash, {
    url: payload.u,
    pairCode: payload.c,
    hostName: payload.n,
    hostId: payload.h,
    relayUrl: payload.r,
  });

  const fromFullUrl = parsePairLink(`https://app.cyberlink.dev/#pair=${encoded}`);
  assert.deepEqual(fromFullUrl, fromHash);

  const fromDeepLink = parsePairLink(`cyberlink://pair?d=${encoded}`);
  assert.deepEqual(fromDeepLink, fromHash);
});

test('parsePairLink rejects malformed payloads, bad codes, bad URLs, and invalid hostId', () => {
  const validCode = formatPairCode(newPairSecret());
  const make = (obj: unknown) => `#pair=${b64u(utf8.encode(JSON.stringify(obj)))}`;

  assert.equal(parsePairLink(''), null);
  assert.equal(parsePairLink('#pair=not*valid*b64'), null);
  assert.equal(parsePairLink('cyberlink://other?d=abc'), null);
  assert.equal(parsePairLink(make({ u: 'http://192.168.1.2:47800/signal', c: validCode })), null);
  assert.equal(parsePairLink(make({ u: 'ws://192.168.1.2:47800/signal', c: 'BAD-CODE' })), null);
  assert.equal(parsePairLink(make({ u: 'ws://192.168.1.2:47800/signal', c: validCode, h: 'bad' })), null);
  assert.equal(parsePairLink(make({ u: 'ws://192.168.1.2:47800/signal', c: validCode, r: 'https://bad' })), null);
});

test('normalizeManualHostUrl handles IPv4, IPv6, hostnames, ports, and ws/wss URLs', () => {
  assert.equal(normalizeManualHostUrl('192.168.1.50'), 'ws://192.168.1.50:47800/signal');
  assert.equal(normalizeManualHostUrl('192.168.1.50:49000'), 'ws://192.168.1.50:49000/signal');
  assert.equal(normalizeManualHostUrl('my-rig.local'), 'ws://my-rig.local:47800/signal');
  assert.equal(normalizeManualHostUrl('my-rig.local:12345'), 'ws://my-rig.local:12345/signal');
  assert.equal(normalizeManualHostUrl('[::1]'), 'ws://[::1]:47800/signal');
  assert.equal(normalizeManualHostUrl('[::1]:48123'), 'ws://[::1]:48123/signal');
  assert.equal(normalizeManualHostUrl('::1'), 'ws://[::1]:47800/signal');
  assert.equal(normalizeManualHostUrl('wss://host.example.com:8443/signal'), 'wss://host.example.com:8443/signal');
  assert.equal(normalizeManualHostUrl('wss://relay.example.com/signal'), 'wss://relay.example.com/signal');

  assert.equal(normalizeManualHostUrl(''), null);
  assert.equal(normalizeManualHostUrl('999.1.1.1'), null);
  assert.equal(normalizeManualHostUrl('192.168.1.1:0'), null);
  assert.equal(normalizeManualHostUrl('192.168.1.1:70000'), null);
  assert.equal(normalizeManualHostUrl('192.168.1.1:abc'), null);
  assert.equal(normalizeManualHostUrl('http://192.168.1.1'), null);
});
