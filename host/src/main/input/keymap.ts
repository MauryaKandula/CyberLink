import type { MediaAction } from '../../../../shared/protocol.ts';

export interface KeySpec {
  vk: number;
  scan: number;
  extended?: boolean;
}

/**
 * Complete mapping from standard Web `KeyboardEvent.code` values to Windows
 * Virtual-Key codes (`VK_*`) and Set-1 hardware scancodes (`wScan`) with
 * `KEYEVENTF_EXTENDEDKEY` flags so both desktop apps and raw-input games
 * receive them accurately.
 */
export const KEY_MAP: Readonly<Record<string, KeySpec>> = {
  // Letters (A-Z)
  KeyA: { vk: 0x41, scan: 0x1e },
  KeyB: { vk: 0x42, scan: 0x30 },
  KeyC: { vk: 0x43, scan: 0x2e },
  KeyD: { vk: 0x44, scan: 0x20 },
  KeyE: { vk: 0x45, scan: 0x12 },
  KeyF: { vk: 0x46, scan: 0x21 },
  KeyG: { vk: 0x47, scan: 0x22 },
  KeyH: { vk: 0x48, scan: 0x23 },
  KeyI: { vk: 0x49, scan: 0x17 },
  KeyJ: { vk: 0x4a, scan: 0x24 },
  KeyK: { vk: 0x4b, scan: 0x25 },
  KeyL: { vk: 0x4c, scan: 0x26 },
  KeyM: { vk: 0x4d, scan: 0x32 },
  KeyN: { vk: 0x4e, scan: 0x31 },
  KeyO: { vk: 0x4f, scan: 0x18 },
  KeyP: { vk: 0x50, scan: 0x19 },
  KeyQ: { vk: 0x51, scan: 0x10 },
  KeyR: { vk: 0x52, scan: 0x13 },
  KeyS: { vk: 0x53, scan: 0x1f },
  KeyT: { vk: 0x54, scan: 0x14 },
  KeyU: { vk: 0x55, scan: 0x16 },
  KeyV: { vk: 0x56, scan: 0x2f },
  KeyW: { vk: 0x57, scan: 0x11 },
  KeyX: { vk: 0x58, scan: 0x2d },
  KeyY: { vk: 0x59, scan: 0x15 },
  KeyZ: { vk: 0x5a, scan: 0x2c },

  // Top-row Digits (0-9)
  Digit1: { vk: 0x31, scan: 0x02 },
  Digit2: { vk: 0x32, scan: 0x03 },
  Digit3: { vk: 0x33, scan: 0x04 },
  Digit4: { vk: 0x34, scan: 0x05 },
  Digit5: { vk: 0x35, scan: 0x06 },
  Digit6: { vk: 0x36, scan: 0x07 },
  Digit7: { vk: 0x37, scan: 0x08 },
  Digit8: { vk: 0x38, scan: 0x09 },
  Digit9: { vk: 0x39, scan: 0x0a },
  Digit0: { vk: 0x30, scan: 0x0b },

  // Function Keys (F1-F24)
  F1: { vk: 0x70, scan: 0x3b },
  F2: { vk: 0x71, scan: 0x3c },
  F3: { vk: 0x72, scan: 0x3d },
  F4: { vk: 0x73, scan: 0x3e },
  F5: { vk: 0x74, scan: 0x3f },
  F6: { vk: 0x75, scan: 0x40 },
  F7: { vk: 0x76, scan: 0x41 },
  F8: { vk: 0x77, scan: 0x42 },
  F9: { vk: 0x78, scan: 0x43 },
  F10: { vk: 0x79, scan: 0x44 },
  F11: { vk: 0x7a, scan: 0x57 },
  F12: { vk: 0x7b, scan: 0x58 },
  F13: { vk: 0x7c, scan: 0x64 },
  F14: { vk: 0x7d, scan: 0x65 },
  F15: { vk: 0x7e, scan: 0x66 },
  F16: { vk: 0x7f, scan: 0x67 },
  F17: { vk: 0x80, scan: 0x68 },
  F18: { vk: 0x81, scan: 0x69 },
  F19: { vk: 0x82, scan: 0x6a },
  F20: { vk: 0x83, scan: 0x6b },
  F21: { vk: 0x84, scan: 0x6c },
  F22: { vk: 0x85, scan: 0x6d },
  F23: { vk: 0x86, scan: 0x6e },
  F24: { vk: 0x87, scan: 0x76 },

  // Control / Whitespace / Editing
  Escape: { vk: 0x1b, scan: 0x01 },
  Backspace: { vk: 0x08, scan: 0x0e },
  Tab: { vk: 0x09, scan: 0x0f },
  Enter: { vk: 0x0d, scan: 0x1c },
  Space: { vk: 0x20, scan: 0x39 },
  CapsLock: { vk: 0x14, scan: 0x3a },
  NumLock: { vk: 0x90, scan: 0x45, extended: true },
  ScrollLock: { vk: 0x91, scan: 0x46 },
  PrintScreen: { vk: 0x2c, scan: 0x37, extended: true },
  Pause: { vk: 0x13, scan: 0x00 }, // VK_PAUSE uses virtual key directly
  ContextMenu: { vk: 0x5d, scan: 0x5d, extended: true },

  // Modifiers (Left & Right)
  ShiftLeft: { vk: 0xa0, scan: 0x2a },
  ShiftRight: { vk: 0xa1, scan: 0x36 },
  ControlLeft: { vk: 0xa2, scan: 0x1d },
  ControlRight: { vk: 0xa3, scan: 0x1d, extended: true },
  AltLeft: { vk: 0xa4, scan: 0x38 },
  AltRight: { vk: 0xa5, scan: 0x38, extended: true },
  MetaLeft: { vk: 0x5b, scan: 0x5b, extended: true },
  MetaRight: { vk: 0x5c, scan: 0x5c, extended: true },

  // Navigation Cluster
  Insert: { vk: 0x2d, scan: 0x52, extended: true },
  Delete: { vk: 0x2e, scan: 0x53, extended: true },
  Home: { vk: 0x24, scan: 0x47, extended: true },
  End: { vk: 0x23, scan: 0x4f, extended: true },
  PageUp: { vk: 0x21, scan: 0x49, extended: true },
  PageDown: { vk: 0x22, scan: 0x51, extended: true },

  // Arrow Keys
  ArrowUp: { vk: 0x26, scan: 0x48, extended: true },
  ArrowDown: { vk: 0x28, scan: 0x50, extended: true },
  ArrowLeft: { vk: 0x25, scan: 0x4b, extended: true },
  ArrowRight: { vk: 0x27, scan: 0x4d, extended: true },

  // Punctuation & Symbols (US ANSI + IntlBackslash)
  Backquote: { vk: 0xc0, scan: 0x29 },
  Minus: { vk: 0xbd, scan: 0x0c },
  Equal: { vk: 0xbb, scan: 0x0d },
  BracketLeft: { vk: 0xdb, scan: 0x1a },
  BracketRight: { vk: 0xdd, scan: 0x1b },
  Backslash: { vk: 0xdc, scan: 0x2b },
  Semicolon: { vk: 0xba, scan: 0x27 },
  Quote: { vk: 0xde, scan: 0x28 },
  Comma: { vk: 0xbc, scan: 0x33 },
  Period: { vk: 0xbe, scan: 0x34 },
  Slash: { vk: 0xbf, scan: 0x35 },
  IntlBackslash: { vk: 0xe2, scan: 0x56 },

  // Numpad
  Numpad0: { vk: 0x60, scan: 0x52 },
  Numpad1: { vk: 0x61, scan: 0x4f },
  Numpad2: { vk: 0x62, scan: 0x50 },
  Numpad3: { vk: 0x63, scan: 0x51 },
  Numpad4: { vk: 0x64, scan: 0x4b },
  Numpad5: { vk: 0x65, scan: 0x4c },
  Numpad6: { vk: 0x66, scan: 0x4d },
  Numpad7: { vk: 0x67, scan: 0x47 },
  Numpad8: { vk: 0x68, scan: 0x48 },
  Numpad9: { vk: 0x69, scan: 0x49 },
  NumpadDecimal: { vk: 0x6e, scan: 0x53 },
  NumpadDivide: { vk: 0x6f, scan: 0x35, extended: true },
  NumpadMultiply: { vk: 0x6a, scan: 0x37 },
  NumpadSubtract: { vk: 0x6d, scan: 0x4a },
  NumpadAdd: { vk: 0x6b, scan: 0x4e },
  NumpadEnter: { vk: 0x0d, scan: 0x1c, extended: true },
  NumpadEqual: { vk: 0x92, scan: 0x59 },
};

export const MEDIA_VK: Readonly<Record<MediaAction, number>> = {
  play_pause: 0xb3, // VK_MEDIA_PLAY_PAUSE
  next: 0xb0, // VK_MEDIA_NEXT_TRACK
  prev: 0xb1, // VK_MEDIA_PREV_TRACK
  stop: 0xb2, // VK_MEDIA_STOP
  vol_up: 0xaf, // VK_VOLUME_UP
  vol_down: 0xae, // VK_VOLUME_DOWN
  mute: 0xad, // VK_VOLUME_MUTE
};
