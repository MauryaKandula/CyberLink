import type { ShortcutId, StreamProfileId } from '../../shared/protocol';

export type UiProfile = 'stealth' | 'overdrive' | 'ghost';

export type DoubleTapAction = 'double-click' | 'right-click';

export interface AppSettings {
  uiProfile: UiProfile;
  defaultStreamProfile: StreamProfileId;
  audio: boolean;
  trackpadSensitivity: number;
  trackpadAcceleration: boolean;
  naturalScrolling: boolean;
  doubleTapAction: DoubleTapAction;
  allowRemoteRelay: boolean;
  haptics: boolean;
  sounds: boolean;
  showStats: boolean;
  keepAwake: boolean;
  onboardingDone: boolean;
  customShortcuts: ShortcutId[];
}

const STORAGE_KEY = 'cyberlink_settings_v2';

export const DEFAULT_CUSTOM_SHORTCUTS: ShortcutId[] = [
  'copy',
  'paste',
  'alt_tab',
  'task_manager',
  'show_desktop',
  'snip',
  'undo',
  'save',
];

export const DEFAULT_SETTINGS: AppSettings = {
  uiProfile: 'stealth',
  defaultStreamProfile: 'auto',
  audio: true,
  trackpadSensitivity: 1.5,
  trackpadAcceleration: true,
  naturalScrolling: false,
  doubleTapAction: 'double-click',
  allowRemoteRelay: true,
  haptics: true,
  sounds: false,
  showStats: false,
  keepAwake: true,
  onboardingDone: false,
  customShortcuts: DEFAULT_CUSTOM_SHORTCUTS,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      customShortcuts: Array.isArray(parsed.customShortcuts) && parsed.customShortcuts.length > 0
        ? parsed.customShortcuts
        : DEFAULT_CUSTOM_SHORTCUTS,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function applyUiProfile(profile: UiProfile): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.ui = profile;
  }
}
