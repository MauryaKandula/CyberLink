import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { cyberAudio } from './cyberAudio';

let hapticsEnabled = true;
let soundsEnabled = false;

export function configureFeedback(opts: { haptics: boolean; sounds: boolean }): void {
  hapticsEnabled = opts.haptics;
  soundsEnabled = opts.sounds;
  cyberAudio.enabled = opts.sounds;
}

export function triggerHaptic(style: 'light' | 'medium' | 'heavy' = 'light'): void {
  if (!hapticsEnabled) return;
  if (Capacitor.isNativePlatform()) {
    const impact =
      style === 'heavy'
        ? ImpactStyle.Heavy
        : style === 'medium'
          ? ImpactStyle.Medium
          : ImpactStyle.Light;
    Haptics.impact({ style: impact }).catch(() => {});
    return;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(style === 'heavy' ? 24 : style === 'medium' ? 14 : 8);
    } catch {
      // Ignore
    }
  }
}

export function playUiFeedback(kind: 'click' | 'right' | 'key' | 'mode' | 'power'): void {
  triggerHaptic(kind === 'power' ? 'heavy' : kind === 'mode' || kind === 'right' ? 'medium' : 'light');
  if (!soundsEnabled) return;
  if (kind === 'mode') cyberAudio.playModeSwitchSweep();
  else if (kind === 'power') cyberAudio.playPowerSubDrop();
  else cyberAudio.playClickChirp(kind === 'right' ? 'right' : kind === 'key' ? 'key' : 'left');
}
