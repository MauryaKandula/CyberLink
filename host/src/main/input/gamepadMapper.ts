import { GAMEPAD_BUTTONS, type GamepadSnapshot, type MouseButton } from '../../../../shared/protocol.ts';
import type { GamepadMappingEntry } from './types.ts';

export const LEFT_STICK_DEADZONE = 0.35;
export const LEFT_STICK_RELEASE_THRESHOLD = 0.25;
export const RIGHT_STICK_DEADZONE = 0.20;
export const TRIGGER_PRESS_THRESHOLD = 128;
export const TRIGGER_RELEASE_THRESHOLD = 96;
export const RIGHT_STICK_MAX_PX_PER_SEC = 1000;
export const RIGHT_STICK_MAX_DELTA_PER_SNAPSHOT = 60;

export const DEFAULT_GAMEPAD_MAPPING: readonly GamepadMappingEntry[] = [
  { source: 'Left Stick Up/Down/Left/Right', target: 'W / S / A / D', kind: 'key', description: 'Movement (deadzone 0.35)' },
  { source: 'Right Stick', target: 'Relative Mouse Move', kind: 'mouse_move', description: 'Camera / Aim' },
  { source: 'D-Pad', target: 'ArrowUp / ArrowDown / ArrowLeft / ArrowRight', kind: 'key', description: 'Directional Pad' },
  { source: 'A', target: 'Space', kind: 'key', description: 'Jump / Confirm' },
  { source: 'B', target: 'Escape', kind: 'key', description: 'Cancel / Back' },
  { source: 'X', target: 'KeyR', kind: 'key', description: 'Reload / Action' },
  { source: 'Y', target: 'KeyF', kind: 'key', description: 'Interact' },
  { source: 'LB', target: 'KeyQ', kind: 'key', description: 'Left Bumper' },
  { source: 'RB', target: 'KeyE', kind: 'key', description: 'Right Bumper' },
  { source: 'Back', target: 'Tab', kind: 'key', description: 'Scoreboard / Map' },
  { source: 'Start', target: 'Escape', kind: 'key', description: 'Pause / Menu' },
  { source: 'LT', target: 'Right Mouse Button', kind: 'mouse_button', description: 'Aim / Secondary' },
  { source: 'RT', target: 'Left Mouse Button', kind: 'mouse_button', description: 'Fire / Primary' },
];

const BUTTON_TO_KEY: Partial<Record<(typeof GAMEPAD_BUTTONS)[number], string>> = {
  a: 'Space',
  b: 'Escape',
  x: 'KeyR',
  y: 'KeyF',
  lb: 'KeyQ',
  rb: 'KeyE',
  back: 'Tab',
  start: 'Escape',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
};

const clamp = (v: number, lo: number, hi: number): number =>
  Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0;

export interface GamepadDiff {
  keyTransitions: Array<{ code: string; down: boolean }>;
  buttonTransitions: Array<{ button: MouseButton; down: boolean }>;
  relMove: { dx: number; dy: number } | null;
}

