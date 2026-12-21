/**
 * Zero-Asset Procedural Web Audio Synthesizer & Haptic Feedback Engine
 * Generates Cyberpunk 2077 Cyberdeck tactile audio effects without external MP3/WAV files.
 */

class CyberAudioEngine {
  private ctx: AudioContext | null = null;
  public enabled: boolean = true;

  private getContext(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public triggerHaptic(durationMs: number | number[] = 12) {
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(durationMs);
      } catch {
        // Ignore on unsupported devices
      }
    }
  }

  /**
   * Click: Crisp high-frequency tactile chirp (800Hz -> 1200Hz sine blip, 15ms)
   */
  public playClickChirp(variant: 'left' | 'right' | 'key' = 'left') {
    this.triggerHaptic(variant === 'right' ? [15, 20, 15] : 10);
    const ctx = this.getContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = variant === 'key' ? 'triangle' : 'sine';
      const startFreq = variant === 'right' ? 620 : variant === 'key' ? 920 : 800;
      const endFreq = variant === 'right' ? 980 : variant === 'key' ? 1350 : 1200;

      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.018);

      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.024);
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * Mode Switch: Futuristic hydraulic servo transition sweep
   */
  public playModeSwitchSweep() {
    this.triggerHaptic(18);
    const ctx = this.getContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.075);

      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.09);
    } catch {
      // Ignore
    }
  }

  /**
   * Power action: Deep low-pass sub-bass drop (120Hz -> 40Hz)
   */
  public playPowerSubDrop() {
    this.triggerHaptic([35, 30, 60]);
    const ctx = this.getContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(120, now);
      osc.frequency.exponentialRampToValueAtTime(40, now + 0.22);

      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.25);
    } catch {
      // Ignore
    }
  }
}

export const cyberAudio = new CyberAudioEngine();
