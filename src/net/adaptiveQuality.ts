import type { StreamProfileId } from '../../shared/protocol.ts';
import type { LiveStats } from './types.ts';

export type AdaptiveStep = 'saver' | 'ghost' | 'balanced' | 'overdrive';

const LADDER: readonly AdaptiveStep[] = ['saver', 'ghost', 'balanced', 'overdrive'];

export interface AdaptiveQualityOptions {
  initialProfile?: AdaptiveStep;
  allowOverdrive?: boolean;
  downgradeAfterSamples?: number;
  upgradeAfterSamples?: number;
  cooldownAfterDowngradeMs?: number;
  warmupMs?: number;
}

/**
 * VFR-safe, hysteresis-driven adaptive stream quality controller.
 *
 * Key Hyperdrive fix:
 * Windows desktop capture is variable-frame-rate (drops to 1-20 fps when idle).
 * Never treat low FPS alone as network congestion — require real congestion
 * signals (packet loss, RTT spike, decode stall, jitter buffer buildup, or
 * encoder bandwidth/cpu limitation with dropped frames).
 */
export class AdaptiveQualityController {
  private index: number;
  private readonly maxIndex: number;
  private readonly downgradeSamples: number;
  private readonly upgradeSamples: number;
  private readonly cooldownMs: number;
  private readonly warmupMs: number;

  private degradedStreak = 0;
  private healthyStreak = 0;
  private lastDowngradeAt = 0;
  private startedAt = 0;
  private prevDropped: number | null = null;

  constructor(opts: AdaptiveQualityOptions = {}) {
    this.maxIndex = opts.allowOverdrive ? LADDER.indexOf('overdrive') : LADDER.indexOf('balanced');
    const initial = opts.initialProfile ?? 'balanced';
    this.index = Math.min(this.maxIndex, Math.max(0, LADDER.indexOf(initial)));
    this.downgradeSamples = opts.downgradeAfterSamples ?? 3;
    this.upgradeSamples = opts.upgradeAfterSamples ?? 10;
    this.cooldownMs = opts.cooldownAfterDowngradeMs ?? 15_000;
    this.warmupMs = opts.warmupMs ?? 5_000;
  }

  get currentProfile(): AdaptiveStep {
    return LADDER[this.index];
  }

  reset(profile: AdaptiveStep = 'balanced', nowMs: number = 0): void {
    this.index = Math.min(this.maxIndex, Math.max(0, LADDER.indexOf(profile)));
    this.degradedStreak = 0;
    this.healthyStreak = 0;
    this.lastDowngradeAt = 0;
    this.startedAt = nowMs;
    this.prevDropped = null;
  }

  /**
   * Feeds a 1 Hz LiveStats sample and returns a new target profile if a switch
   * is warranted, or null to keep the current profile.
   */
  observe(stats: LiveStats, nowMs: number = Date.now()): StreamProfileId | null {
    if (this.startedAt === 0) {
      this.startedAt = nowMs;
    }

    const droppedNow = stats.framesDropped ?? 0;
    const droppedDelta = this.prevDropped !== null ? Math.max(0, droppedNow - this.prevDropped) : 0;
    this.prevDropped = stats.framesDropped ?? this.prevDropped;

    // Warmup grace period so WebRTC BWE ramp-up never causes premature downgrades
    if (nowMs - this.startedAt < this.warmupMs) {
      return null;
    }

    const loss = stats.packetLossPct ?? 0;
    const rtt = stats.rttMs ?? 0;
    const dec = stats.decodeMs ?? 0;
    const jbuf = stats.jitterBufferMs ?? 0;
    const limit = stats.qualityLimitationReason ?? 'none';

    const encoderLimited = limit === 'bandwidth' || limit === 'cpu';
    const isDegraded =
      loss >= 2.5 ||
      rtt >= 120 ||
      dec >= 22 ||
      jbuf >= 45 ||
      droppedDelta >= 5 ||
      (encoderLimited && droppedDelta >= 2);

    const isHealthy =
      loss < 0.5 &&
      rtt < 45 &&
      dec < 12 &&
      jbuf < 22 &&
      droppedDelta === 0 &&
      !encoderLimited;

    // Require active motion before upgrading above balanced (avoid ramping to 120fps on an idle desktop)
    const canUpgradeToCurrentCeiling =
      this.index < LADDER.indexOf('balanced') ||
      stats.fps === null ||
      stats.fps >= 30;

    if (isDegraded) {
      this.degradedStreak += 1;
      this.healthyStreak = 0;
      if (this.degradedStreak >= this.downgradeSamples && this.index > 0) {
        this.index -= 1;
        this.degradedStreak = 0;
        this.lastDowngradeAt = nowMs;
        this.startedAt = nowMs; // brief settle window after step-down
        return this.currentProfile;
      }
      return null;
    }

    if (isHealthy) {
      this.degradedStreak = 0;
      this.healthyStreak += 1;
      const cooledDown = this.lastDowngradeAt === 0 || nowMs - this.lastDowngradeAt >= this.cooldownMs;
      if (this.healthyStreak >= this.upgradeSamples && cooledDown && this.index < this.maxIndex && canUpgradeToCurrentCeiling) {
        this.index += 1;
        this.healthyStreak = 0;
        return this.currentProfile;
      }
      return null;
    }

    this.degradedStreak = 0;
    this.healthyStreak = 0;
    return null;
  }
}
