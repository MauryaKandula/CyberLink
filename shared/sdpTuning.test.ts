import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCaptureDimensions, tuneVideoSdp } from './sdpTuning.ts';

const SAMPLE_SDP = [
  'v=0',
  'o=- 123 2 IN IP4 127.0.0.1',
  's=-',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',
  'c=IN IP4 0.0.0.0',
  'a=fingerprint:sha-256 AA:BB:CC:DD',
  'a=rtpmap:111 opus/48000/2',
  'a=fmtp:111 minptime=10;useinbandfec=1',
  'm=video 9 UDP/TLS/RTP/SAVPF 96 97',
  'c=IN IP4 0.0.0.0',
  'b=AS:500',
  'a=fingerprint:sha-256 11:22:33:44',
  'a=rtpmap:96 H264/90000',
  'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
  'a=rtpmap:97 VP9/90000',
  'a=rtpmap:98 rtx/90000',
  '',
].join('\r\n');

test('tuneVideoSdp: injects b=AS, b=TIAS, x-google bitrate params and preserves DTLS fingerprints', () => {
  const tuned = tuneVideoSdp(SAMPLE_SDP, {
    startBitrateKbps: 10000,
    minBitrateKbps: 3000,
    maxBitrateKbps: 20000,
    audioBitrateKbps: 128,
  });

  // Preserves DTLS fingerprints untouched
  assert.ok(tuned.includes('a=fingerprint:sha-256 AA:BB:CC:DD'));
  assert.ok(tuned.includes('a=fingerprint:sha-256 11:22:33:44'));

  // Replaces old b=AS:500 with b=AS:20000 and adds b=TIAS:20000000
  assert.ok(!tuned.includes('b=AS:500'));
  assert.ok(tuned.includes('b=AS:20000\r\n'));
  assert.ok(tuned.includes('b=TIAS:20000000\r\n'));

  // Injects H264 fmtp tuning without duplicating keys
  assert.ok(tuned.includes('x-google-min-bitrate=3000'));
  assert.ok(tuned.includes('x-google-start-bitrate=10000'));
  assert.ok(tuned.includes('x-google-max-bitrate=20000'));

  // Adds missing fmtp for VP9 (pt 97), leaves rtx (pt 98) alone
  assert.ok(tuned.includes('a=fmtp:97 x-google-min-bitrate=3000;x-google-start-bitrate=10000;x-google-max-bitrate=20000'));
  assert.ok(!tuned.includes('a=fmtp:98'));

  // Opus audio tuned cleanly without video bitrate keys
  assert.ok(tuned.includes('a=fmtp:111 minptime=10;useinbandfec=1;maxaveragebitrate=128000'));
});

test('tuneVideoSdp: idempotent when applied twice', () => {
  const once = tuneVideoSdp(SAMPLE_SDP, { startBitrateKbps: 8000, minBitrateKbps: 2000, maxBitrateKbps: 18000 });
  const twice = tuneVideoSdp(once, { startBitrateKbps: 8000, minBitrateKbps: 2000, maxBitrateKbps: 18000 });
  assert.equal(twice, once);
});

test('computeCaptureDimensions: portrait phone NEVER crushes desktop capture resolution', () => {
  // Galaxy S24 Ultra held in portrait mode (e.g. CSS 384x854 @ 2x -> 768x1708)
  const dim = computeCaptureDimensions('balanced', {
    clientMaxWidth: 768,
    clientMaxHeight: 1708,
    monitorWidth: 1920,
    monitorHeight: 1080,
  });
  assert.equal(dim.width, 1920);
  assert.equal(dim.height, 1080);
  assert.equal(dim.fps, 60);
});

test('computeCaptureDimensions: preserves native 16:10 1920x1200 clarity on balanced/auto', () => {
  const dim = computeCaptureDimensions('balanced', {
    clientMaxWidth: 1920,
    clientMaxHeight: 1080,
    monitorWidth: 1920,
    monitorHeight: 1200,
  });
  // Native 1920x1200 capped neatly inside 1920x1080 landscape or native if client allows
  assert.ok(dim.width >= 1728 && dim.width <= 1920);
  assert.equal(dim.fps, 60);

  const dimNative = computeCaptureDimensions('balanced', {
    monitorWidth: 1920,
    monitorHeight: 1200,
  });
  assert.equal(dimNative.width, 1920);
  assert.equal(dimNative.height, 1200);
});

test('computeCaptureDimensions: overdrive targets 1080p120 and ghost targets 720p60', () => {
  const od = computeCaptureDimensions('overdrive', { monitorWidth: 2560, monitorHeight: 1440 });
  assert.equal(od.width, 1920);
  assert.equal(od.height, 1080);
  assert.equal(od.fps, 120);

  const gh = computeCaptureDimensions('ghost', { monitorWidth: 1920, monitorHeight: 1080 });
  assert.equal(gh.width, 1280);
  assert.equal(gh.height, 720);
  assert.equal(gh.fps, 60);

  const mob = computeCaptureDimensions('saver', { monitorWidth: 1920, monitorHeight: 1080 });
  assert.equal(mob.width, 1280);
  assert.equal(mob.height, 720);
  assert.equal(mob.fps, 30);
});
