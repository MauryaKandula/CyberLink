import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTrackpadAcceleration,
  mapLetterboxedPoint,
  formatPairCode,
  normalizeHostSignalUrl,
} from './mouseEngine';

test('applyTrackpadAcceleration scales linearly when acceleration is off and boosts fast swipes when on', () => {
  const linear = applyTrackpadAcceleration(10, -5, 1.5, false);
  assert.equal(linear.dx, 15);
  assert.equal(linear.dy, -7.5);

  const boosted = applyTrackpadAcceleration(20, 0, 1.0, true);
  assert.ok(boosted.dx > 20);
  assert.equal(boosted.dy, 0);
});

test('mapLetterboxedPoint accounts for object-fit: contain letterboxing and pillar-boxing', () => {
  // 16:9 video inside a portrait 400x800 container -> rendered 400x225 centered at y=287.5
  const portraitRect = { left: 0, top: 0, width: 400, height: 800 };
  const center = mapLetterboxedPoint(200, 400, portraitRect, 1920, 1080);
  assert.ok(center);
  assert.ok(Math.abs(center.nx - 0.5) < 1e-6);
  assert.ok(Math.abs(center.ny - 0.5) < 1e-6);

  const topEdge = mapLetterboxedPoint(0, 287.5, portraitRect, 1920, 1080);
  assert.ok(topEdge);
  assert.equal(topEdge.nx, 0);
  assert.ok(Math.abs(topEdge.ny - 0) < 1e-6);

  // Clamped above letterbox
  const above = mapLetterboxedPoint(200, 50, portraitRect, 1920, 1080);
  assert.ok(above);
  assert.equal(above.ny, 0);
});

test('formatPairCode formats 16-char code with dashes', () => {
  assert.equal(formatPairCode('abcd1234efgh5678'), 'ABCD-1234-EFGH-5678');
  assert.equal(formatPairCode('ab-cd 12'), 'ABCD-12');
});

test('normalizeHostSignalUrl normalizes bare IP, host:port, ws://, wss://, and https:// URLs', () => {
  assert.equal(normalizeHostSignalUrl('192.168.1.20'), 'ws://192.168.1.20:47800/signal');
  assert.equal(normalizeHostSignalUrl('192.168.1.20:48000'), 'ws://192.168.1.20:48000/signal');
  assert.equal(normalizeHostSignalUrl('wss://pc.local:47800/signal'), 'wss://pc.local:47800/signal');
  assert.equal(normalizeHostSignalUrl('wss://example.trycloudflare.com:443/signal'), 'wss://example.trycloudflare.com/signal');
  assert.equal(normalizeHostSignalUrl('https://example.trycloudflare.com'), 'wss://example.trycloudflare.com/signal');
  assert.equal(normalizeHostSignalUrl('http://192.168.1.15:47800'), 'ws://192.168.1.15:47800/signal');
});
