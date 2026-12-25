import test from 'node:test';
import assert from 'node:assert/strict';
import { AdaptiveQualityController } from './adaptiveQuality.ts';
import type { LiveStats } from './types.ts';

function makeStats(overrides: Partial<LiveStats> = {}): LiveStats {
  return {
    rttMs: 12,
    fps: 60,
    bitrateKbps: 12000,
    width: 1920,
    height: 1080,
    packetLossPct: 0,
    jitterMs: 1,
    jitterBufferMs: 2,
    decodeMs: 4,
    framesDropped: 0,
    codec: 'H264',
    decoderImpl: 'MediaCodec',
    powerEfficientDecoder: true,
    qualityLimitationReason: 'none',
    candidateType: 'host',
    path: 'direct',
    inputRttMs: 10,
    ...overrides,
  };
}

test('AdaptiveQualityController: static desktop low FPS (VFR) NEVER downgrades', () => {
  const ctrl = new AdaptiveQualityController({
    initialProfile: 'balanced',
    allowOverdrive: true,
    downgradeAfterSamples: 3,
    upgradeAfterSamples: 4,
    cooldownAfterDowngradeMs: 10_000,
    warmupMs: 2_000,
  });

  // Prime start clock + pass warmup
  assert.equal(ctrl.observe(makeStats({ fps: 3 }), 1000), null);
  for (let t = 3000; t <= 12000; t += 1000) {
    assert.equal(ctrl.observe(makeStats({ fps: 4, packetLossPct: 0, rttMs: 8, decodeMs: 3 }), t), null);
  }
  assert.equal(ctrl.currentProfile, 'balanced');
});

test('AdaptiveQualityController: ignores warmup & transient spikes, downgrades only on sustained congestion', () => {
  const ctrl = new AdaptiveQualityController({
    initialProfile: 'balanced',
    allowOverdrive: true,
    downgradeAfterSamples: 3,
    upgradeAfterSamples: 4,
    cooldownAfterDowngradeMs: 10_000,
    warmupMs: 5_000,
  });

  // Warmup period suppresses premature downgrades
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 6 }), 1000), null);
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 6 }), 2000), null);
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 6 }), 3000), null);
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 6 }), 4000), null);
  assert.equal(ctrl.currentProfile, 'balanced');

  // Brief 2-second packet loss spike after warmup must NOT downgrade
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 5 }), 7000), null);
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 5 }), 8000), null);
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 0 }), 9000), null);
  assert.equal(ctrl.currentProfile, 'balanced');

  // Sustained 3-second RTT degradation DOES downgrade: balanced -> ghost
  assert.equal(ctrl.observe(makeStats({ rttMs: 180 }), 10000), null);
  assert.equal(ctrl.observe(makeStats({ rttMs: 180 }), 11000), null);
  assert.equal(ctrl.observe(makeStats({ rttMs: 180 }), 12000), 'ghost');
  assert.equal(ctrl.currentProfile, 'ghost');

  // Further decode stall degradation (after post-step warmup): ghost -> saver
  assert.equal(ctrl.observe(makeStats({ decodeMs: 30 }), 18000), null);
  assert.equal(ctrl.observe(makeStats({ decodeMs: 30 }), 19000), null);
  assert.equal(ctrl.observe(makeStats({ decodeMs: 30 }), 20000), 'saver');
  assert.equal(ctrl.currentProfile, 'saver');

  // Floor holds at saver
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 10 }), 26000), null);
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 10 }), 27000), null);
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 10 }), 28000), null);
  assert.equal(ctrl.currentProfile, 'saver');
});

test('AdaptiveQualityController: respects cooldown before stepping back up', () => {
  const ctrl = new AdaptiveQualityController({
    initialProfile: 'balanced',
    allowOverdrive: false,
    downgradeAfterSamples: 2,
    upgradeAfterSamples: 3,
    cooldownAfterDowngradeMs: 15_000,
    warmupMs: 0,
  });

  // Downgrade at t=2000
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 4 }), 1000), null);
  assert.equal(ctrl.observe(makeStats({ packetLossPct: 4 }), 2000), 'ghost');

  // Healthy for 3 samples before cooldown expires (t=5000 < 17000) -> no upgrade yet
  assert.equal(ctrl.observe(makeStats(), 3000), null);
  assert.equal(ctrl.observe(makeStats(), 4000), null);
  assert.equal(ctrl.observe(makeStats(), 5000), null);
  assert.equal(ctrl.currentProfile, 'ghost');

  // After cooldown expires (t=18000 >= 17000) -> upgrade back to balanced
  assert.equal(ctrl.observe(makeStats(), 18_000), 'balanced');
  assert.equal(ctrl.currentProfile, 'balanced');

  // Ceiling holds at balanced when allowOverdrive is false
  assert.equal(ctrl.observe(makeStats(), 19_000), null);
  assert.equal(ctrl.observe(makeStats(), 20_000), null);
  assert.equal(ctrl.observe(makeStats(), 21_000), null);
  assert.equal(ctrl.currentProfile, 'balanced');
});
