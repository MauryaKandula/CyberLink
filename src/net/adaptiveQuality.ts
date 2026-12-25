import { STREAM_PROFILES, type StreamProfileId } from '../../shared/protocol.ts';
import type { LiveStats } from './types.ts';

export type AdaptiveStep = 'saver' | 'ghost' | 'balanced' | 'overdrive';

const LADDER: readonly AdaptiveStep[] = ['saver', 'ghost', 'balanced', 'overdrive'];

export interface AdaptiveQualityOptions {
  initialProfile?: AdaptiveStep;
  allowOverdrive?: boolean;
  downgradeAfterSamples?: number;
  upgradeAfterSamples?: number;
  cooldownAfterDowngradeMs?: number;
}

/**
 * Hysteresis-driven adaptive stream quality controller.
 * Avoids thrashing by requiring sustained degradation before downgrading
 * and a longer healthy window + cooldown before stepping back up.
 */
export class AdaptiveQualityController {
  private index: number;
  private readonly maxIndex: number;
  private readonly downgradeSamples: number;
  private readonly upgradeSamples: number;
  private readonly cooldownMs: number;

  private degradedStreak = 0;
  private healthyStreak = 0;
  private lastDowngradeAt = 0;

  constructor(opts: AdaptiveQualityOptions = {}) {
    this.maxIndex = opts.allowOverdrive ? LADDER.indexOf('overdrive') : LADDER.indexOf('balanced');
    const initial = opts.initialProfile ?? 'balanced';
    this.index = Math.min(this.maxIndex, Math.max(0, LADDER.indexOf(initial)));
    this.downgradeSamples = opts.downgradeAfterSamples ?? 3;
    this.upgradeSamples = opts.upgradeAfterSamples ?? 12;
    this.cooldownMs = opts.cooldownAfterDowngradeMs ?? 15_000;
  }

  get currentProfile(): AdaptiveStep {
    return LADDER[this.index];
  }

  reset(profile: AdaptiveStep = 'balanced'): void {
    this.index = Math.min(this.maxIndex, Math.max(0, LADDER.indexOf(profile)));
    this.degradedStreak = 0;
    this.healthyStreak = 0;
    this.lastDowngradeAt = 0;
  }

  /**
   * Feeds a 1 Hz LiveStats sample and returns a new target profile if a switch
   * is warranted, or null to keep the current profile.
   */
  observe(stats: LiveStats, nowMs: number = Date.now()): StreamProfileId | null {
    const targetFps = STREAM_PROFILES[this.currentProfile].fps;
    const loss = stats.packetLossPct ?? 0;
    const rtt = stats.rttMs ?? 0;
    const dec = stats.decodeMs ?? 0;
    const fps = stats.fps;

    const isDegraded =
      loss >= 2.5 ||
      rtt >= 120 ||
      dec >= 22 ||
      (fps !== null && fps > 0 && targetFps >= 60 && fps < targetFps * 0.65);

    const isHealthy =
      loss < 0.5 &&
      rtt < 45 &&
      dec < 10 &&
      (fps === null || fps >= targetFps * 0.9);

    if (isDegraded) {
      this.degradedStreak += 1;
      this.healthyStreak = 0;
      if (this.degradedStreak >= this.downgradeSamples && this.index > 0) {
        this.index -= 1;
        this.degradedStreak = 0;
        this.lastDowngradeAt = nowMs;
        return this.currentProfile;
      }
      return null;
    }

    if (isHealthy) {
      this.degradedStreak = 0;
      this.healthyStreak += 1;
      const cooledDown = this.lastDowngradeAt === 0 || nowMs - this.lastDowngradeAt >= this.cooldownMs;
      if (this.healthyStreak >= this.upgradeSamples && cooledDown && this.index < this.maxIndex) {
        this.index += 1;
        this.healthyStreak = 0;
        return this.currentProfile;
      }
      return null;
    }

    // Neutral band: decay streaks gradually without jumping
    this.degradedStreak = 0;
    this.healthyStreak = 0;
    return null;
  }
}
