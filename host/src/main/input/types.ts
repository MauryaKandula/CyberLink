import type {
  GamepadSnapshot,
  MediaAction,
  MouseButton,
  ShortcutId,
} from '../../../../shared/protocol.ts';

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
} // PHYSICAL virtual-desktop pixels

export interface MouseInputRecord {
  type: 0;
  dx: number;
  dy: number;
  mouseData: number;
  dwFlags: number;
  time?: number;
  dwExtraInfo?: number;
}

export interface KeyboardInputRecord {
  type: 1;
  wVk: number;
  wScan: number;
  dwFlags: number;
  time?: number;
  dwExtraInfo?: number;
}

export type InputRecord = MouseInputRecord | KeyboardInputRecord;

export interface InputBackend {
  sendInputs(inputs: readonly InputRecord[]): number;
  getSystemMetrics(index: number): number;
  lockWorkStation(): boolean;
  hasViGEmBus?(): boolean;
}

export interface GamepadMappingEntry {
  source: string;
  target: string;
  kind: 'key' | 'mouse_button' | 'mouse_move';
  description: string;
}

export interface InputInjector {
  relMove(dx: number, dy: number): void;
  absMove(nx: number, ny: number, bounds: Bounds): void; // nx,ny in 0..1 within bounds
  button(b: MouseButton, down: boolean): void;
  wheel(dx: number, dy: number): void; // 120 = one notch; dy>0 = scroll up (WHEEL_DELTA semantics)
  key(code: string, down: boolean): void; // KeyboardEvent.code -> VK/scancode
  text(s: string): void; // KEYEVENTF_UNICODE, handle surrogate pairs, \n -> Enter
  media(a: MediaAction): void; // VK_MEDIA_* / VK_VOLUME_*
  shortcut(id: ShortcutId): void; // press chord from SHORTCUTS in order, release reverse
  gamepad(s: GamepadSnapshot): void;
  releaseAll(): void; // release every key/button this injector currently holds
  lockWorkstation(): boolean; // user32 LockWorkStation
  invalidateMetrics?(): void; // invalidate cached GetSystemMetrics virtual desktop bounds
  readonly gamepadMode: 'keyboard-map' | 'xinput' | 'none';
  readonly available: boolean; // false off-Windows or if koffi failed to load
}