export class GamepadMapper {
  private activeKeys = new Set<string>();
  private activeButtons = new Set<MouseButton>();
  private stickKeys = { w: false, s: false, a: false, d: false };
  private ltDown = false;
  private rtDown = false;
  private lastTimestampMs: number | null = null;
  private remX = 0;
  private remY = 0;
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  process(snapshot: GamepadSnapshot): GamepadDiff {
    const nextKeys = new Set<string>();
    const nextButtons = new Set<MouseButton>();

    // 1. Digital buttons
    const mask = Number.isFinite(snapshot.buttons) ? snapshot.buttons | 0 : 0;
    for (let i = 0; i < GAMEPAD_BUTTONS.length; i++) {
      if ((mask & (1 << i)) !== 0) {
        const mapped = BUTTON_TO_KEY[GAMEPAD_BUTTONS[i]];
        if (mapped) nextKeys.add(mapped);
      }
    }

    // 2. Left stick -> WASD with deadzone 0.35 and hysteresis (release at 0.25)
    const lx = clamp(snapshot.lx / 32767, -1, 1);
    const ly = clamp(snapshot.ly / 32767, -1, 1);

    this.stickKeys.a = this.stickKeys.a
      ? lx < -LEFT_STICK_RELEASE_THRESHOLD
      : lx <= -LEFT_STICK_DEADZONE;
    this.stickKeys.d = this.stickKeys.d
      ? lx > LEFT_STICK_RELEASE_THRESHOLD
      : lx >= LEFT_STICK_DEADZONE;
    this.stickKeys.w = this.stickKeys.w
      ? ly < -LEFT_STICK_RELEASE_THRESHOLD
      : ly <= -LEFT_STICK_DEADZONE;
    this.stickKeys.s = this.stickKeys.s
      ? ly > LEFT_STICK_RELEASE_THRESHOLD
      : ly >= LEFT_STICK_DEADZONE;

    if (this.stickKeys.w) nextKeys.add('KeyW');
    if (this.stickKeys.s) nextKeys.add('KeyS');
    if (this.stickKeys.a) nextKeys.add('KeyA');
    if (this.stickKeys.d) nextKeys.add('KeyD');

    // 3. Triggers -> Mouse buttons with hysteresis
    const lt = clamp(snapshot.lt, 0, 255);
    const rt = clamp(snapshot.rt, 0, 255);
    this.ltDown = this.ltDown ? lt > TRIGGER_RELEASE_THRESHOLD : lt >= TRIGGER_PRESS_THRESHOLD;
    this.rtDown = this.rtDown ? rt > TRIGGER_RELEASE_THRESHOLD : rt >= TRIGGER_PRESS_THRESHOLD;
    if (this.ltDown) nextButtons.add('right');
    if (this.rtDown) nextButtons.add('left');

    // 4. Diff keys and buttons
    const keyTransitions: Array<{ code: string; down: boolean }> = [];
    for (const code of this.activeKeys) {
      if (!nextKeys.has(code)) keyTransitions.push({ code, down: false });
    }
    for (const code of nextKeys) {
      if (!this.activeKeys.has(code)) keyTransitions.push({ code, down: true });
    }

    const buttonTransitions: Array<{ button: MouseButton; down: boolean }> = [];
    for (const button of this.activeButtons) {
      if (!nextButtons.has(button)) buttonTransitions.push({ button, down: false });
    }
    for (const button of nextButtons) {
      if (!this.activeButtons.has(button)) buttonTransitions.push({ button, down: true });
    }

    this.activeKeys = nextKeys;
    this.activeButtons = nextButtons;

    // 5. Right stick -> relative mouse move scaled by deflection & elapsed time
    const nowMs = this.now();
    const dtSec =
      this.lastTimestampMs === null
        ? 1 / 60
        : clamp((nowMs - this.lastTimestampMs) / 1000, 0.001, 0.1);
    this.lastTimestampMs = nowMs;

    const rx = clamp(snapshot.rx / 32767, -1, 1);
    const ry = clamp(snapshot.ry / 32767, -1, 1);
    const mag = Math.hypot(rx, ry);

    let relMove: { dx: number; dy: number } | null = null;
    if (mag > RIGHT_STICK_DEADZONE) {
      const normalized = clamp((mag - RIGHT_STICK_DEADZONE) / (1 - RIGHT_STICK_DEADZONE), 0, 1);
      const speed = Math.pow(normalized, 1.5) * RIGHT_STICK_MAX_PX_PER_SEC;
      const vx = (rx / mag) * speed * dtSec;
      const vy = (ry / mag) * speed * dtSec;

      this.remX += vx;
      this.remY += vy;

      const dx = clamp(Math.trunc(this.remX), -RIGHT_STICK_MAX_DELTA_PER_SNAPSHOT, RIGHT_STICK_MAX_DELTA_PER_SNAPSHOT);
      const dy = clamp(Math.trunc(this.remY), -RIGHT_STICK_MAX_DELTA_PER_SNAPSHOT, RIGHT_STICK_MAX_DELTA_PER_SNAPSHOT);
      this.remX -= dx;
      this.remY -= dy;

      if (dx !== 0 || dy !== 0) {
        relMove = { dx, dy };
      }
    } else {
      this.remX = 0;
      this.remY = 0;
    }

    return { keyTransitions, buttonTransitions, relMove };
  }

  reset(): void {
    this.activeKeys.clear();
    this.activeButtons.clear();
    this.stickKeys = { w: false, s: false, a: false, d: false };
    this.ltDown = false;
    this.rtDown = false;
    this.lastTimestampMs = null;
    this.remX = 0;
    this.remY = 0;
  }
}
